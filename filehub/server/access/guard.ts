// Backend yetki kontrolü: her belge isteği burada değerlendirilir; arayüzde gizlenen düğme güvenlik sağlamaz.
// Görünürlüğü olmayan kullanıcıya belgenin varlığı ifşa edilmez (404), yetkisiz işlem 403, durum uyuşmazlığı 409 döner.
import type { Document, DocumentVersion, Prisma, SharedSpace } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { rememberFlowEdit } from "./flow-access.js";
import { effectivePermissions } from "../services/access.js";
import { requireAuth } from "../services/auth.js";
import type { DocumentAction, PermissionKey } from "./catalog.js";
import { allowedActions, canSee, denialMessages, evaluate, heldPermissions, type DenialReason, type DocumentContext, type Grant } from "./policy.js";
import { subjectForSpace, unitPath, type SubjectDetails, type UnitMap } from "./subject.js";

export type DocumentWithVersion = Document & { currentVersion: DocumentVersion | null };

export type DocumentAccess = {
  document: DocumentWithVersion;
  space: SharedSpace;
  subject: SubjectDetails & { memberPermissions: number | null };
  context: DocumentContext;
  actions: DocumentAction[];
  permissions: PermissionKey[];
  /** Eski alan izin bitleri (dosya gezgini ve arayüz uyumluluğu için). */
  legacyPermissions: number;
  isOwner: boolean;
  /** İstenen işlemi sağlayan yetki kaydı (denetim izinde rol ve vekalet bilgisi için). */
  grant: Grant | null;
};

/** Belge, birimli (departman) ortak alandaysa iş akışı motoruna bağlıdır. */
export function isGoverned(space: Pick<SharedSpace, "kind" | "unitId">): boolean {
  return space.kind === "SHARED" && Boolean(space.unitId);
}

export function documentContext(document: Pick<Document, "id" | "spaceId" | "createdById" | "assigneeId" | "status" | "confidentiality" | "hold" | "deletedAt">, space: SharedSpace, units: UnitMap): DocumentContext {
  return {
    id: document.id,
    spaceId: document.spaceId,
    createdById: document.createdById,
    assigneeId: document.assigneeId,
    status: document.status,
    confidentiality: document.confidentiality,
    unitId: space.unitId,
    unitPath: unitPath(units, space.unitId),
    governed: isGoverned(space),
    hold: document.hold,
    closedSpace: Boolean(space.closedAt),
    deleted: Boolean(document.deletedAt),
  };
}

export function denialError(reason: DenialReason, action: DocumentAction): AppError {
  switch (reason) {
    case "NOT_VISIBLE":
    case "CLEARANCE":
    case "DELETED":
      return notFound(denialMessages[reason]);
    case "STATUS":
      return new AppError(409, "DOCUMENT_STATE_CHANGED", denialMessages.STATUS, { action });
    case "SPACE_CLOSED":
      return new AppError(409, "SPACE_CLOSED", denialMessages.SPACE_CLOSED, { action });
    case "HOLD":
      return new AppError(409, "DOCUMENT_ON_HOLD", denialMessages.HOLD, { action });
    default:
      return new AppError(403, "PERMISSION_DENIED", denialMessages.NO_PERMISSION, { action });
  }
}

/**
 * Belgeyi ve kullanıcının etkin yetkilerini yükler. `action` verilirse işlem izni de denetlenir; ret nedeni denetim izine
 * (REQUEST_DENIED) yazılabilsin diye isteğe iliştirilir.
 */
export async function loadDocumentAccess(documentId: string, userId: string, action?: DocumentAction, request?: FastifyRequest, db: Prisma.TransactionClient = prisma): Promise<DocumentAccess> {
  const document = await db.document.findUnique({ where: { id: documentId }, include: { currentVersion: {include:{readingFlows:{where:{status:'ACTIVE',grantsAccess:true},select:{id:true},take:1}}}, space: true } });
  if (!document || document.deletedAt) throw notFound("Belge bulunamadı.");
  const { space, ...rest } = document;
  if (space.deletedAt || space.provisioningStatus !== "ACTIVE") throw notFound("Belge bulunamadı.");
  const subject = await subjectForSpace(userId, space, documentId, db);
  const context = documentContext(document, space, subject.units);
  const visible = canSee(subject, context);
  if (!visible.allowed) {
    if (request) request.accessDenial = { documentId, action: action ?? "view", reason: visible.reason };
    throw notFound("Belge bulunamadı.");
  }
  const activeApproval=document.currentVersion?.readingFlows[0];
  const mayChangeVersion=!activeApproval||(subject.flowGrant?.id===activeApproval.id&&subject.flowGrant.mode==='EDIT');
  if(action==='edit'&&!mayChangeVersion)throw new AppError(403,'FLOW_EDIT_STEP_REQUIRED','Belge yalnız sıradaki düzenleme adımında değiştirilebilir.');
  let grant: Grant | null = visible.grant;
  if (action) {
    const decision = evaluate(subject, context, action);
    if (!decision.allowed) {
      if (request) request.accessDenial = { documentId, action, reason: decision.reason };
      throw denialError(decision.reason, action);
    }
    grant = decision.grant;
    if(action==="edit"&&request&&subject.flowGrant)rememberFlowEdit(request,subject.flowGrant);
  }
  const legacy = effectivePermissions(space, subject.memberPermissions, userId);
  let clientVersion:DocumentVersion|null=null;
  if(rest.currentVersion){const {readingFlows:internal,...version}=rest.currentVersion;void internal;clientVersion=version;}
  return {
    document: {...rest,currentVersion:clientVersion},
    space,
    subject,
    context,
    actions: allowedActions(subject, context).filter(a=>a!=='edit'||mayChangeVersion),
    permissions: heldPermissions(subject, context),
    legacyPermissions: legacy.permissions,
    isOwner: legacy.isOwner,
    grant,
  };
}

/** Historical bytes and metadata require the same history permission as the version list. */
export function assertDocumentVersionAccess(access: DocumentAccess, versionId: string, request?: FastifyRequest): void {
  if (versionId === access.document.currentVersionId || access.permissions.includes("document.view_history")) return;
  if (request) request.accessDenial = { documentId: access.document.id, action: "view_history", reason: "NO_PERMISSION" };
  throw denialError("NO_PERMISSION", "view_history");
}

/** Rol ve yetki yönetimi yalnız sistem yöneticisine açıktır; departman müdürü dahil hiçbir rol bunu devralamaz. */
export async function requireSystemAdmin(request: FastifyRequest): Promise<void> {
  await requireAuth(request);
  if (request.auth!.role !== "SYSTEM_ADMIN") throw new AppError(403, "SYSTEM_ADMIN_REQUIRED", "Bu işlem için sistem yöneticisi yetkisi gerekiyor.");
}
