import { z } from 'zod';
import { id, paging } from './common';
import { department } from './hr';
import { category, docRow } from './documents';

export const lookups = z.object({ departments: z.array(department), categories: z.array(category) });
export const approvalKind = z.enum(['leave', 'document']);
export const approvalFilter = paging.extend({ kind: approvalKind.optional() });
export const approval = z.object({
  id,
  kind: approvalKind,
  title: z.string(),
  person: z.string(),
  createdAt: z.string(),
});
export type Approval = z.infer<typeof approval>;
export const overview = z.object({
  activeEmployees: z.number(),
  pendingLeaves: z.number(),
  openOnboardings: z.number(),
  publishedDocuments: z.number(),
  approvalsTotal: z.number(),
  approvals: z.array(approval),
  departments: z.array(department),
  recentDocuments: z.array(docRow),
});
