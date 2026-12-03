// Dinamik iş akışı motoru: belge türü ve birime göre tanımlı adımlar (WorkflowDefinition/WorkflowStep) üzerinden
// durum geçişleri. Birimli alanlardaki belgeler "yönetilen" belgedir ve adımlara bağlıdır; birimsiz alanlar
// (proje, kişisel, belge kabul) eski tek adımlı onay akışını korur (domain.ts assertTransition).
// "Kontrol edildi" (uzman) ile "kurumsal olarak onaylandı" (müdür) ayrı işlemlerdir; onaylı sürüm değiştirilemez.
import type { DocumentDecisionAction, Prisma, WorkflowDefinition, WorkflowStep } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { assertTransition } from "../dms/domain.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { createActivityAudit, auditEntry } from "../services/audit.js";
import { enqueueDocumentNotification } from "../services/notifications.js";
import { assertTasksCompleted, lockTaskDocument } from "../services/document-tasks.js";
import { distributeOnApproval } from "../services/distribution.js";
import { workflowTaskNotification } from "../dms/notifications.js";
import { documentStatusLabels, isPermissionKey, type DocumentStatusValue } from "./catalog.js";
import type { DocumentAccess } from "./guard.js";
import { findGrant } from "./policy.js";
import { describeGrant } from "./subject.js";

export type WorkflowWithSteps = WorkflowDefinition & { steps: WorkflowStep[] };

/** Belge türü ve birim için en özgül aktif iş akışı: birim+tür > birim > tür > genel varsayılan. Adımsız tanım yok sayılır. */
export async function resolveWorkflow(documentType: string, unitId: string | null): Promise<WorkflowWithSteps | null> {
  const candidates = await prisma.workflowDefinition.findMany({
    where: { active: true, unitId: unitId ? { in: [unitId] } : null, documentType: { in: [documentType] } },
    include: { steps: { orderBy: { order: "asc" } } },
  });
  const generic = await prisma.workflowDefinition.findMany({
    where: {
      active: true,
      OR: [
        ...(unitId ? [{ unitId, documentType: null }] : []),
        { unitId: null, documentType },
        { unitId: null, documentType: null },
      ],
    },
    include: { steps: { orderBy: { order: "asc" } } },
  });
  const ranked = [...candidates, ...generic]
    .filter((workflow) => workflow.steps.length > 0)
    .sort((a, b) => rank(b) - rank(a));
  return ranked[0] ?? null;

  function rank(workflow: WorkflowWithSteps): number {
    return (workflow.unitId ? 2 : 0) + (workflow.documentType ? 1 : 0);
  }
}

export type WorkflowView = {
  governed: boolean;
  workflow: { id: string; key: string; name: string } | null;
  steps: Array<{ order: number; name: string; status: DocumentStatusValue; permission: string; roleKey: string | null; roleName: string | null }>;
  currentStep: number;
  currentStepName: string | null;
};

/** Arayüz için akış görünümü: tanımlı adımlar ve belgenin bulunduğu adım. Akışa girmemiş belge için olası akış gösterilir. */
export async function workflowView(access: DocumentAccess): Promise<WorkflowView> {
  const { document, space } = access;
  if (!access.context.governed) return { governed: false, workflow: null, steps: [], currentStep: 0, currentStepName: null };
  const workflow = document.workflowId
    ? await prisma.workflowDefinition.findUnique({ where: { id: document.workflowId }, include: { steps: { orderBy: { order: "asc" }, include: { role: { select: { key: true, name: true } } } } } })
    : await prisma.workflowDefinition.findFirst({ where: { id: (await resolveWorkflow(document.type, space.unitId))?.id ?? "" }, include: { steps: { orderBy: { order: "asc" }, include: { role: { select: { key: true, name: true } } } } } });
  if (!workflow) return { governed: true, workflow: null, steps: [], currentStep: 0, currentStepName: null };
  const currentStep = document.workflowId ? document.workflowStep : 0;
  return {
    governed: true,
    workflow: { id: workflow.id, key: workflow.key, name: workflow.name },
    steps: workflow.steps.map((step) => ({ order: step.order, name: step.name, status: step.status, permission: step.permission, roleKey: step.role?.key ?? null, roleName: step.role?.name ?? null })),
    currentStep,
    currentStepName: workflow.steps.find((step) => step.order === currentStep)?.name ?? null,
  };
}

export type WorkflowTransitionAction = "submit" | "forward" | "control" | "approve" | "reject" | "return" | "cancel" | "archive" | "restore";

const decisionFor: Record<WorkflowTransitionAction, DocumentDecisionAction> = {
  submit: "SUBMIT",
  forward: "FORWARD",
  control: "CONTROL",
  approve: "APPROVE",
  reject: "REJECT",
  return: "RETURN",
  cancel: "CANCEL",
  archive: "ARCHIVE",
  restore: "RESTORE",
};

const auditActionFor: Record<WorkflowTransitionAction, string> = {
  submit: "DOCUMENT_SUBMITTED",
  forward: "DOCUMENT_FORWARDED",
  control: "DOCUMENT_CONTROLLED",
  approve: "DOCUMENT_APPROVED",
  reject: "DOCUMENT_REJECTED",
  return: "DOCUMENT_RETURNED",
  cancel: "DOCUMENT_CANCELLED",
  archive: "DOCUMENT_ARCHIVED",
  restore: "DOCUMENT_RESTORED",
};

const reasonRequired: ReadonlySet<WorkflowTransitionAction> = new Set(["reject", "return", "cancel"]);

/** Tek adımlı (birimsiz alan veya akış tanımı olmayan) belge: havale ve kontrol adımı yoktur; domain.ts kuralları uygulanır. */
const legacyDecisionFor = { submit: "SUBMIT", approve: "APPROVE", reject: "REJECT", return: "RETURN", cancel: "CANCEL", archive: "ARCHIVE", restore: "RESTORE" } as const;
function legacyTransition(status: DocumentStatusValue, action: WorkflowTransitionAction): DocumentStatusValue {
  if (action === "forward" || action === "control") throw new AppError(409, "WORKFLOW_MISSING", "Bu belge için tanımlı iş akışı adımı yok; onay, ret veya iade kullanın.");
  return assertTransition(status, legacyDecisionFor[action]);
}

export type TransitionInput = {
  request: FastifyRequest;
  access: DocumentAccess;
  action: WorkflowTransitionAction;
  expectedRevision: number;
  reason: string;
  /** Havale hedefi (isteğe bağlı): bir sonraki adımda görevli kişi. */
  targetUserId?: string | null;
  /** Görev ayrılığı: yönetilen belgede hazırlayan kişi nihai onayı veremez. */
  separationOfDuties: boolean;
};

export type TransitionResult = { status: DocumentStatusValue; assigneeId: string | null; workflowStep: number };

/**
 * Durum geçişi: yetki kontrolü guard katmanında yapılmıştır (evaluate); burada iş akışı kuralları, görev ayrılığı,
 * gerekçe zorunluluğu ve iyimser sürüm denetimi uygulanır. Karar, denetim izi ve belge güncellemesi tek transaction'dadır.
 */
export async function applyWorkflowTransition(input: TransitionInput): Promise<TransitionResult> {
  const { request, access, action, expectedRevision, targetUserId } = input;
  const { document, space, subject, context } = access;
  const reason = input.reason.trim();
  if (expectedRevision !== document.revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
  if (reasonRequired.has(action) && !reason) throw new AppError(400, "REASON_REQUIRED", "Bu işlem için gerekçe yazın.");
  if (action === "submit" && (!document.number || !document.title || !document.type)) {
    throw new AppError(400, "DOCUMENT_INCOMPLETE", "Zorunlu belge bilgileri eksik.");
  }
  if (!document.currentVersionId) throw new AppError(409, "DOCUMENT_VERSION_MISSING", "Belgenin güncel sürümü bulunamadı.");
  if (action === "approve" && context.governed && input.separationOfDuties && document.createdById === subject.userId) {
    throw new AppError(403, "SEPARATION_OF_DUTIES", "Görev ayrılığı: belgeyi hazırlayan kişi nihai onayı veremez.");
  }

  const previousStatus = document.status;
  let nextStatus: DocumentStatusValue;
  let assigneeId: string | null = document.assigneeId;
  let workflowId: string | null = document.workflowId;
  let workflowStep = document.workflowStep;
  let targetUser: { id: string; displayName: string } | null = null;

  if (targetUserId) {
    targetUser = await prisma.user.findFirst({ where: { id: targetUserId, status: "ACTIVE" }, select: { id: true, displayName: true } });
    if (!targetUser) throw new AppError(404, "USER_NOT_FOUND", "Havale edilecek etkin kullanıcı bulunamadı.");
  }

  if (context.governed && (action === "submit" || action === "forward" || action === "control" || action === "approve" || action === "reject" || action === "return")) {
    const workflow = document.workflowId && action !== "submit"
      ? await prisma.workflowDefinition.findUnique({ where: { id: document.workflowId }, include: { steps: { orderBy: { order: "asc" } } } })
      : await resolveWorkflow(document.type, space.unitId);
    if (action === "submit") {
      if (!workflow || !workflow.steps.length) {
        // Tanımlı akış yoksa tek adımlı onay: doğrudan onay bekliyor.
        nextStatus = assertTransition(previousStatus, "SUBMIT");
        workflowId = null;
        workflowStep = 0;
      } else {
        nextStatus = workflow.steps[0].status;
        workflowId = workflow.id;
        workflowStep = 1;
      }
      assigneeId = targetUser?.id ?? null;
    } else if (!workflow || !workflow.steps.length || !document.workflowId) {
      // Akış tanımı olmayan (eski) bekleyen belge: yalnız onay/ret/iade.
      nextStatus = legacyTransition(previousStatus, action);
      assigneeId = action === "return" || action === "reject" ? document.createdById : null;
    } else {
      const current = workflow.steps.find((step) => step.order === document.workflowStep) ?? workflow.steps.find((step) => step.status === previousStatus) ?? null;
      if (!current || current.status !== previousStatus) throw new AppError(409, "DOCUMENT_STATE_CHANGED", "Belgenin durumu iş akışı adımıyla uyuşmuyor. Listeyi yenileyin.");
      // Adımı tamamlayan kişi adımın gerektirdiği izni de taşımalı (ör. inceleme adımında document.review).
      if ((action === "forward" || action === "control" || action === "approve" || action === "reject") && isPermissionKey(current.permission) && !findGrant(subject, context, current.permission)) {
        throw new AppError(403, "PERMISSION_DENIED", `Bu adım için "${current.permission}" izni gerekiyor.`, { step: current.name });
      }
      const next = workflow.steps.find((step) => step.order === current.order + 1) ?? null;
      switch (action) {
        case "forward":
        case "control": {
          if (!next) throw new AppError(409, "WORKFLOW_LAST_STEP", "Son adımda havale veya kontrol yapılamaz; onay ya da ret verin.");
          if (action === "control" && current.permission !== "document.control") throw new AppError(409, "DOCUMENT_STATE_CHANGED", "Bu adım kontrol adımı değil.");
          nextStatus = next.status;
          workflowStep = next.order;
          assigneeId = targetUser?.id ?? null;
          break;
        }
        case "approve": {
          if (next) throw new AppError(409, "WORKFLOW_NOT_FINAL", `Onay yalnız son adımda verilebilir; önce "${current.name}" adımı tamamlanmalı.`);
          nextStatus = "APPROVED";
          assigneeId = null;
          break;
        }
        case "reject":
          nextStatus = "REJECTED";
          assigneeId = document.createdById;
          break;
        case "return":
          nextStatus = "RETURNED";
          assigneeId = document.createdById;
          break;
        default:
          throw new AppError(409, "DOCUMENT_STATE_CHANGED", "Geçersiz iş akışı işlemi.");
      }
    }
  } else {
    nextStatus = legacyTransition(previousStatus, action);
    if (action === "submit") assigneeId = targetUser?.id ?? null;
    if (action === "return" || action === "reject") assigneeId = document.createdById;
    if (action === "approve" || action === "archive" || action === "cancel") assigneeId = null;
    if (action === "restore") workflowStep = 0;
  }

  const actorRole = describeGrant(access.grant);
  const onBehalfOfUserId = access.grant?.onBehalfOf?.userId ?? null;
  await prisma.$transaction(async (tx) => {
    await lockTaskDocument(tx, access, expectedRevision);
    if (["submit", "forward", "control", "approve"].includes(action)) await assertTasksCompleted(tx, document);
    await tx.documentTaskBatch.updateMany({ where: { documentId: document.id, status: "OPEN" }, data: { status: "CANCELLED", completedAt: new Date() } });
    const updated = await tx.document.updateMany({
      where: { id: document.id, revision: expectedRevision },
      data: {
        status: nextStatus,
        assigneeId,
        workflowId,
        workflowStep,
        ...(action === "approve" ? { releasedVersionId: document.currentVersionId, publishedAt: new Date() } : {}),
        ...(action === "cancel" ? { cancelledAt: new Date(), cancelReason: reason } : {}),
        revision: { increment: 1 },
      },
    });
    if (!updated.count) throw new AppError(409, "DOCUMENT_CHANGED", "Belge başka bir işlemle değişti.");
    if (action === "approve" && document.currentVersionId) await distributeOnApproval(tx, access, document.currentVersionId);
    await tx.documentDecision.create({
      data: {
        documentId: document.id,
        versionId: document.currentVersionId!,
        action: decisionFor[action],
        reason,
        actorId: subject.userId,
        targetUserId: targetUser?.id ?? null,
        onBehalfOfUserId,
        fromStatus: previousStatus,
        toStatus: nextStatus,
      },
    });
    const metadata: Prisma.InputJsonValue = {
      versionId: document.currentVersionId,
      previousStatus,
      nextStatus,
      reason: reason || undefined,
      workflowId,
      workflowStep,
      targetUserId: targetUser?.id ?? undefined,
      targetUserName: targetUser?.displayName ?? undefined,
    };
    await createActivityAudit(auditEntry(request, {
        action: auditActionFor[action],
        objectId: document.id,
        objectName: document.title,
        spaceId: document.spaceId,
        userId: subject.userId,
        metadata,
        actorRole,
        documentVersion: document.currentVersion?.sequence ?? null,
        previousStatus,
        nextStatus,
        reason,
        onBehalfOfUserId,
      }), tx);
    const task = workflowTaskNotification(nextStatus);
    if (task && ["submit", "forward", "control"].includes(action)) {
      await enqueueDocumentNotification(tx, `workflow:${document.id}:${expectedRevision + 1}`, {
        documentId: document.id, ...task, actorId: subject.userId,
        ...(assigneeId ? { recipientIds: [assigneeId] } : {}),
      });
    } else if (action === "approve" || action === "reject" || action === "return") {
      await enqueueDocumentNotification(tx, `workflow:${document.id}:${expectedRevision + 1}`, {
        documentId: document.id, kind: action === "approve" ? "APPROVED" : action === "reject" ? "REJECTED" : "RETURNED",
        recipientIds: [document.createdById], actorId: subject.userId,
      });
    }
  });
  return { status: nextStatus, assigneeId, workflowStep };
}

/** Havale/görev atama: durum değişmez, belgeye sorumlu kişi bağlanır; hedef kullanıcı belgeyi görebilmelidir. */
export async function assignDocument(request: FastifyRequest, access: DocumentAccess, expectedRevision: number, targetUserId: string, note: string, targetCanSee: boolean): Promise<{ assigneeId: string }> {
  const { document, subject } = access;
  if (expectedRevision !== document.revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
  const target = await prisma.user.findFirst({ where: { id: targetUserId, status: "ACTIVE" }, select: { id: true, displayName: true } });
  if (!target) throw new AppError(404, "USER_NOT_FOUND", "Görev atanacak etkin kullanıcı bulunamadı.");
  if (!targetCanSee) throw new AppError(422, "ASSIGNEE_NO_ACCESS", "Seçilen kullanıcının bu belgeyi görüntüleme yetkisi yok; önce erişim verin.");
  const actorRole = describeGrant(access.grant);
  const onBehalfOfUserId = access.grant?.onBehalfOf?.userId ?? null;
  await prisma.$transaction(async (tx) => {
    const updated = await tx.document.updateMany({ where: { id: document.id, revision: expectedRevision }, data: { assigneeId: target.id, revision: { increment: 1 } } });
    if (!updated.count) throw new AppError(409, "DOCUMENT_CHANGED", "Belge başka bir işlemle değişti.");
    if (document.currentVersionId) {
      await tx.documentDecision.create({ data: { documentId: document.id, versionId: document.currentVersionId, action: "ASSIGN", reason: note.trim(), actorId: subject.userId, targetUserId: target.id, onBehalfOfUserId, fromStatus: document.status, toStatus: document.status } });
    }
    await enqueueDocumentNotification(tx, `assign:${document.id}:${expectedRevision + 1}`, { documentId: document.id, kind: "ASSIGNED", recipientIds: [target.id], actorId: subject.userId });
    await createActivityAudit(auditEntry(request, {
        action: "DOCUMENT_ASSIGNED",
        objectId: document.id,
        objectName: document.title,
        spaceId: document.spaceId,
        userId: subject.userId,
        metadata: { targetUserId: target.id, targetUserName: target.displayName, note: note.trim() || undefined },
        actorRole,
        documentVersion: document.currentVersion?.sequence ?? null,
        previousStatus: document.status,
        nextStatus: document.status,
        reason: note,
        onBehalfOfUserId,
      }), tx);
  });
  return { assigneeId: target.id };
}

export function statusLabel(status: DocumentStatusValue): string {
  return documentStatusLabels[status] ?? status;
}
