import { organizationKey } from '../organization/schema';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core';
import { departments } from '../hr/people.schema';
import { users } from '../../shared/auth/schema';
import { accessEnum, binary, categories, revisions } from './schema';

export const onlineArchive = pgTable(
  'online_archive',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    title: varchar({ length: 180 }).notNull(),
    url: text().notNull(),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id),
    ownerId: integer('owner_id')
      .notNull()
      .references(() => users.id),
    access: accessEnum().notNull(),
    departmentId: integer('department_id').references(() => departments.id),
  },
  (t) => [
    check(
      'online_department_scope',
      sql`(${t.access} = 'department') = (${t.departmentId} is not null)`,
    ),
    index('online_owner_idx').on(t.ownerId),
  ],
);
export const signatures = pgTable(
  'document_signatures',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    documentId: integer('document_id').notNull(),
    version: integer().notNull(),
    cms: binary().notNull(),
    signer: text().notNull(),
    fingerprint: varchar({ length: 95 }).notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
    recordedBy: integer('recorded_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    foreignKey({
      columns: [t.documentId, t.version],
      foreignColumns: [revisions.documentId, revisions.version],
    }),
    unique('doc_signature_cert_uq').on(t.documentId, t.version, t.fingerprint),
  ],
);
export const deliveries = pgTable(
  'document_deliveries',
  {
    organizationId: organizationKey(),
    id: serial().primaryKey(),
    documentId: integer('document_id').notNull(),
    version: integer().notNull(),
    recipientId: integer('recipient_id')
      .notNull()
      .references(() => users.id),
    senderId: integer('sender_id')
      .notNull()
      .references(() => users.id),
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true, mode: 'string' }),
    note: text().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.documentId, t.version],
      foreignColumns: [revisions.documentId, revisions.version],
    }),
    unique('doc_delivery_recipient_uq').on(t.documentId, t.version, t.recipientId),
  ],
);
