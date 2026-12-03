import { z } from "zod";

export const companySource = z.enum(["COMPANY", "CUSTOMER", "SUPPLIER"]);
export const companySnapshotSchema = z.object({
  source: companySource, id: z.string().uuid(), tenantId: z.string().uuid(),
  name: z.string().trim().min(1).max(250), taxNumber: z.string().max(80), taxOffice: z.string().max(250),
  address: z.string().max(2000), phone: z.string().max(100), email: z.string().max(254),
  capturedAt: z.iso.datetime(),
}).strict();
export type CompanySnapshot = z.infer<typeof companySnapshotSchema>;
