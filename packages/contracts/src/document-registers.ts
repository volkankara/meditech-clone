import { z } from 'zod';
import { id, named, paging, requiredText } from './common';
import { access, permissionsInput } from './documents';

export const onlineInput = z.object({
  title: requiredText(180),
  url: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .refine((v) => {
      try {
        const u = new URL(v);
        return !u.username && !u.password;
      } catch {
        return false;
      }
    }, 'Bağlantı kullanıcı bilgisi içeremez.'),
  categoryId: id,
  permissions: permissionsInput,
});
export const onlineRow = z.object({
  id,
  title: z.string(),
  url: z.string(),
  categoryId: id,
  categoryName: z.string(),
  access,
  departmentId: id.nullable(),
  ownerName: z.string(),
  canEdit: z.boolean(),
});
export const onlineFilter = paging.extend({ categoryId: z.coerce.number().int().positive().optional() });
export const versionTarget = z.object({ documentId: id, version: id });
export const signatureInput = versionTarget.extend({
  cms: z
    .string()
    .min(4)
    .max(350000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export const signatureRow = versionTarget.extend({
  id,
  title: z.string(),
  archived: z.boolean(),
  signer: z.string(),
  fingerprint: z.string(),
  verifiedAt: z.string(),
  recordedBy: z.string(),
});
export const deliveryInput = versionTarget.extend({ recipientId: id, note: z.string().trim().max(500) });
export const deliveryRow = versionTarget.extend({
  id,
  title: z.string(),
  archived: z.boolean(),
  recipient: z.string(),
  sender: z.string(),
  sentAt: z.string(),
  acknowledgedAt: z.string().nullable(),
  note: z.string(),
  canAcknowledge: z.boolean(),
});
export const deliveryFilter = paging.extend({ state: z.enum(['pending', 'received']).optional() });
export const recipientList = z.array(named);
