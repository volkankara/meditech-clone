import {
  and,
  asc,
  countDistinct,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import {
  managesHr,
  type Actor,
  type Attendance,
  type Page,
  attendanceFilter,
  attendanceInput,
  assignmentInput,
  assignmentRow,
  blacklistInput,
  blacklistRow,
  closedFilter,
  distributionRow,
  sgkFilter,
  sgkInput,
  sgkRow,
} from '@portal/contracts';
import type { Database } from '../../shared/db';
import { users } from '../../shared/auth/schema';
import { ensure, first, offset, searchFor } from '../../shared/http';
import { readPage } from '../../shared/paging';
import { employees } from './people.schema';
import { lockActiveEmployee, requireHr } from './service';
import { allocations, assignments, attendances, blacklist, sgkRecords } from './registers.schema';

type MonthFilter = z.infer<typeof attendanceFilter>;
type StateFilter = z.infer<typeof closedFilter>;
function attendanceWhere(user: Actor, f: MonthFilter) {
  const start = f.month + '-01';
  return and(
    managesHr(user.role) ? undefined : eq(attendances.employeeId, user.employeeId ?? -1),
    gte(attendances.day, start),
    sql`${attendances.day} < ${start}::date + interval '1 month'`,
    f.status ? eq(attendances.status, f.status) : undefined,
    searchFor(f.q, employees.fullName, employees.code),
  );
}
export async function attendanceList(
  db: Database,
  user: Actor,
  f: MonthFilter,
): Promise<Page<Attendance>> {
  return db.transaction(
    async (tx) => {
      const where = attendanceWhere(user, f);
      const base = () =>
        tx
          .select({
            id: attendances.id,
            employeeId: attendances.employeeId,
            day: attendances.day,
            status: attendances.status,
            minutes: attendances.minutes,
            note: attendances.note,
            revision: attendances.revision,
            employeeName: employees.fullName,
            code: employees.code,
          })
          .from(attendances)
          .innerJoin(employees, eq(employees.id, attendances.employeeId))
          .where(where);
      const rows = await readPage(
        f,
        base()
          .orderBy(desc(attendances.day), asc(employees.fullName), desc(attendances.id))
          .limit(f.size)
          .offset(offset(f)),
        tx.$count(base().as('attendance_list')),
      );
      const splits = rows.items.length
        ? await tx
            .select()
            .from(allocations)
            .where(
              inArray(
                allocations.attendanceId,
                rows.items.map((r) => r.id),
              ),
            )
            .orderBy(asc(allocations.id))
        : [];
      return {
        ...rows,
        items: rows.items.map((r) => ({
          ...r,
          splits: splits
            .filter((s) => s.attendanceId === r.id)
            .map(({ centre, minutes }) => ({ centre, minutes })),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
export async function saveAttendance(
  db: Database,
  user: Actor,
  input: z.infer<typeof attendanceInput>,
  original?: { id: number; revision: number },
) {
  requireHr(user);
  return db.transaction(async (tx) => {
    const { splits, ...data } = input;
    let id: number;
    if (original) {
      const row = first(
        await tx.select().from(attendances).where(eq(attendances.id, original.id)).for('update'),
      );
      ensure(row.revision === original.revision, 409, 'Puantaj değişti. Güncel kaydı yeniden açın.');
      ensure(
        row.employeeId === data.employeeId && row.day === data.day,
        422,
        'Kayıtlı puantajın personeli ve tarihi sabittir.',
      );
      await tx
        .update(attendances)
        .set({ ...data, revision: row.revision + 1, updatedBy: user.id })
        .where(eq(attendances.id, row.id));
      await tx.delete(allocations).where(eq(allocations.attendanceId, row.id));
      id = row.id;
    } else {
      await lockActiveEmployee(tx, input.employeeId);
      id = first(
        await tx
          .insert(attendances)
          .values({ ...data, updatedBy: user.id })
          .returning({ id: attendances.id }),
      ).id;
    }
    if (splits.length)
      await tx.insert(allocations).values(splits.map((s) => ({ ...s, attendanceId: id })));
    return { id };
  });
}
export async function distributionList(
  db: Database,
  user: Actor,
  f: MonthFilter,
): Promise<Page<z.infer<typeof distributionRow>>> {
  const centre = sql<string>`coalesce(${allocations.centre}, 'Dağıtılmamış')`;
  const base = () =>
    db
      .select({
        centre: centre.as('centre'),
        minutes: sql<number>`sum(coalesce(${allocations.minutes},${attendances.minutes}))`
          .mapWith(Number)
          .as('minutes'),
        employeeCount: countDistinct(attendances.employeeId).as('employee_count'),
        dayCount: countDistinct(attendances.id).as('day_count'),
      })
      .from(attendances)
      .innerJoin(employees, eq(employees.id, attendances.employeeId))
      .leftJoin(allocations, eq(allocations.attendanceId, attendances.id))
      .where(and(attendanceWhere(user, f), eq(attendances.status, 'present')))
      .groupBy(centre);
  return readPage(
    f,
    base().orderBy(asc(centre)).limit(f.size).offset(offset(f)),
    db.$count(base().as('centres')),
  );
}
export async function assignmentList(
  db: Database,
  user: Actor,
  f: StateFilter,
): Promise<Page<z.infer<typeof assignmentRow>>> {
  const base = () =>
    db
      .select({
        ...getTableColumns(assignments),
        employeeName: employees.fullName,
        closed: sql<boolean>`${assignments.closedAt} is not null`.as('closed'),
      })
      .from(assignments)
      .innerJoin(employees, eq(assignments.employeeId, employees.id))
      .where(
        and(
          managesHr(user.role) ? undefined : eq(assignments.employeeId, user.employeeId ?? -1),
          searchFor(f.q, employees.fullName, employees.code, assignments.unit, assignments.duty),
          f.state === 'open'
            ? isNull(assignments.closedAt)
            : f.state === 'closed'
              ? isNotNull(assignments.closedAt)
              : undefined,
        ),
      );
  return readPage(
    f,
    base().orderBy(desc(assignments.startDate), desc(assignments.id)).limit(f.size).offset(offset(f)),
    db.$count(base().as('jobs')),
  );
}
export async function addAssignment(db: Database, user: Actor, input: z.infer<typeof assignmentInput>) {
  requireHr(user);
  return db.transaction(async (tx) => {
    await lockActiveEmployee(tx, input.employeeId);
    return first(
      await tx
        .insert(assignments)
        .values({ ...input, enteredBy: user.id })
        .returning({ id: assignments.id }),
    );
  });
}
export async function finishAssignment(db: Database, user: Actor, id: number) {
  requireHr(user);
  return first(
    await db
      .update(assignments)
      .set({ closedAt: new Date().toISOString(), closedBy: user.id })
      .where(and(eq(assignments.id, id), isNull(assignments.closedAt)))
      .returning({ id: assignments.id }),
    'Açık görevlendirme bulunamadı.',
  );
}
export async function blacklistList(
  db: Database,
  user: Actor,
  f: StateFilter,
): Promise<Page<z.infer<typeof blacklistRow>>> {
  requireHr(user);
  const lifted = alias(users, 'lifted_by_user');
  const base = () =>
    db
      .select({ ...getTableColumns(blacklist), enteredBy: users.name, liftedBy: lifted.name })
      .from(blacklist)
      .innerJoin(users, eq(users.id, blacklist.enteredBy))
      .leftJoin(lifted, eq(lifted.id, blacklist.liftedBy))
      .where(
        and(
          searchFor(f.q, blacklist.name, blacklist.reference),
          f.state === 'open'
            ? isNull(blacklist.liftedAt)
            : f.state === 'closed'
              ? isNotNull(blacklist.liftedAt)
              : undefined,
        ),
      );
  return readPage(
    f,
    base().orderBy(desc(blacklist.since), desc(blacklist.id)).limit(f.size).offset(offset(f)),
    db.$count(base().as('blacklist_list')),
  );
}
export async function addBlacklist(db: Database, user: Actor, input: z.infer<typeof blacklistInput>) {
  requireHr(user);
  return first(
    await db
      .insert(blacklist)
      .values({ ...input, enteredBy: user.id })
      .returning({ id: blacklist.id }),
  );
}
export async function liftBlacklist(db: Database, user: Actor, id: number, note: string) {
  requireHr(user);
  return first(
    await db
      .update(blacklist)
      .set({ liftedAt: new Date().toISOString(), liftedBy: user.id, liftNote: note })
      .where(and(eq(blacklist.id, id), isNull(blacklist.liftedAt)))
      .returning({ id: blacklist.id }),
    'Açık kara liste kaydı bulunamadı.',
  );
}
export async function sgkList(
  db: Database,
  user: Actor,
  f: z.infer<typeof sgkFilter>,
): Promise<Page<z.infer<typeof sgkRow>>> {
  requireHr(user);
  const base = () =>
    db
      .select({
        ...getTableColumns(sgkRecords),
        employeeName: employees.fullName,
        code: employees.code,
        enteredBy: users.name,
      })
      .from(sgkRecords)
      .innerJoin(employees, eq(employees.id, sgkRecords.employeeId))
      .innerJoin(users, eq(users.id, sgkRecords.enteredBy))
      .where(
        and(
          searchFor(f.q, employees.fullName, employees.code, sgkRecords.reference),
          f.status ? eq(sgkRecords.status, f.status) : undefined,
        ),
      );
  return readPage(
    f,
    base().orderBy(desc(sgkRecords.checkedOn), desc(sgkRecords.id)).limit(f.size).offset(offset(f)),
    db.$count(base().as('sgk_list')),
  );
}
export async function addSgk(db: Database, user: Actor, input: z.infer<typeof sgkInput>) {
  requireHr(user);
  return first(
    await db
      .insert(sgkRecords)
      .values({ ...input, enteredBy: user.id })
      .returning({ id: sgkRecords.id }),
  );
}
