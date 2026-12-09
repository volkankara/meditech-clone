import { organizationKey } from '../organization/schema';
import { sql } from 'drizzle-orm';
import {
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  serial,
  uniqueIndex,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { employment } from '@portal/contracts';

export const employmentEnum = pgEnum('employment', employment.enum);
export const departments = pgTable(
  'departments',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    name: varchar({ length: 100 }).notNull(),
    parentId: integer('parent_id').references((): AnyPgColumn => departments.id),
  },
  (t) => [uniqueIndex('department_name_uq').on(t.organizationId, sql`lower(${t.name})`)],
);
export const employees = pgTable(
  'employees',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    code: varchar({ length: 30 }).notNull(),
    fullName: varchar('full_name', { length: 120 }).notNull(),
    email: varchar({ length: 254 }).notNull(),
    title: varchar({ length: 120 }).notNull(),
    departmentId: integer('department_id')
      .notNull()
      .references(() => departments.id),
    startDate: date('start_date').notNull(),
    status: employmentEnum().notNull().default('active'),
  },
  (t) => [uniqueIndex('employee_code_org_uq').on(t.organizationId, t.code), uniqueIndex('employee_email_org_uq').on(t.organizationId, t.email), index('employee_department_idx').on(t.departmentId, t.status)],
);
