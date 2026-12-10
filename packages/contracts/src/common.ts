import { z } from 'zod';

export const id = z.number().int().positive();
export const role = z.enum(['admin', 'hr', 'editor', 'member']);
export type Role = z.infer<typeof role>;
export const roleNames: Record<Role, string> = {
  admin: 'Sistem yöneticisi',
  hr: 'İK sorumlusu',
  editor: 'Doküman sorumlusu',
  member: 'Çalışan',
};
export const managesHr = (value: Role) => value === 'admin' || value === 'hr';
export const managesDocs = (value: Role) => value === 'admin' || value === 'editor';

export const actor = z.object({
  organizationId: id,
  organizations: z.array(z.object({ id, name: z.string() })),
  id,
  name: z.string(),
  role,
  employeeId: id.nullable(),
  departmentId: id.nullable(),
});
export type Actor = z.infer<typeof actor>;
export const session = z.object({ user: actor.nullable(), demo: z.boolean() });
export const login = z.object({ email: z.email().max(254), password: z.string().min(1).max(256) });
export const paging = z.object({
  q: z.string().trim().max(120).default(''),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(10),
});
export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), total: z.number().int().nonnegative(), page: id, size: id });
export type Page<T> = { items: T[]; total: number; page: number; size: number };
export const named = z.object({ id, name: z.string() });
export const changed = z.object({ id });
export const dateOnly = z.iso.date({ error: 'Geçerli bir tarih girin.' });
export const requiredText = (max: number) =>
  z.string().trim().min(1, 'Bu alan zorunludur.').max(max, 'Metin çok uzun.');
export const decision = z
  .object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(1000) })
  .refine((v) => v.decision !== 'reject' || v.note.length > 0, {
    path: ['note'],
    message: 'İade veya ret gerekçesini yazın.',
  });
export type Decision = z.infer<typeof decision>;
