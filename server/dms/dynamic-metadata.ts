import { z } from "zod";
import { AppError } from "../lib/errors.js";

export const metadataKinds = ["TEXT", "LONG_TEXT", "NUMBER", "DATE", "BOOLEAN", "SELECT", "MULTI_SELECT"] as const;
export type DynamicValue = string | number | boolean | string[];
export type DynamicValues = Record<string, DynamicValue>;
const fieldKey = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/).refine((key) => !["constructor", "prototype", "__proto__"].includes(key));
export const fieldDefinitionSchema = z.object({
  key: fieldKey,
  label: z.string().trim().min(1).max(120),
  kind: z.enum(metadataKinds),
  required: z.boolean().default(false),
  sensitive: z.boolean().default(true),
  options: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  maxLength: z.number().int().min(1).max(4000).default(250),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
}).strict().superRefine((field, ctx) => {
  if (field.min !== undefined && field.max !== undefined && field.min > field.max) ctx.addIssue({ code: "custom", path: ["max"], message: "Üst sınır alt sınırdan küçük olamaz." });
  const choice = field.kind === "SELECT" || field.kind === "MULTI_SELECT";
  if (choice !== Boolean(field.options.length) || new Set(field.options).size !== field.options.length) ctx.addIssue({ code: "custom", path: ["options"], message: "Seçim alanlarında benzersiz seçenekler gerekli; diğer alanlarda seçenek kullanılamaz." });
});
export const fieldDefinitionsSchema = z.array(fieldDefinitionSchema).max(30).refine((fields) => new Set(fields.map((field) => field.key)).size === fields.length, "Alan anahtarları benzersiz olmalıdır.");
export type FieldDefinition = z.infer<typeof fieldDefinitionSchema>;

/** Reject unknown keys and invalid types without echoing potentially sensitive input into errors. */
export function validateDynamicMetadata(raw: unknown, fields: FieldDefinition[]): DynamicValues {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new AppError(400, "DOCUMENT_DYNAMIC_METADATA_INVALID", "Dinamik belge bilgileri geçersiz.");
  const record = raw as Record<string, unknown>;
  const errors: Record<string, string[]> = {};
  const values: DynamicValues = {};
  const known = new Set(fields.map((field) => field.key));
  for (const key of Object.keys(record)) if (!known.has(key)) errors[`dynamicMetadata.${key}`] = ["Bu alan belge türünde tanımlı değil."];
  for (const field of fields) {
    const input = record[field.key];
    const empty = input === undefined || input === null || input === "" || (Array.isArray(input) && !input.length);
    if (empty) {
      if (field.required) errors[`dynamicMetadata.${field.key}`] = ["Bu bilgi gerekli."];
      continue;
    }
    let value: DynamicValue | undefined;
    if (field.kind === "TEXT" || field.kind === "LONG_TEXT") {
      if (typeof input === "string" && input.trim() && input.length <= field.maxLength) value = input.trim();
    } else if (field.kind === "NUMBER") {
      if (typeof input === "number" && Number.isFinite(input) && (field.min === undefined || input >= field.min) && (field.max === undefined || input <= field.max)) value = input;
    } else if (field.kind === "DATE") {
      if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input) && !Number.isNaN(Date.parse(input)) && new Date(input).toISOString().slice(0, 10) === input) value = input;
    } else if (field.kind === "BOOLEAN") {
      if (typeof input === "boolean") value = input;
    } else if (field.kind === "SELECT") {
      if (typeof input === "string" && field.options.includes(input)) value = input;
    } else if (Array.isArray(input) && input.length <= field.options.length && input.every((item) => typeof item === "string" && field.options.includes(item)) && new Set(input).size === input.length) value = input as string[];
    if (value === undefined) errors[`dynamicMetadata.${field.key}`] = ["Alan türü, seçenekleri veya sınırlarıyla uyumlu bilgi girin."];
    else values[field.key] = value;
  }
  if (Object.keys(errors).length) throw new AppError(400, "DOCUMENT_DYNAMIC_METADATA_INVALID", "Dinamik belge bilgilerini kontrol edin.", { fields: errors });
  return values;
}

export function dynamicMetadataAuditDiff(previous: unknown, next: DynamicValues, fields: FieldDefinition[], previousFields: FieldDefinition[] = fields) {
  const old = previous && typeof previous === "object" && !Array.isArray(previous) ? previous as DynamicValues : {};
  const definitions = new Map(fields.map((field) => [field.key, field]));
  const previousDefinitions = new Map(previousFields.map((field) => [field.key, field]));
  return Object.fromEntries([...new Set([...Object.keys(old), ...Object.keys(next)])].filter((key) => JSON.stringify(old[key]) !== JSON.stringify(next[key])).map((key) => [key,
    // Making a field public must not expose values collected under a private schema.
    definitions.get(key)?.sensitive !== false || (Object.hasOwn(old, key) && previousDefinitions.get(key)?.sensitive !== false)
      ? { previous: "[REDACTED]", next: "[REDACTED]" }
      : { previous: old[key] ?? null, next: next[key] ?? null },
  ]));
}
