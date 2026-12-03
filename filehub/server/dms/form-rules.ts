import { z } from "zod";
import { AppError } from "../lib/errors.js";

export const commonFieldLabels = {
  externalNumber: "Dış evrak / fatura / sertifika numarası", externalIssuer: "Gönderen kurum / numarayı veren",
  company: "Firma / ilgili taraf", project: "Proje", documentDate: "Belge tarihi",
  expiry: "Son geçerlilik tarihi", tags: "Etiketler", notes: "Açıklama",
} as const;
export type CommonField = keyof typeof commonFieldLabels;
const rule = z.object({ visible: z.boolean().default(true), required: z.boolean().default(false) }).strict()
  .refine((value) => value.visible || !value.required, "Gizli alan zorunlu olamaz.");
export const formRulesSchema = z.partialRecord(z.enum(Object.keys(commonFieldLabels) as [CommonField, ...CommonField[]]), rule);
export type FormRules = z.infer<typeof formRulesSchema>;
export function commonFieldRule(rules: FormRules | undefined, field: CommonField) {
  return rules?.[field] ?? { visible: true, required: false };
}
/** Visibility never deletes historical values. Required visible fields are also enforced by the API. */
export function validateCommonFields(metadata: Record<string, unknown>, rules: FormRules) {
  const fields: Record<string, string[]> = {};
  for (const field of Object.keys(commonFieldLabels) as CommonField[]) {
    const current = commonFieldRule(rules, field);
    if (current.visible && current.required && (typeof metadata[field] !== "string" || !String(metadata[field]).trim())) fields[field] = ["Bu bilgi gerekli."];
  }
  if (Object.keys(fields).length) throw new AppError(400, "DOCUMENT_COMMON_FIELDS_REQUIRED", "Belge türünün zorunlu alanlarını doldurun.", { fields });
}
