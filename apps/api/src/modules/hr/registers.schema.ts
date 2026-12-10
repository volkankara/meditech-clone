import { organizationKey } from '../organization/schema';
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { attendanceStatus, sgkStatus } from '@portal/contracts';
import { users } from '../../shared/auth/schema';
import { employees } from './people.schema';

export const presenceEnum = pgEnum('attendance_state', attendanceStatus.enum);
export const sgkEnum = pgEnum('sgk_record_state', sgkStatus.enum);
export const attendances = pgTable(
  'attendances',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    day: date().notNull(),
    status: presenceEnum().notNull(),
    minutes: integer().notNull(),
    note: text().notNull(),
    revision: integer().notNull().default(1),
    updatedBy: integer('updated_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    unique('attendance_person_day_uq').on(t.employeeId, t.day),
    index('attendance_day_idx').on(t.day),
    check(
      'attendance_minutes_check',
      sql`${t.minutes} between 0 and 1440 and (${t.status} = 'present') = (${t.minutes} > 0)`,
    ),
  ],
);
export const allocations = pgTable(
  'attendance_allocations',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    attendanceId: integer('attendance_id')
      .notNull()
      .references(() => attendances.id, { onDelete: 'cascade' }),
    centre: varchar({ length: 100 }).notNull(),
    minutes: integer().notNull(),
  },
  (t) => [
    unique('allocation_centre_uq').on(t.attendanceId, t.centre),
    check('allocation_minutes_check', sql`${t.minutes} between 1 and 1440`),
  ],
);
export const assignments = pgTable(
  'employee_assignments',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    unit: varchar({ length: 120 }).notNull(),
    duty: varchar({ length: 200 }).notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    enteredBy: integer('entered_by')
      .notNull()
      .references(() => users.id),
    closedAt: timestamp('closed_at', { withTimezone: true, mode: 'string' }),
    closedBy: integer('closed_by').references(() => users.id),
  },
  (t) => [
    index('assignment_employee_idx').on(t.employeeId),
    check('assignment_date_order', sql`${t.endDate} >= ${t.startDate}`),
  ],
);
export const blacklist = pgTable(
  'hr_blacklist',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    name: varchar({ length: 120 }).notNull(),
    reference: varchar({ length: 80 }).notNull(),
    reason: text().notNull(),
    since: date().notNull(),
    enteredBy: integer('entered_by')
      .notNull()
      .references(() => users.id),
    liftedAt: timestamp('lifted_at', { withTimezone: true, mode: 'string' }),
    liftNote: text('lift_note'),
    liftedBy: integer('lifted_by').references(() => users.id),
  },
  (t) => [
    uniqueIndex('blacklist_active_reference_uq')
      .on(t.organizationId, sql`lower(${t.reference})`)
      .where(sql`${t.liftedAt} is null`),
  ],
);
export const sgkRecords = pgTable(
  'sgk_checks',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    status: sgkEnum().notNull(),
    checkedOn: date('checked_on').notNull(),
    reference: varchar({ length: 120 }).notNull(),
    enteredBy: integer('entered_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    unique('sgk_check_reference_uq').on(t.employeeId, t.reference),
    index('sgk_check_date_idx').on(t.checkedOn),
  ],
);
