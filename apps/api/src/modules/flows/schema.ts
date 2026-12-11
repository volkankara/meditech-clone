import { sql } from 'drizzle-orm';
import {
  pgTable,
  integer,
  varchar,
  uuid,
  boolean,
  jsonb,
  serial,
  primaryKey,
  foreignKey,
  check,
  uniqueIndex,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { organizationKey } from '../organization/schema';
import { users } from '../../shared/auth/schema';
import type { FlowGraph } from '@portal/contracts';
const org = organizationKey,
  user = (name: string) =>
    integer(name)
      .notNull()
      .references(() => users.id);
const at = (name: string) => timestamp(name, { withTimezone: true }).defaultNow().notNull();
export const flowDesigners = pgTable(
  'flow_designers',
  { organizationId: org(), userId: user('user_id'), grantedBy: user('granted_by') },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] })],
);
export const flowGroups = pgTable(
  'flow_groups',
  { organizationId: org(), id: serial().primaryKey(), name: varchar({ length: 120 }).notNull() },
  (t) => [
    uniqueIndex('flow_groups_name').on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex('flow_groups_org_id').on(t.organizationId, t.id),
  ],
);
export const flowGroupMembers = pgTable(
  'flow_group_members',
  { organizationId: org(), groupId: integer('group_id').notNull(), userId: user('user_id') },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.groupId, t.userId] }),
    index('flow_member_lookup').on(t.organizationId, t.userId),
  ],
);
export const flowErpUnits = pgTable(
  'flow_erp_units',
  {
    organizationId: org(),
    id: uuid().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    name: varchar({ length: 200 }).notNull(),
    active: boolean().notNull(),
    departmentId: integer('department_id'),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.id] }),
    index('flow_erp_mapping').on(t.organizationId, t.departmentId),
  ],
);
export const flowTemplates = pgTable(
  'flow_templates',
  {
    organizationId: org(),
    id: serial().primaryKey(),
    name: varchar({ length: 120 }).notNull(),
    revision: integer().notNull(),
    version: integer().notNull(),
    archived: boolean().notNull().default(false),
    graph: jsonb().$type<FlowGraph>().notNull(),
    updatedBy: user('updated_by'),
    updatedAt: at('updated_at'),
  },
  (t) => [
    uniqueIndex('flow_templates_name')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`not ${t.archived}`),
    uniqueIndex('flow_templates_org_id').on(t.organizationId, t.id),
  ],
);
export const flowPublications = pgTable(
  'flow_publications',
  {
    organizationId: org(),
    templateId: integer('template_id').notNull(),
    version: integer().notNull(),
    name: varchar({ length: 120 }).notNull(),
    publishedBy: user('published_by'),
    publishedAt: at('published_at'),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.templateId, t.version] })],
);
export const flowSteps = pgTable(
  'flow_steps',
  {
    organizationId: org(),
    templateId: integer('template_id').notNull(),
    version: integer().notNull(),
    position: integer().notNull(),
    targetKey: varchar('target_key', { length: 170 }).notNull(),
    mode: varchar({ length: 8 }).notNull().default('ACK'),
    label: varchar({ length: 200 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.templateId, t.version, t.position] })],
);
export const flowStepEdges = pgTable('flow_step_edges', {
  organizationId: org(),
  templateId: integer('template_id').notNull(),
  version: integer().notNull(),
  fromPosition: integer('from_position').notNull(),
  toPosition: integer('to_position').notNull(),
}, (t) => [
  primaryKey({ columns: [t.organizationId, t.templateId, t.version, t.toPosition, t.fromPosition] }),
  foreignKey({ name: 'flow_edge_from', columns: [t.organizationId, t.templateId, t.version, t.fromPosition],
    foreignColumns: [flowSteps.organizationId, flowSteps.templateId, flowSteps.version, flowSteps.position] }).onDelete('cascade'),
  foreignKey({ name: 'flow_edge_to', columns: [t.organizationId, t.templateId, t.version, t.toPosition],
    foreignColumns: [flowSteps.organizationId, flowSteps.templateId, flowSteps.version, flowSteps.position] }).onDelete('cascade'),
  check('flow_edge_forward', sql`${t.fromPosition}<${t.toPosition}`),
]);
export const flowEvents = pgTable(
  'flow_events',
  {
    organizationId: org(),
    id: serial().primaryKey(),
    actorId: user('actor_id'),
    action: varchar({ length: 40 }).notNull(),
    object: varchar({ length: 180 }).notNull(),
    at: at('at'),
  },
  (t) => [index('flow_events_lookup').on(t.organizationId, t.id)],
);
