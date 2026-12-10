import { Prisma } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { companySource } from "../dms/company-snapshot.js";
import { complaintToday } from "../dms/complaints.js";
import { scoreSupplier, type Criterion } from "../dms/supplier-quality.js";
import { AppError, conflict, forbidden, notFound } from "../lib/errors.js";
import { Permission, hasPermission } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { resolveErpCompany } from "../services/erp-companies.js";
import { caseAccess, caseList, qualitySpace, requireQualityWriter } from "../services/quality.js";

const root = "/api/quality/suppliers",
  rules = "/api/quality/supplier-rubrics";
const read = { preHandler: [requireAuth] },
  write = { preHandler: [requireAuth, requireCsrf] };
const text = (length: number) => z.string().trim().min(1).max(length);
const params = z.object({ id: z.uuid() });
const percent = z.number().int().min(0).max(100);
const criteria = z
  .array(z.object({ label: text(100), weight: z.number().int().min(1).max(100) }).strict())
  .min(1)
  .max(20)
  .refine(
    (list) =>
      list.reduce((total, c) => total + c.weight, 0) === 100 &&
      new Set(list.map((c) => c.label.toLocaleLowerCase("tr-TR"))).size === list.length,
  );
const rubricInput = z
  .object({
    id: z.uuid(),
    spaceId: z.uuid(),
    validFrom: z.iso.date(),
    criteria,
    approveAt: percent,
    conditionAt: percent,
  })
  .strict()
  .refine((x) => x.conditionAt < x.approveAt);
const supplierInput = z
  .object({
    id: z.uuid(),
    spaceId: z.uuid(),
    name: text(250),
    code: text(80),
    erpCompany: z.object({ id: z.uuid(), source: companySource }).strict().nullable().default(null),
  })
  .strict();
const assessment = z
  .object({
    id: z.uuid(),
    rubricId: z.uuid(),
    periodStart: z.iso.date(),
    periodEnd: z.iso.date(),
    decidedOn: z.iso.date(),
    scores: z.array(percent).min(1).max(20),
    note: text(2000),
    caseIds: z.array(z.uuid()).max(50).default([]),
  })
  .strict()
  .refine((x) => x.periodStart <= x.periodEnd && x.periodEnd <= x.decidedOn && x.decidedOn <= complaintToday());
const duplicate = () =>
  conflict("QUALITY_RECORD_EXISTS", "Kayıt kimliği, kod veya dönem başka bir kayıtta kullanımda.");
const day = (d: Date) => d.toISOString().slice(0, 10);
const sameCriteria = (a: Prisma.JsonValue, b: Criterion[]) => {
  const parsed = criteria.safeParse(a);
  return (
    parsed.success &&
    parsed.data.length === b.length &&
    parsed.data.every((c, i) => c.label === b[i].label && c.weight === b[i].weight)
  );
};
export async function supplierRoutes(app: FastifyInstance, config: AppConfig) {
  app.get(root, read, async (request) => {
    const { spaceId, asOf } = z.object({ spaceId: z.uuid(), asOf: z.iso.date().optional() }).parse(request.query);
    const { permissions, space } = await qualitySpace(prisma, spaceId, request.auth!.userId);
    const [suppliers, rubrics, approved] = await Promise.all([
      prisma.qualitySupplier.findMany({ where: { spaceId }, orderBy: [{ name: "asc" }, { code: "asc" }] }),
      prisma.supplierRubric.findMany({ where: { spaceId }, orderBy: { version: "desc" } }),
      prisma.$queryRaw`WITH latest AS (
        SELECT DISTINCT ON ("supplierId") "supplierId",id,hundredths,"decidedOn",decision FROM "SupplierAssessment"
        WHERE "spaceId"=${spaceId}::uuid AND "decidedOn" <= ${asOf ?? complaintToday()}::date
        ORDER BY "supplierId","decidedOn" DESC,"periodEnd" DESC,"createdAt" DESC,id DESC)
        SELECT s.id,s.name,s.code,l.hundredths,l."decidedOn",l.id AS "assessmentId" FROM latest l JOIN "QualitySupplier" s ON s.id=l."supplierId"
        WHERE l.decision='APPROVED' ORDER BY s.name,s.code`,
    ]);
    return {
      suppliers,
      rubrics,
      approved,
      canWrite: !space.closedAt && hasPermission(permissions, Permission.UPLOAD),
      canManageRules: !space.closedAt && hasPermission(permissions, Permission.EDIT),
    };
  });
  app.post(root, write, async (request, reply) => {
    const input = supplierInput.parse(request.body),
      actor = request.auth!.userId;
    await requireQualityWriter(prisma, input.spaceId, actor);
    const saved = await prisma.qualitySupplier.findUnique({ where: { id: input.id } });
    if (saved) {
      const sameCompany = input.erpCompany
        ? saved.erpCompanyId === input.erpCompany.id && saved.erpSource === input.erpCompany.source
        : !saved.erpCompanyId && saved.name === input.name;
      if (saved.spaceId !== input.spaceId || saved.code !== input.code || !sameCompany) throw duplicate();
      return { id: saved.id };
    }
    const company = input.erpCompany ? await resolveErpCompany(config, actor, input.erpCompany) : null;
    const created = await prisma.$transaction(async (tx) => {
      await requireQualityWriter(tx, input.spaceId, actor);
      const data = {
        id: input.id,
        spaceId: input.spaceId,
        name: company?.name ?? input.name,
        code: input.code,
        erpCompanyId: company?.id ?? null,
        erpTenantId: company?.tenantId ?? null,
        erpSource: company?.source ?? null,
      };
      if (!(await tx.qualitySupplier.createMany({ data: [data], skipDuplicates: true })).count) {
        const old = await tx.qualitySupplier.findUnique({ where: { id: input.id } });
        if (
          !old ||
          old.spaceId !== data.spaceId ||
          old.code !== data.code ||
          old.erpTenantId !== data.erpTenantId ||
          old.erpSource !== data.erpSource ||
          old.erpCompanyId !== data.erpCompanyId ||
          (!company && old.name !== data.name)
        )
          throw duplicate();
        return false;
      }
      await createActivityAudit(
        auditEntry(request, {
          action: "QUALITY_SUPPLIER_CREATED",
          objectType: "quality_supplier",
          objectId: data.id,
          spaceId: input.spaceId,
        }),
        tx,
      );
      return true;
    });
    return reply.code(created ? 201 : 200).send({ id: input.id });
  });
  app.post(rules, write, async (request, reply) => {
    const input = rubricInput.parse(request.body),
      actor = request.auth!.userId;
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "SharedSpace" WHERE id=${input.spaceId}::uuid FOR UPDATE`;
      const { permissions } = await qualitySpace(tx, input.spaceId, actor, true);
      if (!hasPermission(permissions, Permission.EDIT))
        throw forbidden("Ölçüt yayımlamak için alan düzenleme yetkisi gerekir.");
      const prior = await tx.supplierRubric.findUnique({ where: { id: input.id } });
      if (prior) {
        if (
          prior.spaceId !== input.spaceId ||
          prior.authorId !== actor ||
          day(prior.validFrom) !== input.validFrom ||
          prior.approveAt !== input.approveAt ||
          prior.conditionAt !== input.conditionAt ||
          !sameCriteria(prior.criteria, input.criteria)
        )
          throw duplicate();
        return { id: prior.id, version: prior.version, created: false };
      }
      const last = await tx.supplierRubric.findFirst({
        where: { spaceId: input.spaceId },
        orderBy: { version: "desc" },
      });
      if (last && day(last.validFrom) > input.validFrom)
        throw conflict("RUBRIC_DATE", "Yeni sürüm önceki sürümden daha erken başlayamaz.");
      const version = (last?.version ?? 0) + 1;
      await tx.supplierRubric.create({
        data: { ...input, validFrom: new Date(input.validFrom), version, authorId: actor },
      });
      await createActivityAudit(
        auditEntry(request, {
          action: "SUPPLIER_RUBRIC_PUBLISHED",
          objectType: "supplier_rubric",
          objectId: input.id,
          spaceId: input.spaceId,
        }),
        tx,
      );
      return { id: input.id, version, created: true };
    });
    return reply.code(result.created ? 201 : 200).send(result);
  });
  app.get(root + "/:id", read, async (request) => {
    const { id } = params.parse(request.params),
      actor = request.auth!.userId;
    const s = await prisma.qualitySupplier.findUnique({ where: { id } });
    if (!s) throw notFound();
    await qualitySpace(prisma, s.spaceId, actor);
    const [records, rubrics, visible] = await Promise.all([
      prisma.supplierAssessment.findMany({
        where: { supplierId: id },
        orderBy: [{ decidedOn: "desc" }, { periodEnd: "desc" }],
      }),
      prisma.supplierRubric.findMany({ where: { spaceId: s.spaceId }, orderBy: { version: "desc" } }),
      caseList(actor, s.spaceId) as Promise<{ id: string; number: number; title: string }[]>,
    ]);
    const sources = await prisma.supplierAssessmentCase.findMany({
      where: { assessmentId: { in: records.map((r) => r.id) } },
    });
    return {
      ...s,
      rubrics,
      history: records.map((r) => ({
        ...r,
        rubric: rubrics.find((v) => v.id === r.rubricId),
        sources: visible
          .filter((c) => sources.some((link) => link.caseId === c.id && link.assessmentId === r.id))
          .map(({ id, number, title }) => ({ id, number, title })),
      })),
    };
  });
  app.post(root + "/:id/assessments", write, async (request, reply) => {
    const { id } = params.parse(request.params),
      input = assessment.parse(request.body),
      actor = request.auth!.userId;
    const ids = [...new Set(input.caseIds)].sort();
    const created = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "QualitySupplier" WHERE id=${id}::uuid FOR UPDATE`;
      const supplier = await tx.qualitySupplier.findUnique({ where: { id } });
      if (!supplier) throw notFound();
      const { spaceId } = supplier;
      await requireQualityWriter(tx, spaceId, actor);
      const old = await tx.supplierAssessment.findUnique({ where: { id: input.id } });
      if (old) {
        if (
          old.supplierId !== id ||
          old.authorId !== actor ||
          old.rubricId !== input.rubricId ||
          day(old.periodStart) !== input.periodStart ||
          day(old.periodEnd) !== input.periodEnd ||
          day(old.decidedOn) !== input.decidedOn ||
          old.note !== input.note ||
          JSON.stringify(old.scores) !== JSON.stringify(input.scores)
        )
          throw duplicate();
        const links = await tx.supplierAssessmentCase.findMany({
          where: { assessmentId: old.id },
          select: { caseId: true },
          orderBy: { caseId: "asc" },
        });
        if (JSON.stringify(ids) !== JSON.stringify(links.map((l) => l.caseId))) throw duplicate();
        return false;
      }
      const periodStart = new Date(input.periodStart),
        periodEnd = new Date(input.periodEnd),
        decidedOn = new Date(input.decidedOn);
      if (
        await tx.supplierAssessment.findFirst({
          where: { supplierId: id, periodStart: { lte: periodEnd }, periodEnd: { gte: periodStart } },
          select: { id: true },
        })
      )
        throw conflict("PERIOD_OVERLAP", "Bu tedarikçinin değerlendirme dönemi mevcut bir dönemle çakışıyor.");
      const rubric = await tx.supplierRubric.findFirst({
        where: { spaceId, validFrom: { lte: periodEnd } },
        orderBy: [{ validFrom: "desc" }, { version: "desc" }],
      });
      if (!rubric || rubric.id !== input.rubricId)
        throw conflict("RUBRIC_CHANGED", "Dönem sonundaki geçerli ölçüt sürümünü seçin.");
      const rules = criteria.parse(rubric.criteria);
      if (rules.length !== input.scores.length)
        throw new AppError(400, "SCORE_COUNT", "Her ölçüt için bir puan gerekir.");
      for (const caseId of ids) {
        const { record } = await caseAccess(tx, caseId, actor);
        if (record.spaceId !== spaceId) throw notFound();
      }
      const result = scoreSupplier(rules, input.scores, rubric.approveAt, rubric.conditionAt);
      await tx.supplierAssessment.create({
        data: {
          id: input.id,
          supplierId: id,
          spaceId,
          rubricId: rubric.id,
          periodStart,
          periodEnd,
          decidedOn,
          scores: input.scores,
          ...result,
          note: input.note,
          authorId: actor,
        },
      });
      if (ids.length)
        await tx.supplierAssessmentCase.createMany({
          data: ids.map((caseId) => ({ assessmentId: input.id, caseId, spaceId })),
        });
      await createActivityAudit(
        auditEntry(request, {
          action: "SUPPLIER_ASSESSED",
          objectType: "supplier_assessment",
          objectId: input.id,
          spaceId,
        }),
        tx,
      );
      return true;
    });
    return reply.code(created ? 201 : 200).send({ id: input.id });
  });
}
