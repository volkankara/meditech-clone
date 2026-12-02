import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  getTableColumns,
  gte,
  inArray,
  lte,
  ne,
  notExists,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import {
  departmentInput,
  employeeFilter,
  employeeInput,
  leaveFilter,
  leaveInput,
  managesHr,
  onboardingFilter,
  onboardingInput,
  type Actor,
  type Decision,
  type Department,
  type Employee,
  type Leave,
  type Onboarding,
  type Page,
} from '@portal/contracts';
import type { Database, Tx } from '../../shared/db';
import { ensure, first, offset, searchFor } from '../../shared/http';
import { sessions, users } from '../../shared/auth/schema';
import { departments, employees, leaves, onboardings, tasks } from './schema';

export function requireHr(user: Actor) {
  ensure(managesHr(user.role), 403, 'Bu işlem İK yetkisi gerektirir.');
}
export async function departmentList(db: Database): Promise<Department[]> {
  return db
    .select({ ...getTableColumns(departments), activeCount: count(employees.id) })
    .from(departments)
    .leftJoin(employees, and(eq(employees.departmentId, departments.id), eq(employees.status, 'active')))
    .groupBy(departments.id)
    .orderBy(asc(departments.name));
}
export async function saveDepartment(
  db: Database,
  user: Actor,
  departmentId: number | null,
  input: z.infer<typeof departmentInput>,
) {
  requireHr(user);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(4310002)`);
    const all = await tx
      .select({ id: departments.id, parentId: departments.parentId })
      .from(departments);
    const parents = new Map(all.map((row) => [row.id, row.parentId]));
    let cursor = input.parentId;
    const visited = new Set<number>();
    while (cursor !== null) {
      ensure(parents.has(cursor), 422, 'Üst birim bulunamadı.');
      ensure(cursor !== departmentId && !visited.has(cursor), 409, 'Birim kendisinin altına taşınamaz.');
      visited.add(cursor);
      cursor = parents.get(cursor) ?? null;
    }
    return departmentId === null
      ? first(await tx.insert(departments).values(input).returning({ id: departments.id }))
      : first(
          await tx
            .update(departments)
            .set(input)
            .where(eq(departments.id, departmentId))
            .returning({ id: departments.id }),
        );
  });
}
export async function listEmployees(
  db: Database,
  filter: z.infer<typeof employeeFilter>,
): Promise<Page<Employee>> {
  const where = and(
    searchFor(filter.q, employees.fullName, employees.code, employees.title, employees.email),
    filter.departmentId ? eq(employees.departmentId, filter.departmentId) : undefined,
    filter.status ? eq(employees.status, filter.status) : undefined,
  );
  const [items, totals] = await Promise.all([
    db
      .select({ ...getTableColumns(employees), departmentName: departments.name })
      .from(employees)
      .innerJoin(departments, eq(employees.departmentId, departments.id))
      .where(where)
      .orderBy(asc(employees.fullName), asc(employees.id))
      .limit(filter.size)
      .offset(offset(filter)),
    db.select({ n: count() }).from(employees).where(where),
  ]);
  return { items, total: first(totals).n, page: filter.page, size: filter.size };
}
export async function employeeCard(db: Database, id: number): Promise<Employee> {
  return first(
    await db
      .select({ ...getTableColumns(employees), departmentName: departments.name })
      .from(employees)
      .innerJoin(departments, eq(employees.departmentId, departments.id))
      .where(eq(employees.id, id)),
  );
}
export async function saveEmployee(
  db: Database,
  user: Actor,
  id: number | null,
  input: z.infer<typeof employeeInput>,
) {
  requireHr(user);
  if (id === null)
    return first(await db.insert(employees).values(input).returning({ id: employees.id }));
  return db.transaction(async (tx) => {
    const card = first(
      await tx.update(employees).set(input).where(eq(employees.id, id)).returning({ id: employees.id }),
    );
    if (input.status === 'inactive') {
      const linked = tx.select({ id: users.id }).from(users).where(eq(users.employeeId, id));
      await tx.delete(sessions).where(inArray(sessions.userId, linked));
    }
    return card;
  });
}
export function personalScope(
  user: Actor,
  column: typeof leaves.employeeId | typeof onboardings.employeeId,
) {
  return managesHr(user.role) ? undefined : eq(column, user.employeeId ?? -1);
}
type LeaveRecord = typeof leaves.$inferSelect;
export const canReviewLeave = (
  user: Actor,
  row: Pick<LeaveRecord, 'status' | 'employeeId' | 'requestedBy'>,
) =>
  managesHr(user.role) &&
  row.status === 'pending' &&
  row.employeeId !== user.employeeId &&
  row.requestedBy !== user.id;
const canCancelLeave = (user: Actor, row: Pick<LeaveRecord, 'status' | 'employeeId' | 'requestedBy'>) =>
  row.status === 'pending' &&
  (managesHr(user.role) || row.employeeId === user.employeeId || row.requestedBy === user.id);
export function leaveQueueScope(user: Actor) {
  return and(
    eq(leaves.status, 'pending'),
    ne(leaves.requestedBy, user.id),
    ne(leaves.employeeId, user.employeeId ?? -1),
    managesHr(user.role) ? undefined : sql`false`,
  );
}
export async function listLeaves(
  db: Database,
  user: Actor,
  filter: z.infer<typeof leaveFilter>,
  onlyId?: number,
): Promise<Page<Leave>> {
  const where = and(
    personalScope(user, leaves.employeeId),
    onlyId ? eq(leaves.id, onlyId) : undefined,
    filter.status ? eq(leaves.status, filter.status) : undefined,
    searchFor(filter.q, employees.fullName, departments.name),
  );
  const base = () =>
    db
      .select({
        ...getTableColumns(leaves),
        employeeName: employees.fullName,
        departmentName: departments.name,
        decidedBy: users.name,
      })
      .from(leaves)
      .innerJoin(employees, eq(leaves.employeeId, employees.id))
      .innerJoin(departments, eq(employees.departmentId, departments.id))
      .leftJoin(users, eq(leaves.decidedBy, users.id));
  const [rows, total] = await Promise.all([
    base()
      .where(where)
      .orderBy(desc(leaves.createdAt), desc(leaves.id))
      .limit(filter.size)
      .offset(offset(filter)),
    db.$count(base().where(where).as('visible_leaves')),
  ]);
  return {
    items: rows.map((row) => ({
      ...row,
      canDecide: canReviewLeave(user, row),
      canCancel: canCancelLeave(user, row),
    })),
    total,
    page: filter.page,
    size: filter.size,
  };
}
export async function lockActiveEmployee(tx: Tx, id: number) {
  const row = first(
    await tx
      .select({ status: employees.status })
      .from(employees)
      .where(eq(employees.id, id))
      .for('update'),
    'Personel bulunamadı.',
  );
  ensure(row.status === 'active', 409, 'Bu işlem için personel aktif olmalıdır.');
}
export async function createLeave(db: Database, user: Actor, input: z.infer<typeof leaveInput>) {
  ensure(
    managesHr(user.role) || user.employeeId === input.employeeId,
    403,
    'Yalnızca kendi adınıza izin isteyebilirsiniz.',
  );
  return db.transaction(async (tx) => {
    await lockActiveEmployee(tx, input.employeeId);
    const overlap = await tx
      .select({ id: leaves.id })
      .from(leaves)
      .where(
        and(
          eq(leaves.employeeId, input.employeeId),
          inArray(leaves.status, ['pending', 'approved']),
          lte(leaves.startDate, input.endDate),
          gte(leaves.endDate, input.startDate),
        ),
      )
      .limit(1);
    ensure(!overlap.length, 409, 'Bu tarihlerde bekleyen veya onaylanmış bir izin var.');
    return first(
      await tx
        .insert(leaves)
        .values({ ...input, requestedBy: user.id })
        .returning({ id: leaves.id }),
    );
  });
}
export async function closeLeave(db: Database, user: Actor, id: number, decision: Decision | 'cancel') {
  return db.transaction(async (tx) => {
    const row = first(
      await tx
        .select()
        .from(leaves)
        .where(and(eq(leaves.id, id), personalScope(user, leaves.employeeId)))
        .for('update'),
    );
    ensure(row.status === 'pending', 409, 'İzin talebi daha önce sonuçlandırılmış.');
    const cancel = decision === 'cancel';
    ensure(
      cancel ? canCancelLeave(user, row) : canReviewLeave(user, row),
      403,
      'Bu talep üzerinde işlem yetkiniz yok.',
    );
    return first(
      await tx
        .update(leaves)
        .set({
          status: cancel ? 'cancelled' : decision.decision === 'approve' ? 'approved' : 'rejected',
          decidedBy: user.id,
          decidedAt: new Date().toISOString(),
          decisionNote: cancel ? null : decision.note,
        })
        .where(eq(leaves.id, id))
        .returning({ id: leaves.id }),
    );
  });
}
export const taskTemplate = [
  'Özlük evraklarının teslimi',
  'İş ekipmanlarının teslimi',
  'Sistem erişimlerinin açılması',
  'Oryantasyon görüşmesi',
];
export async function createOnboarding(
  db: Database,
  user: Actor,
  input: z.infer<typeof onboardingInput>,
) {
  requireHr(user);
  return db.transaction(async (tx) => {
    await lockActiveEmployee(tx, input.employeeId);
    const result = first(await tx.insert(onboardings).values(input).returning({ id: onboardings.id }));
    await tx.insert(tasks).values(taskTemplate.map((label) => ({ label, onboardingId: result.id })));
    return result;
  });
}
export async function listOnboardings(
  db: Database,
  user: Actor,
  filter: z.infer<typeof onboardingFilter>,
): Promise<Page<Onboarding>> {
  const unfinished = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.onboardingId, onboardings.id), eq(tasks.done, false)));
  const where = and(
    personalScope(user, onboardings.employeeId),
    searchFor(filter.q, employees.fullName, departments.name),
    filter.status === 'open'
      ? exists(unfinished)
      : filter.status === 'done'
        ? notExists(unfinished)
        : undefined,
  );
  const base = () =>
    db
      .select({
        ...getTableColumns(onboardings),
        employeeName: employees.fullName,
        departmentName: departments.name,
      })
      .from(onboardings)
      .innerJoin(employees, eq(employees.id, onboardings.employeeId))
      .innerJoin(departments, eq(departments.id, employees.departmentId))
      .where(where);
  const [rows, total] = await Promise.all([
    base()
      .orderBy(asc(onboardings.dueDate), asc(onboardings.id))
      .limit(filter.size)
      .offset(offset(filter)),
    db.$count(base().as('visible_onboarding')),
  ]);
  const subtasks = rows.length
    ? await db
        .select()
        .from(tasks)
        .where(
          inArray(
            tasks.onboardingId,
            rows.map((row) => row.id),
          ),
        )
        .orderBy(asc(tasks.id))
    : [];
  return {
    items: rows.map((row) => ({
      ...row,
      tasks: subtasks.filter((task) => task.onboardingId === row.id),
    })),
    total,
    page: filter.page,
    size: filter.size,
  };
}
export async function setTask(db: Database, user: Actor, id: number, taskId: number, done: boolean) {
  requireHr(user);
  return first(
    await db
      .update(tasks)
      .set({ done })
      .where(and(eq(tasks.onboardingId, id), eq(tasks.id, taskId)))
      .returning({ id: tasks.id }),
  );
}
