import { z } from 'zod';
import { id, named, paging, requiredText } from './common';

export const access = z.enum(['company', 'department', 'private']);
export const accessNames: Record<z.infer<typeof access>, string> = {
  company: 'Kurum geneli',
  department: 'Departman',
  private: 'Kısıtlı erişim',
};
export const docStatus = z.enum(['draft', 'review', 'published', 'rejected']);
export const maxFileBytes = 5 * 1024 * 1024;
export const fileInput = z.object({
  name: requiredText(180).regex(/^[^\/\\\u0000-\u001f\u007f]+$/u, 'Dosya adı geçersiz.'),
  base64: z
    .string()
    .min(4)
    .max(4 * Math.ceil(maxFileBytes / 3))
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Dosya içeriği geçersiz.'),
});
export const revisionInput = z.object({
  title: requiredText(180),
  description: z.string().trim().max(2000),
  categoryId: id,
  note: z.string().trim().max(500),
  file: fileInput,
});
export const permissionsInput = z
  .object({ access, departmentId: id.nullable() })
  .refine((v) => (v.access === 'department' ? v.departmentId !== null : v.departmentId === null), {
    path: ['departmentId'],
    message: 'Departman erişimi için bir departman seçin.',
  });
export const documentInput = z.object({ revision: revisionInput, permissions: permissionsInput });
export const nextRevision = z.object({ expectedVersion: id, revision: revisionInput });
export const expectedRevision = z.object({ expectedVersion: id });
export const categoryInput = z.object({ name: requiredText(80) });
export const category = named;
export const docFilter = paging.extend({
  categoryId: z.coerce.number().int().positive().optional(),
  status: docStatus.optional(),
});
export const docRow = z.object({
  id,
  title: z.string(),
  categoryId: id,
  categoryName: z.string(),
  version: id,
  state: docStatus,
  access,
  ownerName: z.string(),
  updatedAt: z.string(),
  publishedVersion: id.nullable(),
});
export type DocRow = z.infer<typeof docRow>;
export const revision = z.object({
  version: id,
  title: z.string(),
  description: z.string(),
  categoryId: id,
  categoryName: z.string(),
  note: z.string(),
  fileName: z.string(),
  bytes: id,
  state: docStatus,
  authorName: z.string(),
  createdAt: z.string(),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
});
export const docDetail = docRow.extend({
  departmentId: id.nullable(),
  departmentName: z.string().nullable(),
  description: z.string(),
  canEdit: z.boolean(),
  canReview: z.boolean(),
  canSubmit: z.boolean(),
  versions: z.array(revision),
});
export type DocDetail = z.infer<typeof docDetail>;
