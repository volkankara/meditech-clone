import {
  char,
  index,
  integer,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { role } from '@portal/contracts';
import { employees } from '../../modules/hr/people.schema';

export const roleEnum = pgEnum('portal_role', role.enum);
export const users = pgTable('users', {
  id: serial().primaryKey(),
  identityId: uuid('identity_id').defaultRandom().notNull().unique(),
  email: varchar({ length: 254 }).notNull().unique(),
  name: varchar({ length: 120 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  role: roleEnum().notNull(),
  employeeId: integer('employee_id')
    .unique()
    .references(() => employees.id),
});
export const sessions = pgTable(
  'sessions',
  {
    tokenHash: char('token_hash', { length: 64 }).primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('session_expiry_idx').on(t.expiresAt)],
);
