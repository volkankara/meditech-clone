import { Prisma } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { loadDocumentAccess, type DocumentAccess } from "../access/guard.js";
import { findGrant } from "../access/policy.js";
import { assessRetention } from "../dms/retention.js";
import { retentionFingerprint, retentionReviewDecisionInput, retentionReviewInput, retentionReviewLabels, retentionReviewState } from "../dms/retention-review.js";
import { documentCursor, parseDocumentCursor } from "../dms/search-query.js";
import { activeStorageOperationStatuses } from "../dms/storage-operations.js";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry } from "./audit.js";
import { policySchemaView } from "./retention.js";

type Tx = Prisma.TransactionClient;
const reviewInclude = { decisions: { orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }] }, evidence: true } satisfies Prisma.RetentionReviewRequestInclude;
type Review = Prisma.RetentionReviewRequestGetPayload<{ include: typeof reviewInclude }>;
const changed = () => new AppError(409, "RETENTION_REVIEW_INVALIDATED", "Belge, politika veya güncel yetkiler değişti. Yeni değerlendirme gereklidir; önceki onay imha yetkisi değildir.");
function approvalGrant(access: DocumentAccess) {
  const grant = findGrant(access.subject, access.context, "document.approve");
  // Delegation does not represent a second independent institutional approver.
  return grant && !grant.onBehalfOf && grant.source !== "delegation" ? grant : null;
}
async function lockDocument(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "Document" WHERE "id" = ${id}::uuid FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "SharedSpace" WHERE "id" = (SELECT "spaceId" FROM "Document" WHERE "id" = ${id}::uuid) FOR SHARE`;
}
async function candidate(tx: Tx, access: DocumentAccess) {
  const document = access.document;
  const schema = document.retentionSchemaId ? await tx.retentionPolicySchema.findUnique({ where: { id: document.retentionSchemaId }, include: { policy: { include: { type: true } } } }) : null;
  if (schema) {
    await tx.$queryRaw`SELECT "id" FROM "RetentionPolicy" WHERE "id" = ${schema.policyId}::uuid FOR SHARE`;
    await tx.$queryRaw`SELECT "id" FROM "DocumentTypeDefinition" WHERE "id" = ${schema.policy.typeId}::uuid FOR SHARE`;
  }
  const currentPolicy = schema ? await tx.retentionPolicy.findUnique({ where: { id: schema.policyId }, include: { type: true } }) : null;
  const versions = await tx.documentVersion.findMany({ where: { documentId: document.id }, orderBy: { sequence: "asc" } });
  const pendingJobs = await tx.documentJob.count({ where: { version: { documentId: document.id }, status: { not: "READY" } } });
  const pendingStorage = await tx.storageOperation.count({ where: { documentId: document.id, status: { in: [...activeStorageOperationStatuses] } } });
  const pendingRouting = await tx.dmsOutbox.count({ where: { eventName: "INTAKE_PROCESSING_COMPLETED", status: { not: "READY" }, payload: { path: ["documentId"], equals: document.id } } });
  const rule = schema ? policySchemaView(schema).rule : null;
  const assessment = assessRetention({ rule, startAt: document.retentionStartAt, hold: document.hold, typeMatches: !schema || currentPolicy?.type.name === document.type, status: document.status, closed: access.context.closedSpace, pending: pendingJobs + pendingStorage + pendingRouting > 0 });
  const valid = assessment.state === "REVIEW_DUE" && !!currentPolicy?.active && !!currentPolicy.type.active && currentPolicy.currentVersion === schema?.version
    && versions.length > 0 && versions.every((version) => version.malwareScan === "CLEAN" && version.processing === "READY");
  const snapshot = {
    document: { id: document.id, revision: document.revision, spaceId: document.spaceId, currentVersionId: document.currentVersionId, releasedVersionId: document.releasedVersionId,
      status: document.status, type: document.type, confidentiality: document.confidentiality, assigneeId: document.assigneeId, createdById: document.createdById,
      workflowId: document.workflowId, workflowStep: document.workflowStep, typeSchemaId: document.typeSchemaId, codeSchemaId: document.codeSchemaId,
      metadataHash: retentionFingerprint({ title: document.title, number: document.number, project: document.project, company: document.company, documentDate: document.documentDate, expiry: document.expiry, tags: document.tags, notes: document.notes, dynamicMetadata: document.dynamicMetadata }) },
    space: { id: access.space.id, ownerId: access.space.ownerId, kind: access.space.kind, unitId: access.space.unitId, visibility: access.space.visibility },
    policy: schema ? { schemaId: schema.id, version: schema.version, rule, startAt: document.retentionStartAt?.toISOString() ?? null } : null,
    versions: versions.map((version) => ({ id: version.id, sequence: version.sequence, sha256: version.sha256, size: version.size.toString(), filename: version.filename,
      storagePathHash: retentionFingerprint(version.storagePath), metadataHash: retentionFingerprint(version.metadata), malwareScan: version.malwareScan, scanEngine: version.scanEngine,
      scannedAt: version.scannedAt?.toISOString() ?? null, processing: version.processing })),
  };
  return { valid, snapshot, hash: retentionFingerprint(snapshot), schema, assessment };
}
async function validateReview(tx: Tx, access: DocumentAccess, review: Review, evaluation: Awaited<ReturnType<typeof candidate>>) {
  if (!evaluation.valid || evaluation.hash !== review.snapshotHash || retentionFingerprint(review.snapshot) !== review.snapshotHash) return false;
  try {
    const participantIds = [...new Set([review.requesterId, ...review.decisions.map((row) => row.actorId)])];
    if (await tx.user.count({ where: { id: { in: participantIds }, status: "ACTIVE", deletedAt: null } }) !== participantIds.length) return false;
    const requester = await loadDocumentAccess(access.document.id, review.requesterId, "view_history", undefined, tx);
    if (!requester.isOwner) return false;
    for (const decision of review.decisions.filter((row) => row.decision !== "CANCEL")) {
      if (decision.actorId === review.requesterId) return false;
      const approver = await loadDocumentAccess(access.document.id, decision.actorId, "view_history", undefined, tx);
      if (!approvalGrant(approver)) return false;
    }
    if (review.evidence && retentionFingerprint(review.evidence.manifest) !== review.evidence.sha256) return false;
    return true;
  } catch (error) {
    if (error instanceof AppError && [403, 404].includes(error.statusCode)) return false;
    throw error;
  }
}
function reviewView(review: Review, userId: string, valid: boolean, canApprove: boolean) {
  const state = retentionReviewState(review.decisions, Boolean(review.evidence), valid);
  const alreadyDecided = review.decisions.some((row) => row.actorId === userId);
  return { id: review.id, createdAt: review.createdAt, requesterName: review.requesterName, reason: review.reason, state, label: retentionReviewLabels[state],
    requiredApprovals: review.requiredApprovals, approvalCount: review.decisions.filter((row) => row.decision === "APPROVE").length,
    snapshotHash: review.snapshotHash, decisions: review.decisions.map(({ id, actorName, decision, reason, createdAt }) => ({ id, actorName, decision, reason, createdAt })),
    canDecide: valid && state === "OPEN" && !alreadyDecided && userId !== review.requesterId && canApprove,
    canCancel: valid && state === "OPEN" && !alreadyDecided && userId === review.requesterId,
    evidence: review.evidence ? { id: review.evidence.id, sha256: review.evidence.sha256, createdAt: review.evidence.createdAt, manifest: review.evidence.manifest, currentValidity: valid } : null,
    physicalDestructionEnabled: false as const };
}

export async function retentionReviews(userId: string, id: string, query: { after?: string }) {
  return prisma.$transaction(async (tx) => {
    const access = await loadDocumentAccess(id, userId, "view_history", undefined, tx), evaluation = await candidate(tx, access);
    const fingerprint = retentionFingerprint({ kind: "retention-reviews", userId, id }), cursor = query.after ? parseDocumentCursor(query.after, fingerprint) : null;
    if (cursor) {
      const anchor = await tx.retentionReviewRequest.findUnique({ where: { id: cursor.id } });
      if (!anchor || anchor.documentId !== id || anchor.createdAt.toISOString() !== cursor.at) throw notFound();
    }
    const rows = await tx.retentionReviewRequest.findMany({ where: { documentId: id, ...(cursor ? { OR: [{ createdAt: { lt: new Date(cursor.at) } }, { createdAt: new Date(cursor.at), id: { lt: cursor.id } }] } : {}) }, include: reviewInclude, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 31 });
    const page = rows.slice(0, 30), views = [];
    for (const row of page) views.push(reviewView(row, userId, await validateReview(tx, access, row, evaluation), Boolean(approvalGrant(access))));
    return { reviews: views, nextCursor: rows.length > 30 ? documentCursor(page[29].id, page[29].createdAt, fingerprint) : null,
      canRequest: access.isOwner && evaluation.valid && !views.some((row) => row.state === "OPEN"), candidateLabel: evaluation.assessment.label, physicalDestructionEnabled: false as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function requestRetentionReview(request: FastifyRequest, id: string, raw: unknown) {
  const input = retentionReviewInput.parse(raw), userId = request.auth!.userId;
  await loadDocumentAccess(id, userId, "view_history", request);
  return prisma.$transaction(async (tx) => {
    await lockDocument(tx, id);
    const access = await loadDocumentAccess(id, userId, "view_history", request, tx);
    if (!access.isOwner) throw new AppError(403, "RETENTION_OWNER_REQUIRED", "İmha incelemesini yalnız güncel alan sahibi başlatabilir.");
    const evaluation = await candidate(tx, access);
    if (!evaluation.valid || access.document.revision !== input.revision) throw changed();
    const existing = await tx.retentionReviewRequest.findUnique({ where: { clientKey: input.clientKey }, include: reviewInclude });
    if (existing) {
      if (existing.documentId !== id || existing.requesterId !== userId || existing.snapshotHash !== evaluation.hash || existing.reason !== input.reason) throw changed();
      return reviewView(existing, userId, await validateReview(tx, access, existing, evaluation), Boolean(approvalGrant(access)));
    }
    // Serialize creation on Document: only one current, still-open review can be active.
    const previous = await tx.retentionReviewRequest.findMany({ where: { documentId: id, snapshotHash: evaluation.hash }, include: reviewInclude });
    for (const row of previous) if (retentionReviewState(row.decisions, Boolean(row.evidence), await validateReview(tx, access, row, evaluation)) === "OPEN") throw new AppError(409, "RETENTION_REVIEW_EXISTS", "Bu belge anlık görüntüsü için açık inceleme talebi zaten var.");
    const actor = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { displayName: true } });
    const review = await tx.retentionReviewRequest.create({ data: { clientKey: input.clientKey, documentId: id, requesterId: userId, requesterName: actor.displayName,
      schemaId: evaluation.schema!.id, snapshotHash: evaluation.hash, snapshot: evaluation.snapshot as Prisma.InputJsonObject, requiredApprovals: evaluation.schema!.requiredApprovals, reason: input.reason }, include: reviewInclude });
    await tx.activityLog.create({ data: auditEntry(request, { action: "RETENTION_REVIEW_REQUESTED", objectId: id, spaceId: access.space.id, actorRole: "Alan sahibi", reason: input.reason,
      metadata: { reviewId: review.id, snapshotHash: review.snapshotHash, schemaId: review.schemaId, requiredApprovals: review.requiredApprovals, physicalDestructionEnabled: false } }) });
    return reviewView(review, userId, true, Boolean(approvalGrant(access)));
  });
}

export async function decideRetentionReview(request: FastifyRequest, id: string, reviewId: string, raw: unknown) {
  const input = retentionReviewDecisionInput.parse(raw), userId = request.auth!.userId;
  await loadDocumentAccess(id, userId, "view_history", request);
  return prisma.$transaction(async (tx) => {
    await lockDocument(tx, id);
    await tx.$queryRaw`SELECT "id" FROM "RetentionReviewRequest" WHERE "id" = ${reviewId}::uuid FOR UPDATE`;
    const access = await loadDocumentAccess(id, userId, "view_history", request, tx);
    let review = await tx.retentionReviewRequest.findUnique({ where: { id: reviewId }, include: reviewInclude });
    if (!review || review.documentId !== id) throw notFound();
    const evaluation = await candidate(tx, access);
    if (!await validateReview(tx, access, review, evaluation)) throw changed();
    const grant = approvalGrant(access);
    if (input.decision === "CANCEL" ? userId !== review.requesterId || !access.isOwner : userId === review.requesterId || !grant) throw new AppError(403, "RETENTION_SEPARATION_REQUIRED", "Talep sahibi kendini onaylayamaz. Ayrı kişi ve vekalet dışı güncel belge onay yetkisi gerekir.");
    const existing = review.decisions.find((row) => row.actorId === userId);
    if (existing) {
      if (existing.decision !== input.decision || existing.reason !== input.reason) throw new AppError(409, "RETENTION_DECISION_EXISTS", "Bu kişi için değiştirilemez bir karar zaten var.");
      return reviewView(review, userId, true, Boolean(grant));
    }
    if (retentionReviewState(review.decisions, Boolean(review.evidence), true) !== "OPEN") throw new AppError(409, "RETENTION_REVIEW_CLOSED", "Bu inceleme talebi karara bağlandı veya geri çekildi.");
    const actor = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { displayName: true } });
    await tx.retentionReviewDecision.create({ data: { requestId: review.id, actorId: userId, actorName: actor.displayName, decision: input.decision, reason: input.reason } });
    await tx.activityLog.create({ data: auditEntry(request, { action: `RETENTION_REVIEW_${input.decision}`, objectId: id, spaceId: access.space.id, actorRole: input.decision === "CANCEL" ? "Talep sahibi" : grant?.roleName, reason: input.reason,
      metadata: { reviewId, snapshotHash: review.snapshotHash, physicalDestructionEnabled: false } }) });
    review = await tx.retentionReviewRequest.findUniqueOrThrow({ where: { id: review.id }, include: reviewInclude });
    if (input.decision === "APPROVE" && review.decisions.filter((row) => row.decision === "APPROVE").length >= review.requiredApprovals) {
      // Recheck every distinct approver at the final boundary; stored approval alone never grants authority.
      if (!await validateReview(tx, access, review, await candidate(tx, access))) throw changed();
      const manifest = { format: "FILEHUB_RETENTION_REVIEW_V1", reviewId, documentId: id, snapshotHash: review.snapshotHash, schemaId: review.schemaId,
        documentRevision: access.document.revision, policyVersion: evaluation.schema!.version, retentionStartAt: access.document.retentionStartAt?.toISOString() ?? null,
        rule: policySchemaView(evaluation.schema!).rule,
        fileVersions: evaluation.snapshot.versions.map(({ id: versionId, sequence, sha256, size, metadataHash }) => ({ versionId, sequence, sha256, size, metadataHash })),
        requiredApprovals: review.requiredApprovals, approvals: review.decisions.filter((row) => row.decision === "APPROVE").map((row) => ({ decisionId: row.id, decidedAt: row.createdAt.toISOString() })),
        physicalDestructionEnabled: false, destructionPerformed: false, backupDeletionPerformed: false };
      const evidence = await tx.retentionReviewEvidence.create({ data: { requestId: reviewId, manifest, sha256: retentionFingerprint(manifest) } });
      await tx.activityLog.create({ data: auditEntry(request, { action: "RETENTION_REVIEW_EVIDENCE_CREATED", objectId: id, spaceId: access.space.id,
        metadata: { reviewId, evidenceId: evidence.id, sha256: evidence.sha256, physicalDestructionEnabled: false, destructionPerformed: false } }) });
      review = await tx.retentionReviewRequest.findUniqueOrThrow({ where: { id: reviewId }, include: reviewInclude });
    }
    return reviewView(review, userId, true, Boolean(grant));
  });
}
