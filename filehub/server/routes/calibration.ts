import { Prisma } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { complaintToday } from "../dms/complaints.js";
import { AppError, conflict, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import {
  qualitySpace,
  recordCaseOpening,
  requireCandidate,
  requireQualityWriter,
  versionAccess,
  visibleQualityEvidence,
} from "../services/quality.js";

const root = "/api/quality/devices";
const read = { preHandler: [requireAuth] },
  write = { preHandler: [requireAuth, requireCsrf] };
const text = (length: number) => z.string().trim().min(1).max(length);
const measurement = z
  .number()
  .min(-999999999)
  .max(999999999)
  .refine((n) => new Prisma.Decimal(n).decimalPlaces() <= 6);
const idParam = z.object({ id: z.uuid() });
const deviceInput = z
  .object({
    id: z.uuid(),
    spaceId: z.uuid(),
    name: text(160),
    serial: text(100),
    location: text(160),
    ownerId: z.uuid(),
    unit: text(40),
    lowerLimit: measurement,
    upperLimit: measurement,
    intervalDays: z.number().int().min(1).max(3650),
    firstDueOn: z.iso.date(),
  })
  .strict()
  .refine((x) => x.lowerLimit <= x.upperLimit);
const calibrationInput = z
  .object({
    id: z.uuid(),
    measuredOn: z.iso.date(),
    value: measurement,
    useDecision: z.enum(["USE", "HOLD"]),
    note: text(1500),
    certificateId: z.uuid(),
  })
  .strict();
const order = [{ measuredOn: "desc" }, { createdAt: "desc" }, { id: "desc" }] as const;
async function deviceContext(db: Prisma.TransactionClient, id: string, actor: string, writing = false) {
  const device = await db.qualityDevice.findUnique({ where: { id } });
  if (!device) throw notFound("Cihaz bulunamadı.");
  if (writing) await requireQualityWriter(db, device.spaceId, actor);
  else await qualitySpace(db, device.spaceId, actor);
  return device;
}
function state(device: { firstDueOn: Date }, latest?: { nextDueOn: Date; useDecision: string }) {
  const dueOn = latest?.nextDueOn ?? device.firstDueOn;
  const expired = dueOn.toISOString().slice(0, 10) < complaintToday();
  return { dueOn, expired, usage: expired || latest?.useDecision === "HOLD" ? "HOLD" : latest ? "USE" : "PENDING" };
}
export async function calibrationRoutes(app: FastifyInstance) {
  app.get(root, read, async (request) => {
    const { spaceId, expired } = z
      .object({ spaceId: z.uuid(), expired: z.enum(["0", "1"]).default("0") })
      .parse(request.query);
    await qualitySpace(prisma, spaceId, request.auth!.userId);
    const devices = await prisma.qualityDevice.findMany({
      where: { spaceId },
      include: { calibrations: { orderBy: [...order], take: 1, select: { nextDueOn: true, useDecision: true } } },
      orderBy: [{ name: "asc" }, { serial: "asc" }],
    });
    return devices
      .map(({ calibrations, ...device }) => ({ ...device, ...state(device, calibrations[0]) }))
      .filter((d) => expired === "0" || d.expired);
  });
  app.post(root, write, async (request, reply) => {
    const input = deviceInput.parse(request.body),
      actor = request.auth!.userId;
    const created = await prisma.$transaction(async (tx) => {
      await requireQualityWriter(tx, input.spaceId, actor);
      await requireCandidate(tx, input.spaceId, input.ownerId);
      const data = { ...input, firstDueOn: new Date(input.firstDueOn) };
      const added = await tx.qualityDevice.createMany({ data: [data], skipDuplicates: true });
      if (!added.count) {
        const old = await tx.qualityDevice.findUnique({ where: { id: input.id } });
        if (
          !old ||
          old.spaceId !== input.spaceId ||
          old.serial !== input.serial ||
          old.name !== input.name ||
          old.location !== input.location ||
          old.ownerId !== input.ownerId ||
          old.unit !== input.unit ||
          !old.lowerLimit.equals(input.lowerLimit) ||
          !old.upperLimit.equals(input.upperLimit) ||
          old.intervalDays !== input.intervalDays ||
          +old.firstDueOn !== +data.firstDueOn
        )
          throw conflict("DEVICE_EXISTS", "Cihaz kimliği veya seri numarası kullanımda.");
        return false;
      }
      await createActivityAudit(
        auditEntry(request, {
          action: "QUALITY_DEVICE_CREATED",
          objectType: "quality_device",
          objectId: input.id,
          spaceId: input.spaceId,
        }),
        tx,
      );
      return true;
    });
    return reply.code(created ? 201 : 200).send({ id: input.id });
  });
  app.get(root + "/:id", read, async (request) => {
    const { id } = idParam.parse(request.params),
      actor = request.auth!.userId,
      device = await deviceContext(prisma, id, actor);
    const rows = await prisma.qualityCalibration.findMany({ where: { deviceId: id }, orderBy: [...order] });
    const evidence = await visibleQualityEvidence(
      device.spaceId,
      actor,
      rows.map((r) => ({ evidenceVersionId: r.certificateId })),
    );
    const people = await prisma.user.findMany({
      where: { id: { in: [device.ownerId, ...rows.map((r) => r.actorId)] } },
      select: { id: true, displayName: true, username: true },
    });
    const cases = await prisma.qualityCase.findMany({
      where: { spaceId: device.spaceId, id: { in: rows.flatMap((r) => (r.caseId ? [r.caseId] : [])) } },
      select: { id: true, number: true, status: true },
    });
    return {
      ...device,
      ...state(device, rows[0]),
      owner: people.find((p) => p.id === device.ownerId),
      calibrations: rows.map(({ certificateId, actorId, caseId, ...row }) => ({
        ...evidence({ ...row, evidenceVersionId: certificateId }),
        actor: people.find((p) => p.id === actorId),
        qualityCase: cases.find((c) => c.id === caseId) ?? null,
      })),
    };
  });
  app.post(root + "/:id/calibrations", write, async (request, reply) => {
    const { id } = idParam.parse(request.params),
      input = calibrationInput.parse(request.body),
      actor = request.auth!.userId;
    const created = await prisma.$transaction(async (tx) => {
      const device = await deviceContext(tx, id, actor, true);
      const prior = await tx.qualityCalibration.findUnique({ where: { id: input.id } });
      const same = (row: NonNullable<typeof prior>) =>
        row.deviceId === id &&
        row.actorId === actor &&
        row.measuredOn.toISOString().slice(0, 10) === input.measuredOn &&
        row.value.equals(input.value) &&
        row.note === input.note &&
        row.useDecision === input.useDecision &&
        row.certificateId === input.certificateId;
      if (prior) {
        if (!same(prior)) throw conflict("CALIBRATION_ID", "Ölçüm kimliği kullanımda.");
        return false;
      }
      if (input.measuredOn > complaintToday()) throw new AppError(400, "MEASURED_ON", "Ölçüm tarihi gelecekte olamaz.");
      await versionAccess(tx, input.certificateId, device.spaceId, actor, true);
      const withinLimits = device.lowerLimit.lte(input.value) && device.upperLimit.gte(input.value);
      if (!withinLimits && input.useDecision === "USE")
        throw new AppError(400, "OUT_OF_RANGE", "Limit dışı cihaz kullanıma alınamaz.");
      const nextDueOn = new Date(input.measuredOn);
      nextDueOn.setUTCDate(nextDueOn.getUTCDate() + device.intervalDays);
      const added = await tx.qualityCalibration.createMany({
        data: [
          {
            ...input,
            deviceId: id,
            spaceId: device.spaceId,
            actorId: actor,
            withinLimits,
            nextDueOn,
            measuredOn: new Date(input.measuredOn),
          },
        ],
        skipDuplicates: true,
      });
      if (!added.count) {
        if (!same(await tx.qualityCalibration.findUniqueOrThrow({ where: { id: input.id } })))
          throw conflict("CALIBRATION_ID", "Ölçüm kimliği kullanımda.");
        return false;
      }
      await createActivityAudit(
        auditEntry(request, {
          action: "CALIBRATION_RECORDED",
          objectType: "calibration",
          objectId: input.id,
          spaceId: device.spaceId,
        }),
        tx,
      );
      return true;
    });
    return reply.code(created ? 201 : 200).send({ id: input.id });
  });
  app.post("/api/quality/calibrations/:id/case", write, async (request, reply) => {
    const { id } = idParam.parse(request.params),
      actor = request.auth!.userId;
    const input = z.object({ ownerId: z.uuid(), dueAt: z.iso.date() }).strict().parse(request.body);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "QualityCalibration" WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.qualityCalibration.findUnique({ where: { id }, include: { device: true } });
      if (!row) throw notFound();
      await requireQualityWriter(tx, row.spaceId, actor);
      if (row.caseId) return { id: row.caseId, created: false };
      if (row.withinLimits) throw conflict("CALIBRATION_IN_RANGE", "Bu ölçüm belirlenen limitler içinde.");
      await requireCandidate(tx, row.spaceId, input.ownerId);
      const c = await tx.qualityCase.create({
        data: {
          spaceId: row.spaceId,
          source: "Kalibrasyon",
          title: ("Limit dışı kalibrasyon · " + row.device.name).slice(0, 200),
          description: row.device.serial + " · " + row.value.toString() + " " + row.device.unit + " · " + row.note,
          reporterId: actor,
          ownerId: input.ownerId,
          dueAt: new Date(input.dueAt),
        },
      });
      await tx.qualityCalibration.update({ where: { id }, data: { caseId: c.id } });
      await recordCaseOpening(tx, request, c, { calibrationId: id });
      return { id: c.id, created: true };
    });
    return reply.code(result.created ? 201 : 200).send(result);
  });
}
