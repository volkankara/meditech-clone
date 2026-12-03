import type { Prisma } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { complaintChannels, complaintToday, referenceKinds } from "../dms/complaints.js";
import { companySource } from "../dms/company-snapshot.js";
import { AppError, conflict, forbidden } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { complaintContext, complaintDetail, complaintList } from "../services/complaints.js";
import { resolveErpCompany } from "../services/erp-companies.js";
import { caseCandidates, recordCaseOpening, requireCandidate, requireQualityWriter, versionAccess } from "../services/quality.js";

const path = "/api/quality/complaints";
const read = { preHandler: [requireAuth] };
const write = { preHandler: [requireAuth, requireCsrf] };
const params = z.object({ id: z.uuid() });
const text = (max: number) => z.string().trim().min(1).max(max);
const intake = z.object({
  id: z.uuid(), spaceId: z.uuid(), company: text(250),
  erpCompany: z.object({ id: z.uuid(), source: companySource }).strict().nullable().default(null),
  referenceKind: z.enum(referenceKinds), reference: text(160), channel: z.enum(complaintChannels),
  title: text(200), description: text(4000), receivedOn: z.iso.date(), responseDueOn: z.iso.date(),
  ownerId: z.uuid(), teamIds: z.array(z.uuid()).max(40).default([]),
}).strict();
const eventFields = { id: z.uuid(), note: text(4000), evidenceVersionId: z.uuid().nullable().default(null) };
const eventInput = z.discriminatedUnion("kind", [
  z.object({ ...eventFields, kind: z.literal("RESPONSE"), respondedOn: z.iso.date() }).strict(),
  z.object({ ...eventFields, kind: z.enum(["NOTE", "RESOLUTION"]) }).strict(),
]);
const caseInput = z.object({ ownerId: z.uuid(), dueAt: z.iso.date() }).strict();
const intakeTeam = { team: { select: { userId: true } } } as const;
type Saved = Prisma.CustomerComplaintGetPayload<{ include: typeof intakeTeam }>;
type Intake = z.infer<typeof intake>;

function checkIntake(prior: Saved, input: Intake, actor: string, teamIds: string[]) {
  const sameCompany = input.erpCompany ? prior.erpCompanyId === input.erpCompany.id && prior.erpSource === input.erpCompany.source :
    !prior.erpCompanyId && prior.company === input.company;
  if (!sameCompany || prior.spaceId !== input.spaceId || prior.reporterId !== actor || prior.ownerId !== input.ownerId ||
      prior.title !== input.title || prior.description !== input.description || prior.channel !== input.channel ||
      prior.referenceKind !== input.referenceKind || prior.reference !== input.reference || prior.receivedOn.toISOString().slice(0, 10) !== input.receivedOn ||
      prior.responseDueOn.toISOString().slice(0, 10) !== input.responseDueOn || prior.team.length !== teamIds.length ||
      !prior.team.every(member => teamIds.includes(member.userId))) {
    throw conflict("COMPLAINT_CONFLICT", "Bu kayıt kimliği başka bir şikâyette kullanılmış.");
  }
}

export async function complaintRoutes(app: FastifyInstance, config: AppConfig) {
  app.get(path, read, request => {
    const query = z.object({ spaceId: z.uuid(), before: z.coerce.number().int().positive().max(2147483647).optional(),
      filter: z.enum(["all", "late", "open", "resolved", "escalated"]).default("all") }).parse(request.query);
    return complaintList(query.spaceId, request.auth!.userId, query.filter, query.before);
  });
  app.get(path + "/:id", read, request => complaintDetail(params.parse(request.params).id, request.auth!.userId));

  app.post(path, write, async (request, reply) => {
    const input = intake.parse(request.body);
    const actor = request.auth!.userId;
    if (input.receivedOn > complaintToday() || input.responseDueOn < input.receivedOn) {
      throw new AppError(400, "COMPLAINT_DATE", "Alım tarihi en geç bugün, yanıt hedefi en erken alım tarihi olabilir.");
    }
    const teamIds = [...new Set(input.teamIds)].filter(id => id !== input.ownerId);
    await requireQualityWriter(prisma, input.spaceId, actor);
    const prior = await prisma.customerComplaint.findUnique({ where: { id: input.id }, include: intakeTeam });
    if (prior) {
      checkIntake(prior, input, actor, teamIds);
      return { id: prior.id, created: false };
    }
    // An external directory read must not hold the complaint transaction open.
    const company = input.erpCompany ? await resolveErpCompany(config, actor, input.erpCompany) : null;
    const created = await prisma.$transaction(async tx => {
      await requireQualityWriter(tx, input.spaceId, actor);
      const candidates = new Set((await caseCandidates(tx, input.spaceId, actor)).map(user => user.id));
      if (![input.ownerId, ...teamIds].every(id => candidates.has(id))) throw forbidden("Çözüm ekibine alana erişimi olan etkin kullanıcıları seçin.");
      const inserted = await tx.customerComplaint.createMany({ skipDuplicates: true, data: [{
        id: input.id, spaceId: input.spaceId, company: company?.name ?? input.company, erpCompanyId: company?.id,
        erpTenantId: company?.tenantId, erpSource: company?.source, referenceKind: input.referenceKind, reference: input.reference,
        channel: input.channel, title: input.title, description: input.description, receivedOn: new Date(input.receivedOn),
        responseDueOn: new Date(input.responseDueOn), ownerId: input.ownerId, reporterId: actor,
      }] });
      if (!inserted.count) {
        checkIntake(await tx.customerComplaint.findUniqueOrThrow({ where: { id: input.id }, include: intakeTeam }), input, actor, teamIds);
        return false;
      }
      if (teamIds.length) await tx.complaintTeamMember.createMany({ data: teamIds.map(userId => ({ complaintId: input.id, userId })) });
      await createActivityAudit(auditEntry(request, { action: "CUSTOMER_COMPLAINT_CREATED", objectType: "customer_complaint", objectId: input.id, spaceId: input.spaceId }), tx);
      return true;
    });
    return reply.code(created ? 201 : 200).send({ id: input.id, created });
  });

  app.post(path + "/:id/events", write, async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = eventInput.parse(request.body);
    const actor = request.auth!.userId;
    const respondedOn = input.kind === "RESPONSE" ? new Date(input.respondedOn) : null;
    const created = await prisma.$transaction(async tx => {
      const { record } = await complaintContext(tx, id, actor, true);
      const prior = await tx.complaintEvent.findUnique({ where: { id: input.id } });
      if (prior) {
        if (prior.complaintId !== id || prior.actorId !== actor || prior.kind !== input.kind || prior.note !== input.note ||
            prior.respondedOn?.getTime() !== respondedOn?.getTime() || prior.evidenceVersionId !== input.evidenceVersionId) {
          throw conflict("COMPLAINT_EVENT_CONFLICT", "Bu işlem kimliği başka bir takip kaydında kullanılmış.");
        }
        return false;
      }
      if (input.kind === "RESPONSE" && (input.respondedOn < record.receivedOn.toISOString().slice(0, 10) || input.respondedOn > complaintToday())) {
        throw new AppError(400, "COMPLAINT_RESPONSE_DATE", "Yanıt tarihi, şikâyetin alındığı gün ile bugün arasında olmalıdır.");
      }
      if (input.kind === "RESOLUTION") {
        if (record.qualityCase || record._count.events) throw conflict("COMPLAINT_OUTCOME", "Bu şikâyet zaten sonuçlandırılmış.");
        if (!await tx.complaintEvent.count({ where: { complaintId: id, kind: "RESPONSE" } })) {
          throw conflict("COMPLAINT_RESPONSE_REQUIRED", "Doğrudan çözümden önce müşteriye verilen yanıtı kaydedin.");
        }
      }
      if (input.evidenceVersionId) await versionAccess(tx, input.evidenceVersionId, record.spaceId, actor, true);
      const inserted = await tx.complaintEvent.createMany({ skipDuplicates: true, data: [{
        id: input.id, complaintId: id, kind: input.kind, note: input.note, respondedOn, actorId: actor, evidenceVersionId: input.evidenceVersionId,
      }] });
      if (!inserted.count) throw conflict("COMPLAINT_EVENT_CONFLICT", "Bu işlem kimliği başka bir takip kaydında kullanılmış.");
      await createActivityAudit(auditEntry(request, { action: "CUSTOMER_COMPLAINT_" + input.kind, objectType: "customer_complaint",
        objectId: id, spaceId: record.spaceId, metadata: { eventId: input.id } }), tx);
      return true;
    });
    return reply.code(created ? 201 : 200).send({ id: input.id, created });
  });

  app.post(path + "/:id/case", write, async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = caseInput.parse(request.body);
    const actor = request.auth!.userId;
    const result = await prisma.$transaction(async tx => {
      const { record, canOpenCase } = await complaintContext(tx, id, actor, true);
      if (!canOpenCase) throw forbidden("Şikâyetten DÖF açmak için alanda kayıt açma yetkisi gerekiyor.");
      if (record.qualityCase) return { id: record.qualityCase.id, created: false };
      if (record._count.events) throw conflict("COMPLAINT_OUTCOME", "Doğrudan çözülen şikâyet için DÖF açılamaz.");
      await requireCandidate(tx, record.spaceId, input.ownerId);
      const qualityCase = await tx.qualityCase.create({ data: { complaintId: id, spaceId: record.spaceId, source: "Müşteri şikâyeti",
        title: record.title, description: record.description, reporterId: actor, ownerId: input.ownerId, dueAt: new Date(input.dueAt) } });
      await recordCaseOpening(tx, request, qualityCase, { complaintId: id });
      await createActivityAudit(auditEntry(request, { action: "CUSTOMER_COMPLAINT_ESCALATED", objectType: "customer_complaint",
        objectId: id, spaceId: record.spaceId, metadata: { caseId: qualityCase.id } }), tx);
      return { id: qualityCase.id, created: true };
    });
    return reply.code(result.created ? 201 : 200).send(result);
  });
}
