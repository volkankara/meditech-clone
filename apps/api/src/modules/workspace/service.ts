import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  approvalFilter,
  docFilter,
  leaveNames,
  onboardingFilter,
  overview,
  type Actor,
  type Approval,
  type Page,
} from '@portal/contracts';
import type { Database } from '../../shared/db';
import { offset, searchFor } from '../../shared/http';
import { users } from '../../shared/auth/schema';
import { employees, leaves } from '../hr/schema';
import { departmentList, leaveQueueScope, listOnboardings, personalScope } from '../hr/service';
import { documents, revisions } from '../documents/schema';
import { documentQueueScope, listDocuments } from '../documents/service';

export async function approvals(
  db: Database,
  user: Actor,
  filter: z.infer<typeof approvalFilter>,
): Promise<Page<Approval>> {
  const leaveQuery = db
    .select({
      id: leaves.id,
      kind: sql<'leave' | 'document'>`'leave'::text`.as('kind'),
      title:
        sql<string>`case ${leaves.type} when 'annual' then ${leaveNames.annual} when 'sick' then ${leaveNames.sick}
      when 'unpaid' then ${leaveNames.unpaid} else ${leaveNames.excused} end`.as('title'),
      person: employees.fullName,
      createdAt: leaves.createdAt,
    })
    .from(leaves)
    .innerJoin(employees, eq(employees.id, leaves.employeeId))
    .where(leaveQueueScope(user));
  const docQuery = db
    .select({
      id: documents.id,
      kind: sql<'leave' | 'document'>`'document'::text`.as('kind'),
      title: revisions.title,
      person: users.name,
      createdAt: sql<string>`coalesce(${revisions.submittedAt}, ${revisions.createdAt})`.as(
        'created_at',
      ),
    })
    .from(documents)
    .innerJoin(
      revisions,
      and(eq(revisions.documentId, documents.id), eq(revisions.version, documents.currentVersion)),
    )
    .innerJoin(users, eq(users.id, revisions.authorId))
    .where(documentQueueScope(user));
  const queue = leaveQuery.unionAll(docQuery).as('approval_queue');
  const where = and(
    filter.kind ? eq(queue.kind, filter.kind) : undefined,
    searchFor(filter.q, queue.title, queue.person),
  );
  const items = await db
    .select()
    .from(queue)
    .where(where)
    .orderBy(desc(queue.createdAt), asc(queue.kind), desc(queue.id))
    .limit(filter.size)
    .offset(offset(filter));
  const total = await db.$count(queue, where);
  return { items, total, page: filter.page, size: filter.size };
}
export async function overviewData(db: Database, user: Actor): Promise<z.infer<typeof overview>> {
  const departments = await departmentList(db);
  const pendingLeaves = await db.$count(leaves, and(personalScope(user, leaves.employeeId), eq(leaves.status, 'pending')));
  const onboarding = await listOnboardings(db, user, onboardingFilter.parse({ status: 'open', size: 1 }));
  const publishedDocuments = await listDocuments(db, user, docFilter.parse({ status: 'published', size: 1 }));
  const queue = await approvals(db, user, approvalFilter.parse({ size: 4 }));
  const docs = await listDocuments(db, user, docFilter.parse({ size: 4 }));
  return {
    activeEmployees: departments.reduce((n, dep) => n + dep.activeCount, 0),
    departments,
    pendingLeaves,
    openOnboardings: onboarding.total,
    publishedDocuments: publishedDocuments.total,
    approvalsTotal: queue.total,
    approvals: queue.items,
    recentDocuments: docs.items,
  };
}
