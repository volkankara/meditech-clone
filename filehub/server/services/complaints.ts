import type { Prisma } from "@prisma/client";
import { complaintToday } from "../dms/complaints.js";
import { forbidden, notFound } from "../lib/errors.js";
import { hasPermission, Permission } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import { qualitySpace, visibleQualityEvidence } from "./quality.js";

const person = { id: true, displayName: true, username: true } as const;
const linkedCase = { id: true, number: true, status: true, createdAt: true, reporter: { select: person } } as const;
const resolutionCount = { select: { events: { where: { kind: "RESOLUTION" } } } } as const;
const dateKey = (value: Date) => value.toISOString().slice(0, 10);

function summary(record: { receivedOn: Date; responseDueOn: Date; qualityCase: unknown; _count: { events: number } }, firstResponse: Date | null, today: string) {
  return {
    outcome: record.qualityCase ? "ESCALATED" : record._count.events ? "RESOLVED" : "OPEN",
    overdue: !firstResponse && dateKey(record.responseDueOn) < today,
    firstResponseOn: firstResponse,
    responseDays: firstResponse ? (firstResponse.getTime() - record.receivedOn.getTime()) / 86_400_000 : null,
  };
}

export async function complaintList(spaceId: string, actor: string, filter: "all" | "late" | "open" | "resolved" | "escalated", before?: number) {
  await qualitySpace(prisma, spaceId, actor);
  const today = complaintToday();
  const filters: Record<typeof filter, Prisma.CustomerComplaintWhereInput> = {
    all: {},
    late: { responseDueOn: { lt: new Date(today) }, events: { none: { kind: "RESPONSE" } } },
    open: { qualityCase: null, events: { none: { kind: "RESOLUTION" } } },
    resolved: { events: { some: { kind: "RESOLUTION" } } },
    escalated: { qualityCase: { isNot: null } },
  };
  const limit = 25;
  const rows = await prisma.customerComplaint.findMany({
    where: { spaceId, ...filters[filter], ...(before && { number: { lt: before } }) },
    orderBy: { number: "desc" }, take: limit + 1,
    select: {
      id: true, number: true, title: true, company: true, receivedOn: true, responseDueOn: true, owner: { select: person },
      events: { where: { kind: "RESPONSE" }, orderBy: { respondedOn: "asc" }, take: 1, select: { respondedOn: true } },
      qualityCase: { select: { id: true } }, _count: resolutionCount,
    },
  });
  const items = rows.slice(0, limit).map(row => {
    const { events, qualityCase, _count, ...item } = row;
    return { ...item, ...summary({ ...item, qualityCase, _count }, events[0]?.respondedOn ?? null, today) };
  });
  return { items, nextBefore: rows.length > limit ? items[limit - 1].number : null };
}

export async function complaintContext(db: Prisma.TransactionClient, id: string, actor: string, write = false) {
  if (write) await db.$queryRaw`SELECT id FROM "CustomerComplaint" WHERE id = ${id}::uuid FOR UPDATE`;
  const record = await db.customerComplaint.findUnique({ where: { id }, include: {
    owner: { select: person }, reporter: { select: person }, team: { select: { user: { select: person } }, orderBy: { user: { username: "asc" } } },
    qualityCase: { select: linkedCase }, _count: resolutionCount,
  } });
  if (!record) throw notFound("Müşteri şikâyeti bulunamadı.");
  const { permissions, space } = await qualitySpace(db, record.spaceId, actor, write);
  const canHandle = !space.closedAt && (hasPermission(permissions, Permission.EDIT) || record.ownerId === actor ||
    record.team.some(member => member.user.id === actor));
  if (write && !canHandle) throw forbidden("Şikâyeti sorumlu, çözüm ekibi veya alan düzenleyicisi işleyebilir.");
  return { record, canHandle, canOpenCase: canHandle && hasPermission(permissions, Permission.UPLOAD), spaceName: space.name };
}

export async function complaintDetail(id: string, actor: string) {
  const { record, canHandle, canOpenCase, spaceName } = await complaintContext(prisma, id, actor);
  const events = await prisma.complaintEvent.findMany({ where: { complaintId: id },
    select: { id: true, kind: true, note: true, createdAt: true, respondedOn: true, evidenceVersionId: true, actor: { select: person } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const firstResponse = events.reduce<Date | null>((first, event) =>
    event.respondedOn && (!first || event.respondedOn < first) ? event.respondedOn : first, null);
  const withEvidence = await visibleQualityEvidence(record.spaceId, actor, events);
  return { id, number: record.number, title: record.title, description: record.description, spaceId: record.spaceId, spaceName,
    channel: record.channel, company: record.company, erpCompanyId: record.erpCompanyId, referenceKind: record.referenceKind, reference: record.reference,
    receivedOn: record.receivedOn, responseDueOn: record.responseDueOn, createdAt: record.createdAt, owner: record.owner, reporter: record.reporter,
    team: record.team.map(member => member.user), qualityCase: record.qualityCase, canHandle, canOpenCase,
    ...summary(record, firstResponse, complaintToday()), events: events.map(withEvidence) };
}
