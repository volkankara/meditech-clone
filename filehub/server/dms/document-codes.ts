import { z } from "zod";
import { AppError } from "../lib/errors.js";

const token = z.string().trim().regex(/^[A-Z0-9_]{1,24}$/);
const mappings = z.record(z.string().trim().min(1).max(80), token).refine((values) => Object.keys(values).length > 0 && Object.keys(values).length <= 100 && Object.keys(values).every((key) => !["constructor", "prototype", "__proto__"].includes(key)), "1–100 güvenli eşleştirme tanımlayın.");
export const codeSegmentSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("LITERAL"), value: token }).strict(),
  z.object({ kind: z.literal("TYPE"), values: mappings }).strict(),
  z.object({ kind: z.literal("DEPARTMENT"), values: mappings }).strict(),
  z.object({ kind: z.literal("YEAR") }).strict(),
  z.object({ kind: z.literal("SEQUENCE"), width: z.number().int().min(1).max(12) }).strict(),
]);
export const codeConfigurationSchema = z.object({
  segments: z.array(codeSegmentSchema).min(1).max(8),
  separator: z.enum(["-", "/", "."]).default("-"),
  manualPolicy: z.enum(["ALLOW", "ADMIN_ONLY", "DISALLOW"]).default("ALLOW"),
  requireManualReason: z.boolean().default(false),
  startAt: z.number().int().min(1).max(999_999_999_999).default(1),
}).strict().superRefine((configuration, ctx) => {
  if (configuration.segments.filter((segment) => segment.kind === "SEQUENCE").length !== 1) ctx.addIssue({ code: "custom", path: ["segments"], message: "Tam bir sıra segmenti gerekir." });
  const kinds = configuration.segments.filter((segment) => segment.kind !== "LITERAL").map((segment) => segment.kind);
  if (new Set(kinds).size !== kinds.length) ctx.addIssue({ code: "custom", path: ["segments"], message: "Tür, departman, yıl ve sıra segmentleri tekrarlanamaz." });
  const maxLength = configuration.segments.reduce((sum, segment) => sum + (segment.kind === "LITERAL" ? segment.value.length : segment.kind === "TYPE" || segment.kind === "DEPARTMENT" ? Math.max(...Object.values(segment.values).map((value) => value.length)) : segment.kind === "YEAR" ? 4 : 12), configuration.segments.length - 1);
  if (maxLength > 80) ctx.addIssue({ code: "custom", path: ["segments"], message: "Kod en büyük sıra değeriyle 80 karakteri aşamaz." });
});
export type CodeConfiguration = z.infer<typeof codeConfigurationSchema>;
export type CodeSegment = z.infer<typeof codeSegmentSchema>;
export type CodeContext = { type: string; department: string; year: number };
export const maximumCodeSequence = 999_999_999_999n;

/** The rendered template is the counter namespace, independent of configuration revisions. */
export function codeTemplate(configuration: CodeConfiguration, context: CodeContext): string {
  return configuration.segments.map((segment) => {
    if (segment.kind === "LITERAL") return segment.value;
    if (segment.kind === "YEAR") return String(context.year);
    if (segment.kind === "SEQUENCE") return "#";
    const value = segment.values[segment.kind === "TYPE" ? context.type : context.department];
    if (!value) throw new AppError(400, "DOCUMENT_CODE_CONTEXT_REQUIRED", "Belge türü veya kod departmanı için şemada eşleştirme gerekli.", { fields: { codeDepartment: ["Kod şemasındaki departman ve tür eşleştirmelerini kontrol edin."] } });
    return value;
  }).join(configuration.separator);
}
export function renderDocumentCode(configuration: CodeConfiguration, context: CodeContext, sequence: bigint): string {
  if (sequence < 1n || sequence > maximumCodeSequence) throw new AppError(409, "DOCUMENT_CODE_SEQUENCE_EXHAUSTED", "Belge kod sırası sınırına ulaştı.");
  const segment = configuration.segments.find((segment) => segment.kind === "SEQUENCE")!;
  return codeTemplate(configuration, context).replace("#", String(sequence).padStart(segment.kind === "SEQUENCE" ? segment.width : 1, "0"));
}
export function assertManualCodeAllowed(configuration: CodeConfiguration, systemAdmin: boolean, reason: string) {
  if (configuration.manualPolicy === "DISALLOW" || (configuration.manualPolicy === "ADMIN_ONLY" && !systemAdmin)) throw new AppError(403, "DOCUMENT_NUMBER_OVERRIDE_FORBIDDEN", "Bu kod şemasında manuel numara değiştirme yetkiniz yok.");
  if (configuration.requireManualReason && !reason.trim()) throw new AppError(400, "DOCUMENT_NUMBER_REASON_REQUIRED", "Manuel numara için gerekçe girin.", { fields: { numberReason: ["Manuel numara gerekçesi gerekli."] } });
}
