import { sql } from 'drizzle-orm';
import { integer, pgTable, serial, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';

export const organizations = pgTable(
  'organizations',
  {
    id: serial().primaryKey(),
    identityId: uuid('identity_id').defaultRandom().notNull().unique(),
    name: varchar({ length: 160 }).notNull(),
  },
  (t) => [uniqueIndex('organization_name_uq').on(sql`lower(${t.name})`)],
);

export const organizationKey = () =>
  integer('organization_id')
    .notNull()
    .default(sql`coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer`)
    .references(() => organizations.id);

export const workplaces = pgTable(
  'workplaces',
  {
    id: serial().primaryKey(),
    organizationId: organizationKey(),
    name: varchar({ length: 120 }).notNull(),
  },
  (t) => [uniqueIndex('workplace_name_uq').on(t.organizationId, sql`lower(${t.name})`)],
);
