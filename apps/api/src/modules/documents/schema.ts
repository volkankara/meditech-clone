import { organizationKey } from '../organization/schema';
import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { access, docStatus } from '@portal/contracts';
import { departments } from '../hr/people.schema';
import { users } from '../../shared/auth/schema';

export const binary = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
export const accessEnum = pgEnum('document_access', access.enum);
export const stateEnum = pgEnum('revision_state', docStatus.enum);
export const categories = pgTable(
  'document_categories',
  {
    organizationId: organizationKey(), id: serial().primaryKey(), name: varchar({ length: 80 }).notNull() },
  (t) => [uniqueIndex('category_name_uq').on(t.organizationId, sql`lower(${t.name})`)],
);
export const documents = pgTable(
  'documents',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    ownerId: integer('owner_id')
      .notNull()
      .references(() => users.id),
    access: accessEnum().notNull(),
    departmentId: integer('department_id').references(() => departments.id),
    currentVersion: integer('current_version').notNull().default(1),
    publishedVersion: integer('published_version'),
    archivedAt: timestamp('archived_at', { withTimezone: true, mode: 'string' }),
  },
  (t) => [
    check(
      'document_department_scope',
      sql`(${t.access} = 'department') = (${t.departmentId} is not null)`,
    ),
    check(
      'document_version_order',
      sql`${t.currentVersion} >= 1 and (${t.publishedVersion} is null or ${t.publishedVersion} between 1 and ${t.currentVersion})`,
    ),
    index('document_scope_idx').on(t.access, t.departmentId),
  ],
);
export const revisions = pgTable(
  'document_versions',
  {
    organizationId: organizationKey(),
    documentId: integer('document_id')
      .notNull()
      .references(() => documents.id),
    version: integer().notNull(),
    state: stateEnum().notNull().default('draft'),
    title: varchar({ length: 180 }).notNull(),
    description: text().notNull(),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id),
    note: text().notNull(),
    fileName: varchar('file_name', { length: 180 }).notNull(),
    bytes: integer().notNull(),
    content: binary().notNull(),
    authorId: integer('author_id')
      .notNull()
      .references(() => users.id),
    submittedBy: integer('submitted_by').references(() => users.id),
    submittedAt: timestamp('submitted_at', { withTimezone: true, mode: 'string' }),
    decidedBy: integer('decided_by').references(() => users.id),
    decisionNote: text('decision_note'),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.documentId, t.version] }),
    check(
      'revision_file_size',
      sql`${t.bytes} = octet_length(${t.content}) and ${t.bytes} between 1 and 5242880`,
    ),
    index('revision_queue_idx').on(t.state, t.submittedAt),
    index('revision_category_idx').on(t.categoryId),
  ],
);
