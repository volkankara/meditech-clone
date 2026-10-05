// Rol ve yetki yönetimi API'si: birimler, roller (izin grupları), birim bazlı rol atamaları, kullanıcıya özel istisnalar,
// vekalet ve iş akışı tanımları. Yönetim uçları yalnız sistem yöneticisine açıktır; vekalet kendi adına verilebilir.
// Roller kod içine sabitlenmez: yeni rol eklemek için kod değişikliği gerekmez, izin kataloğu tek sözlüktür.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  assignablePermissionKeys,
  confidentialityLabels,
  confidentialityLevels,
  confidentialityRank,
  documentActions,
  documentStatusLabels,
  documentStatuses,
  isPermissionKey,
  pendingStatuses,
  permissionCatalog,
  scopeLabels,
  scopes,
  type PermissionKey,
  type Scope,
} from "../access/catalog.js";
import { requireSystemAdmin } from "../access/guard.js";
import { invalidateUnitCache, loadSubject } from "../access/subject.js";
import { ensureUnit } from "../access/units.js";
import type { AppConfig } from "../config.js";
import { documentTypeCatalogue } from "../services/document-types.js";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { writeAudit } from "../services/audit.js";
import { requireAuth, requireCsrf } from "../services/auth.js";

const idParams = z.object({ id: z.string().uuid() });
const permissionEntry = z.object({ permission: z.string().min(1).max(80), scope: z.enum(scopes).default("UNIT") }).strict();
const roleSchema = z.object({
  key: z.string().trim().regex(/^[A-Z0-9_]{2,40}$/, "Rol anahtarı büyük harf, rakam ve alt çizgi içerebilir."),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).default(""),
  clearance: z.number().int().min(1).max(5).default(2),
  permissions: z.array(permissionEntry).max(60).default([]),
}).strict();
const roleUpdateSchema = roleSchema.omit({ key: true }).partial().strict();
const unitSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().max(40).optional(),
  parentId: z.string().uuid().nullable().optional(),
}).strict();
const dateRange = {
  validFrom: z.coerce.date().optional(),
  validUntil: z.coerce.date().nullable().optional(),
};
const assignmentSchema = z.object({
  userId: z.string().uuid(),
  roleId: z.string().uuid(),
  unitId: z.string().uuid().nullable().optional(),
  reason: z.string().trim().max(500).default(""),
  ...dateRange,
}).strict();
const overrideSchema = z.object({
  userId: z.string().uuid(),
  permission: z.string().min(1).max(80),
  scope: z.enum(scopes).default("UNIT"),
  effect: z.enum(["ALLOW", "DENY"]).default("ALLOW"),
  unitId: z.string().uuid().nullable().optional(),
  reason: z.string().trim().min(1).max(500),
  ...dateRange,
}).strict();
const delegationSchema = z.object({
  fromUserId: z.string().uuid().optional(),
  toUserId: z.string().uuid(),
  roleId: z.string().uuid(),
  unitId: z.string().uuid().nullable().optional(),
  permissions: z.array(z.string()).max(60).default([]),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  reason: z.string().trim().min(3).max(500),
}).strict();
const workflowStepSchema = z.object({
  order: z.number().int().min(1).max(20),
  name: z.string().trim().min(2).max(120),
  status: z.enum(["REVIEW", "CONTROL_PENDING", "APPROVAL_PENDING"]),
  permission: z.enum(["document.review", "document.control", "document.approve"]),
  roleId: z.string().uuid().nullable().optional(),
}).strict();
const workflowSchema = z.object({
  key: z.string().trim().regex(/^[a-z0-9_-]{2,60}$/, "Akış anahtarı küçük harf, rakam, tire ve alt çizgi içerebilir."),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).default(""),
  documentType: z.string().trim().min(1).max(80).nullable().optional(),
  unitId: z.string().uuid().nullable().optional(),
  active: z.boolean().default(true),
  steps: z.array(workflowStepSchema).min(1).max(20),
}).strict();
const workflowUpdateSchema = workflowSchema.omit({ key: true }).partial().strict();
const listFilter = z.object({ userId: z.string().uuid().optional(), unitId: z.string().uuid().optional(), includeInactive: z.coerce.boolean().default(false) });

function validatePermissions(entries: Array<{ permission: string; scope: Scope }>): Array<{ permission: PermissionKey; scope: Scope }> {
  const seen = new Set<string>();
  const result: Array<{ permission: PermissionKey; scope: Scope }> = [];
  for (const entry of entries) {
    if (!isPermissionKey(entry.permission) || !(assignablePermissionKeys as string[]).includes(entry.permission)) {
      throw new AppError(400, "PERMISSION_INVALID", `Geçersiz veya atanamaz izin: ${entry.permission}`, { fields: { permissions: [`"${entry.permission}" rollere atanamaz.`] } });
    }
    if (seen.has(entry.permission)) continue;
    seen.add(entry.permission);
    result.push({ permission: entry.permission, scope: entry.scope });
  }
  return result;
}

function validateSteps(steps: z.infer<typeof workflowStepSchema>[]) {
  const sorted = [...steps].sort((a, b) => a.order - b.order);
  sorted.forEach((step, index) => {
    if (step.order !== index + 1) throw new AppError(400, "WORKFLOW_STEPS_INVALID", "Adım sıraları 1'den başlayarak ardışık olmalıdır.");
    const expected: Record<string, string> = { REVIEW: "document.review", CONTROL_PENDING: "document.control", APPROVAL_PENDING: "document.approve" };
    if (expected[step.status] !== step.permission) throw new AppError(400, "WORKFLOW_STEPS_INVALID", `"${step.name}" adımının durumu ile gerekli izin uyuşmuyor.`);
  });
  const last = sorted.at(-1)!;
  if (last.status !== "APPROVAL_PENDING") throw new AppError(400, "WORKFLOW_STEPS_INVALID", "Son adım nihai onay (document.approve) adımı olmalıdır; kontrol onay yerine geçmez.");
  if (!(pendingStatuses as readonly string[]).includes(last.status)) throw new AppError(400, "WORKFLOW_STEPS_INVALID", "Geçersiz adım durumu.");
  return sorted;
}

async function requireActiveUser(id: string) {
  const user = await prisma.user.findFirst({ where: { id, status: "ACTIVE" }, select: { id: true, displayName: true, username: true } });
  if (!user) throw new AppError(404, "USER_NOT_FOUND", "Etkin kullanıcı bulunamadı.");
  return user;
}

async function requireUnit(id: string | null | undefined) {
  if (!id) return null;
  const unit = await prisma.organizationUnit.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!unit) throw new AppError(404, "UNIT_NOT_FOUND", "Organizasyon birimi bulunamadı.");
  return unit;
}

function activeAssignmentWhere(now: Date) {
  return { revokedAt: null, validFrom: { lte: now }, OR: [{ validUntil: null }, { validUntil: { gt: now } }] };
}

export async function accessRoutes(app: FastifyInstance, config: AppConfig) {
  void config;

  /** İzin kataloğu ve sözlükler: yönetim ekranı ve arayüz etiketleri için tek kaynak. */
  app.get("/api/access/catalog", { preHandler: [requireAuth] }, async () => ({
    permissions: permissionCatalog.map((entry) => ({ key: entry.key, label: entry.label, group: entry.group, description: entry.description, systemOnly: "systemOnly" in entry && Boolean(entry.systemOnly) })),
    scopes: scopes.map((scope) => ({ key: scope, label: scopeLabels[scope] })),
    confidentiality: confidentialityLevels.map((value) => ({ value, label: confidentialityLabels[value], rank: confidentialityRank[value] })),
    statuses: documentStatuses.map((value) => ({ value, label: documentStatusLabels[value] })),
    actions: Object.entries(documentActions).map(([action, spec]) => ({ action, permission: spec.permission, statuses: spec.statuses })),
    documentTypes: (await documentTypeCatalogue()).map((type) => type.name),
  }));

  /** Oturum sahibinin etkin rolleri, birimleri ve vekaletleri (ayarlar ekranı ve arayüz görünürlüğü için). */
  app.get("/api/access/me", { preHandler: [requireAuth] }, async (request) => {
    const userId = request.auth!.userId;
    const subject = await loadSubject(userId);
    const now = new Date();
    const [given, received] = await Promise.all([
      prisma.accessDelegation.findMany({ where: { fromUserId: userId, revokedAt: null, endsAt: { gt: now } }, include: { toUser: { select: { id: true, displayName: true } }, role: { select: { key: true, name: true } }, unit: { select: { id: true, name: true } } }, orderBy: { startsAt: "asc" } }),
      prisma.accessDelegation.findMany({ where: { toUserId: userId, revokedAt: null, endsAt: { gt: now } }, include: { fromUser: { select: { id: true, displayName: true } }, role: { select: { key: true, name: true } }, unit: { select: { id: true, name: true } } }, orderBy: { startsAt: "asc" } }),
    ]);
    return {
      isSystemAdmin: subject.isSystemAdmin,
      roles: subject.roles,
      permissions: [...new Set(subject.grants.map((grant) => grant.permission))],
      organizationWide: subject.organizationWide,
      delegationsGiven: given,
      delegationsReceived: received,
    };
  });

  app.get("/api/access/users", { preHandler: [requireAuth] }, async () => {
    return prisma.user.findMany({ where: { status: "ACTIVE" }, orderBy: { displayName: "asc" }, select: { id: true, username: true, displayName: true, role: true } });
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Birimler
  app.get("/api/admin/access/units", { preHandler: [requireSystemAdmin] }, async () => {
    const units = await prisma.organizationUnit.findMany({
      orderBy: { name: "asc" },
      include: { parent: { select: { id: true, name: true } }, _count: { select: { spaces: true, roleAssignments: true, workflows: true, children: true } } },
    });
    return units;
  });

  app.post("/api/admin/access/units", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const body = unitSchema.parse(request.body);
    await requireUnit(body.parentId ?? null);
    const existing = await prisma.organizationUnit.findUnique({ where: { name: body.name } });
    if (existing) throw new AppError(409, "UNIT_EXISTS", "Bu adda bir birim zaten var.", { fields: { name: ["Bu birim adı kullanılıyor."] } });
    const unit = await prisma.organizationUnit.create({ data: { name: body.name, code: body.code || null, parentId: body.parentId ?? null } });
    invalidateUnitCache();
    await writeAudit(request, { action: "ACCESS_UNIT_CREATED", objectType: "access", objectId: unit.id, objectName: unit.name, metadata: { code: unit.code, parentId: unit.parentId } });
    return reply.code(201).send(unit);
  });

  app.patch("/api/admin/access/units/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = unitSchema.partial().strict().parse(request.body);
    const unit = await prisma.organizationUnit.findUnique({ where: { id } });
    if (!unit) throw notFound("Organizasyon birimi bulunamadı.");
    if (body.parentId === id) throw new AppError(400, "UNIT_PARENT_INVALID", "Birim kendisinin üst birimi olamaz.");
    await requireUnit(body.parentId ?? null);
    const updated = await prisma.organizationUnit.update({ where: { id }, data: { name: body.name, code: body.code === undefined ? undefined : body.code || null, parentId: body.parentId === undefined ? undefined : body.parentId } });
    if (body.name && body.name !== unit.name) {
      // Departman alanlarının serbest metin departman adı birimle senkron tutulur.
      await prisma.sharedSpace.updateMany({ where: { unitId: id }, data: { department: body.name } });
    }
    invalidateUnitCache();
    await writeAudit(request, { action: "ACCESS_UNIT_UPDATED", objectType: "access", objectId: id, objectName: updated.name, metadata: { previous: { name: unit.name, code: unit.code, parentId: unit.parentId }, next: { name: updated.name, code: updated.code, parentId: updated.parentId } } });
    return updated;
  });

  /** Departman alanı olan ama birimi olmayan kayıtları eşler (eski veriler için tek tıkla onarım). */
  app.post("/api/admin/access/units/sync", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request) => {
    const spaces = await prisma.sharedSpace.findMany({ where: { department: { not: null }, unitId: null, deletedAt: null }, select: { id: true, department: true } });
    let linked = 0;
    for (const space of spaces) {
      if (!space.department) continue;
      const unit = await ensureUnit(space.department);
      await prisma.sharedSpace.update({ where: { id: space.id }, data: { unitId: unit.id } });
      linked += 1;
    }
    await writeAudit(request, { action: "ACCESS_UNITS_SYNCED", objectType: "access", objectName: "Birim eşleme", metadata: { linked } });
    return { linked };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Roller
  app.get("/api/admin/access/roles", { preHandler: [requireSystemAdmin] }, async () => {
    const roles = await prisma.accessRole.findMany({
      orderBy: [{ isSystem: "desc" }, { clearance: "asc" }, { name: "asc" }],
      include: { permissions: { orderBy: { permission: "asc" } }, _count: { select: { assignments: true, delegations: true, workflowSteps: true } } },
    });
    return roles;
  });

  app.post("/api/admin/access/roles", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const body = roleSchema.parse(request.body);
    const permissions = validatePermissions(body.permissions);
    const existing = await prisma.accessRole.findUnique({ where: { key: body.key } });
    if (existing) throw new AppError(409, "ROLE_EXISTS", "Bu anahtarla bir rol zaten var.", { fields: { key: ["Bu rol anahtarı kullanılıyor."] } });
    const role = await prisma.accessRole.create({
      data: { key: body.key, name: body.name, description: body.description, clearance: body.clearance, permissions: { create: permissions } },
      include: { permissions: true },
    });
    await writeAudit(request, { action: "ACCESS_ROLE_CREATED", objectType: "access", objectId: role.id, objectName: role.name, metadata: { key: role.key, clearance: role.clearance, permissions } });
    return reply.code(201).send(role);
  });

  app.patch("/api/admin/access/roles/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = roleUpdateSchema.parse(request.body);
    const role = await prisma.accessRole.findUnique({ where: { id }, include: { permissions: true } });
    if (!role) throw notFound("Rol bulunamadı.");
    const permissions = body.permissions ? validatePermissions(body.permissions) : null;
    const updated = await prisma.$transaction(async (tx) => {
      if (permissions) {
        await tx.accessRolePermission.deleteMany({ where: { roleId: id } });
        await tx.accessRolePermission.createMany({ data: permissions.map((entry) => ({ roleId: id, ...entry })) });
      }
      return tx.accessRole.update({ where: { id }, data: { name: body.name, description: body.description, clearance: body.clearance }, include: { permissions: true } });
    });
    await writeAudit(request, { action: "ACCESS_ROLE_UPDATED", objectType: "access", objectId: id, objectName: updated.name, metadata: { previous: { name: role.name, clearance: role.clearance, permissions: role.permissions.map((entry) => `${entry.permission}:${entry.scope}`) }, next: { name: updated.name, clearance: updated.clearance, permissions: updated.permissions.map((entry) => `${entry.permission}:${entry.scope}`) } } });
    return updated;
  });

  app.delete("/api/admin/access/roles/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const role = await prisma.accessRole.findUnique({ where: { id }, include: { _count: { select: { assignments: true, delegations: true, workflowSteps: true } } } });
    if (!role) throw notFound("Rol bulunamadı.");
    if (role.isSystem) throw new AppError(409, "ROLE_SYSTEM", "Sistem rolleri silinemez; izinlerini düzenleyebilirsiniz.");
    const activeAssignments = await prisma.userRoleAssignment.count({ where: { roleId: id, revokedAt: null } });
    if (activeAssignments || role._count.workflowSteps) throw new AppError(409, "ROLE_IN_USE", "Aktif ataması veya iş akışı adımı olan rol silinemez.");
    await prisma.accessRole.delete({ where: { id } });
    await writeAudit(request, { action: "ACCESS_ROLE_DELETED", objectType: "access", objectId: id, objectName: role.name, metadata: { key: role.key } });
    return reply.code(204).send();
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Rol atamaları (kullanıcı × rol × birim, geçerlilik tarihleriyle)
  app.get("/api/admin/access/assignments", { preHandler: [requireSystemAdmin] }, async (request) => {
    const query = listFilter.parse(request.query);
    return prisma.userRoleAssignment.findMany({
      where: { userId: query.userId, unitId: query.unitId, ...(query.includeInactive ? {} : { revokedAt: null }) },
      orderBy: [{ createdAt: "desc" }],
      take: 500,
      include: { user: { select: { id: true, username: true, displayName: true, status: true } }, role: { select: { id: true, key: true, name: true, clearance: true } }, unit: { select: { id: true, name: true } }, createdBy: { select: { id: true, displayName: true } } },
    });
  });

  app.post("/api/admin/access/assignments", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const body = assignmentSchema.parse(request.body);
    const [user, role, unit] = await Promise.all([requireActiveUser(body.userId), prisma.accessRole.findUnique({ where: { id: body.roleId } }), requireUnit(body.unitId ?? null)]);
    if (!role) throw notFound("Rol bulunamadı.");
    if (body.validUntil && body.validFrom && body.validUntil <= body.validFrom) throw new AppError(400, "DATE_RANGE_INVALID", "Bitiş tarihi başlangıçtan sonra olmalıdır.");
    const duplicate = await prisma.userRoleAssignment.findFirst({ where: { userId: user.id, roleId: role.id, unitId: unit?.id ?? null, revokedAt: null } });
    if (duplicate) throw new AppError(409, "ASSIGNMENT_EXISTS", "Bu kullanıcı için aynı rol ve birim ataması zaten aktif.");
    const assignment = await prisma.userRoleAssignment.create({
      data: { userId: user.id, roleId: role.id, unitId: unit?.id ?? null, validFrom: body.validFrom ?? new Date(), validUntil: body.validUntil ?? null, reason: body.reason, createdById: request.auth!.userId },
      include: { user: { select: { id: true, username: true, displayName: true } }, role: { select: { id: true, key: true, name: true } }, unit: { select: { id: true, name: true } } },
    });
    await writeAudit(request, { action: "ACCESS_ASSIGNMENT_CREATED", objectType: "user", objectId: user.id, objectName: user.displayName, metadata: { assignmentId: assignment.id, role: role.key, unit: unit?.name ?? null, validFrom: assignment.validFrom.toISOString(), validUntil: assignment.validUntil?.toISOString() ?? null }, reason: body.reason });
    return reply.code(201).send(assignment);
  });

  app.delete("/api/admin/access/assignments/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const assignment = await prisma.userRoleAssignment.findUnique({ where: { id }, include: { user: { select: { id: true, displayName: true } }, role: { select: { key: true } }, unit: { select: { name: true } } } });
    if (!assignment || assignment.revokedAt) throw notFound("Rol ataması bulunamadı.");
    await prisma.userRoleAssignment.update({ where: { id }, data: { revokedAt: new Date() } });
    await writeAudit(request, { action: "ACCESS_ASSIGNMENT_REVOKED", objectType: "user", objectId: assignment.user.id, objectName: assignment.user.displayName, metadata: { assignmentId: id, role: assignment.role.key, unit: assignment.unit?.name ?? null } });
    return reply.code(204).send();
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Kullanıcıya özel istisnalar (geçici yetki / açık ret)
  app.get("/api/admin/access/overrides", { preHandler: [requireSystemAdmin] }, async (request) => {
    const query = listFilter.parse(request.query);
    return prisma.userPermissionOverride.findMany({
      where: { userId: query.userId, unitId: query.unitId, ...(query.includeInactive ? {} : { revokedAt: null }) },
      orderBy: { createdAt: "desc" },
      take: 500,
      include: { user: { select: { id: true, username: true, displayName: true } }, unit: { select: { id: true, name: true } }, createdBy: { select: { id: true, displayName: true } } },
    });
  });

  app.post("/api/admin/access/overrides", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const body = overrideSchema.parse(request.body);
    const [permission] = validatePermissions([{ permission: body.permission, scope: body.scope }]);
    const [user, unit] = await Promise.all([requireActiveUser(body.userId), requireUnit(body.unitId ?? null)]);
    if (body.validUntil && body.validFrom && body.validUntil <= body.validFrom) throw new AppError(400, "DATE_RANGE_INVALID", "Bitiş tarihi başlangıçtan sonra olmalıdır.");
    const override = await prisma.userPermissionOverride.create({
      data: { userId: user.id, permission: permission.permission, scope: permission.scope, effect: body.effect, unitId: unit?.id ?? null, validFrom: body.validFrom ?? new Date(), validUntil: body.validUntil ?? null, reason: body.reason, createdById: request.auth!.userId },
      include: { user: { select: { id: true, username: true, displayName: true } }, unit: { select: { id: true, name: true } } },
    });
    await writeAudit(request, { action: "ACCESS_OVERRIDE_CREATED", objectType: "user", objectId: user.id, objectName: user.displayName, metadata: { overrideId: override.id, permission: override.permission, scope: override.scope, effect: override.effect, unit: unit?.name ?? null, validUntil: override.validUntil?.toISOString() ?? null }, reason: body.reason });
    return reply.code(201).send(override);
  });

  app.delete("/api/admin/access/overrides/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const override = await prisma.userPermissionOverride.findUnique({ where: { id }, include: { user: { select: { id: true, displayName: true } } } });
    if (!override || override.revokedAt) throw notFound("İstisna kaydı bulunamadı.");
    await prisma.userPermissionOverride.update({ where: { id }, data: { revokedAt: new Date() } });
    await writeAudit(request, { action: "ACCESS_OVERRIDE_REVOKED", objectType: "user", objectId: override.user.id, objectName: override.user.displayName, metadata: { overrideId: id, permission: override.permission, effect: override.effect } });
    return reply.code(204).send();
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Vekalet: belirli tarih aralığında bir rolün (isteğe bağlı olarak izinlerinin bir alt kümesinin) devri.
  async function createDelegation(request: FastifyRequest, body: z.infer<typeof delegationSchema>, asAdmin: boolean) {
    const actorId = request.auth!.userId;
    const fromUserId = asAdmin && body.fromUserId ? body.fromUserId : actorId;
    if (!asAdmin && body.fromUserId && body.fromUserId !== actorId) throw new AppError(403, "DELEGATION_SELF_ONLY", "Yalnız kendi yetkinizi devredebilirsiniz.");
    if (fromUserId === body.toUserId) throw new AppError(400, "DELEGATION_SELF", "Kendinize vekalet veremezsiniz.");
    if (body.endsAt <= body.startsAt) throw new AppError(400, "DATE_RANGE_INVALID", "Bitiş tarihi başlangıçtan sonra olmalıdır.");
    if (body.endsAt.getTime() - body.startsAt.getTime() > 366 * 86_400_000) throw new AppError(400, "DELEGATION_TOO_LONG", "Vekalet süresi bir yılı aşamaz.");
    const [fromUser, toUser, role, unit] = await Promise.all([requireActiveUser(fromUserId), requireActiveUser(body.toUserId), prisma.accessRole.findUnique({ where: { id: body.roleId }, include: { permissions: true } }), requireUnit(body.unitId ?? null)]);
    if (!role) throw notFound("Rol bulunamadı.");
    // Devreden kişi bu rolü (ilgili birimde ya da kurum genelinde) fiilen taşımalıdır; sahip olunmayan yetki devredilemez.
    const now = new Date();
    const holds = await prisma.userRoleAssignment.findFirst({ where: { userId: fromUser.id, roleId: role.id, ...activeAssignmentWhere(now), AND: [{ OR: [{ unitId: null }, ...(unit ? [{ unitId: unit.id }] : [])] }] } });
    if (!holds) throw new AppError(409, "DELEGATION_ROLE_NOT_HELD", `${fromUser.displayName} bu rolü ${unit ? `"${unit.name}" biriminde` : "kurum genelinde"} taşımıyor; devredilemez.`);
    const permissions = body.permissions.filter((key) => role.permissions.some((entry) => entry.permission === key));
    if (body.permissions.length && !permissions.length) throw new AppError(400, "DELEGATION_PERMISSIONS_INVALID", "Seçilen izinler bu role ait değil.");
    const delegation = await prisma.accessDelegation.create({
      data: { fromUserId: fromUser.id, toUserId: toUser.id, roleId: role.id, unitId: unit?.id ?? null, permissions, startsAt: body.startsAt, endsAt: body.endsAt, reason: body.reason, createdById: actorId },
      include: { fromUser: { select: { id: true, displayName: true } }, toUser: { select: { id: true, displayName: true } }, role: { select: { id: true, key: true, name: true } }, unit: { select: { id: true, name: true } } },
    });
    await writeAudit(request, {
      action: "ACCESS_DELEGATION_CREATED",
      objectType: "user",
      objectId: toUser.id,
      objectName: toUser.displayName,
      metadata: { delegationId: delegation.id, fromUserId: fromUser.id, fromUserName: fromUser.displayName, role: role.key, unit: unit?.name ?? null, permissions: permissions.length ? permissions : "role", startsAt: body.startsAt.toISOString(), endsAt: body.endsAt.toISOString() },
      reason: body.reason,
      onBehalfOfUserId: fromUser.id !== actorId ? fromUser.id : null,
    });
    return delegation;
  }

  app.get("/api/admin/access/delegations", { preHandler: [requireSystemAdmin] }, async (request) => {
    const query = listFilter.parse(request.query);
    return prisma.accessDelegation.findMany({
      where: { ...(query.userId ? { OR: [{ fromUserId: query.userId }, { toUserId: query.userId }] } : {}), unitId: query.unitId, ...(query.includeInactive ? {} : { revokedAt: null, endsAt: { gt: new Date() } }) },
      orderBy: { startsAt: "desc" },
      take: 500,
      include: { fromUser: { select: { id: true, username: true, displayName: true } }, toUser: { select: { id: true, username: true, displayName: true } }, role: { select: { id: true, key: true, name: true } }, unit: { select: { id: true, name: true } }, createdBy: { select: { id: true, displayName: true } } },
    });
  });

  app.post("/api/admin/access/delegations", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const delegation = await createDelegation(request, delegationSchema.parse(request.body), true);
    return reply.code(201).send(delegation);
  });

  app.post("/api/access/delegations", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const delegation = await createDelegation(request, delegationSchema.parse(request.body), false);
    return reply.code(201).send(delegation);
  });

  app.delete("/api/access/delegations/:id", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const delegation = await prisma.accessDelegation.findUnique({ where: { id }, include: { toUser: { select: { id: true, displayName: true } }, role: { select: { key: true } } } });
    if (!delegation || delegation.revokedAt) throw notFound("Vekalet kaydı bulunamadı.");
    if (delegation.fromUserId !== request.auth!.userId && request.auth!.role !== "SYSTEM_ADMIN") throw new AppError(403, "FORBIDDEN", "Vekaleti yalnız veren kişi veya sistem yöneticisi iptal edebilir.");
    await prisma.accessDelegation.update({ where: { id }, data: { revokedAt: new Date() } });
    await writeAudit(request, { action: "ACCESS_DELEGATION_REVOKED", objectType: "user", objectId: delegation.toUser.id, objectName: delegation.toUser.displayName, metadata: { delegationId: id, role: delegation.role.key, fromUserId: delegation.fromUserId } });
    return reply.code(204).send();
  });

  // ---------------------------------------------------------------------------------------------------------------
  // İş akışı tanımları (belge türü ve birime göre dinamik adımlar)
  app.get("/api/admin/access/workflows", { preHandler: [requireSystemAdmin] }, async () => {
    return prisma.workflowDefinition.findMany({
      orderBy: [{ active: "desc" }, { name: "asc" }],
      include: { steps: { orderBy: { order: "asc" }, include: { role: { select: { id: true, key: true, name: true } } } }, unit: { select: { id: true, name: true } }, _count: { select: { documents: true } } },
    });
  });

  app.post("/api/admin/access/workflows", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const body = workflowSchema.parse(request.body);
    if (body.documentType && !(await documentTypeCatalogue()).some((type) => type.name === body.documentType)) throw new AppError(400, "DOCUMENT_TYPE_INVALID", "Açık belge türü seçin.");
    const steps = validateSteps(body.steps);
    await requireUnit(body.unitId ?? null);
    const existing = await prisma.workflowDefinition.findUnique({ where: { key: body.key } });
    if (existing) throw new AppError(409, "WORKFLOW_EXISTS", "Bu anahtarla bir iş akışı zaten var.", { fields: { key: ["Bu akış anahtarı kullanılıyor."] } });
    const workflow = await prisma.workflowDefinition.create({
      data: { key: body.key, name: body.name, description: body.description, documentType: body.documentType ?? null, unitId: body.unitId ?? null, active: body.active, steps: { create: steps.map((step) => ({ order: step.order, name: step.name, status: step.status, permission: step.permission, roleId: step.roleId ?? null })) } },
      include: { steps: { orderBy: { order: "asc" } } },
    });
    await writeAudit(request, { action: "ACCESS_WORKFLOW_CREATED", objectType: "access", objectId: workflow.id, objectName: workflow.name, metadata: { key: workflow.key, documentType: workflow.documentType, unitId: workflow.unitId, steps: steps.map((step) => `${step.order}:${step.status}`) } });
    return reply.code(201).send(workflow);
  });

  app.patch("/api/admin/access/workflows/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = workflowUpdateSchema.parse(request.body);
    if (body.documentType && !(await documentTypeCatalogue()).some((type) => type.name === body.documentType)) throw new AppError(400, "DOCUMENT_TYPE_INVALID", "Açık belge türü seçin.");
    const workflow = await prisma.workflowDefinition.findUnique({ where: { id }, include: { steps: true } });
    if (!workflow) throw notFound("İş akışı bulunamadı.");
    const steps = body.steps ? validateSteps(body.steps) : null;
    if (body.unitId !== undefined) await requireUnit(body.unitId);
    const updated = await prisma.$transaction(async (tx) => {
      if (steps) {
        // Devam eden belgeler mevcut adım numarasını korur; adım listesi değişince belge, durumuna uyan adımdan sürer.
        await tx.workflowStep.deleteMany({ where: { workflowId: id } });
        await tx.workflowStep.createMany({ data: steps.map((step) => ({ workflowId: id, order: step.order, name: step.name, status: step.status, permission: step.permission, roleId: step.roleId ?? null })) });
      }
      return tx.workflowDefinition.update({
        where: { id },
        data: { name: body.name, description: body.description, documentType: body.documentType === undefined ? undefined : body.documentType, unitId: body.unitId === undefined ? undefined : body.unitId, active: body.active },
        include: { steps: { orderBy: { order: "asc" } } },
      });
    });
    await writeAudit(request, { action: "ACCESS_WORKFLOW_UPDATED", objectType: "access", objectId: id, objectName: updated.name, metadata: { previousSteps: workflow.steps.map((step) => `${step.order}:${step.status}`), nextSteps: updated.steps.map((step) => `${step.order}:${step.status}`), active: updated.active } });
    return updated;
  });

  app.delete("/api/admin/access/workflows/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const workflow = await prisma.workflowDefinition.findUnique({ where: { id }, include: { _count: { select: { documents: true } } } });
    if (!workflow) throw notFound("İş akışı bulunamadı.");
    if (workflow._count.documents) {
      await prisma.workflowDefinition.update({ where: { id }, data: { active: false } });
      await writeAudit(request, { action: "ACCESS_WORKFLOW_DEACTIVATED", objectType: "access", objectId: id, objectName: workflow.name, metadata: { documents: workflow._count.documents } });
      return reply.code(200).send({ deactivated: true });
    }
    await prisma.workflowDefinition.delete({ where: { id } });
    await writeAudit(request, { action: "ACCESS_WORKFLOW_DELETED", objectType: "access", objectId: id, objectName: workflow.name, metadata: { key: workflow.key } });
    return reply.code(204).send();
  });
}
