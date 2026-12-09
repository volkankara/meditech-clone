import { organizationKey } from '../organization/schema';
import { sql } from 'drizzle-orm';
import {
  boolean,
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
  varchar,
} from 'drizzle-orm/pg-core';
import { leaveStatus, leaveType } from '@portal/contracts';
import { users } from '../../shared/auth/schema';
import { employees } from './people.schema';
export * from './people.schema';

export const leaveTypeEnum = pgEnum('leave_type', leaveType.enum);
export const leaveStatusEnum = pgEnum('leave_status', leaveStatus.enum);
export const leaves = pgTable(
  'leaves',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    employeeId: integer('employee_id')
      .notNull()
      .references(() => employees.id),
    type: leaveTypeEnum().notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    reason: text().notNull(),
    status: leaveStatusEnum().notNull().default('pending'),
    requestedBy: integer('requested_by')
      .notNull()
      .references(() => users.id),
    decidedBy: integer('decided_by').references(() => users.id),
    decisionNote: text('decision_note'),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [
    check('leave_date_order', sql`${t.endDate} >= ${t.startDate}`),
    index('leave_emp_status_range_idx').on(t.employeeId, t.status, t.startDate, t.endDate),
    index('leave_queue_idx').on(t.status, t.createdAt),
  ],
);
export const onboardings = pgTable('onboardings', {
    organizationId: organizationKey(),
  id: serial().primaryKey(),
  employeeId: integer('employee_id')
    .unique()
    .notNull()
    .references(() => employees.id),
  dueDate: date('due_date').notNull(),
});
export const tasks = pgTable(
  'onboarding_tasks',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    onboardingId: integer('onboarding_id')
      .notNull()
      .references(() => onboardings.id, { onDelete: 'cascade' }),
    label: varchar({ length: 120 }).notNull(),
    done: boolean().notNull().default(false),
  },
  (t) => [unique('task_label_uq').on(t.onboardingId, t.label)],
);
