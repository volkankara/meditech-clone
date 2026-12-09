import { z } from 'zod';
import { dateOnly, id, named, requiredText, role } from './common';

export const sitePermission = z.enum(['member', 'safety', 'quality']);
export const site = named.extend({ permission: sitePermission });
export const organizationContext = z.object({
  organization: named,
  organizations: z.array(named),
  sites: z.array(site),
});
export const memberAccess = z.object({ userId: id, workplaceId: id, permission: sitePermission });
export const staffAccount = named.extend({ role });
export const reportInput = z.object({ operationId: z.uuid(), description: requiredText(3000) });
export const reviewInput = z.object({ assessment: requiredText(2000) });
export const actionInput = z.object({
  reportId: id,
  assigneeId: id,
  dueDate: dateOnly,
  plan: requiredText(2000),
});
export const reportRow = z.object({
  id,
  description: z.string(),
  createdAt: z.string(),
  reporter: z.string(),
  assessment: z.string().nullable(),
  actionId: id.nullable(),
});
export const activityRow = z.object({
  id,
  reportId: id,
  description: z.string(),
  plan: z.string(),
  assigneeId: id,
  assignee: z.string(),
  dueDate: z.string(),
  evidence: z.string().nullable(),
  verification: z.string().nullable(),
  documentId: id.nullable().optional(),
  documentVersion: id.nullable().optional(),
});

export const assignmentPeriod = z
  .object({ employeeId: id, startDate: dateOnly, endDate: dateOnly.nullable() })
  .refine((p) => !p.endDate || p.endDate >= p.startDate, 'Bitiş tarihi başlangıçtan önce olamaz.');
export const siteAssignment = z.object({
  id,
  name: z.string(),
  startDate: dateOnly,
  endDate: dateOnly.nullable(),
});
export const verificationInput = z.object({
  verification: requiredText(3000),
  document: z.object({ id, version: id }).nullable().optional(),
});

export const recordQuery = z.object({
  id: z.coerce.number().int().positive().optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
