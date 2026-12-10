import { z } from "zod";
import { AppError } from "../lib/errors.js";

export const relationKinds = ["CONTAINS", "REFERENCES", "SUPERSEDES", "RELATED"] as const;
export type RelationKind = (typeof relationKinds)[number];
export const relationKindSchema = z.enum(relationKinds);
export const relationLabels: Record<RelationKind, { outgoing: string; incoming: string }> = {
  CONTAINS: { outgoing: "İçerir", incoming: "Üst belgesi" },
  REFERENCES: { outgoing: "Atıfta bulunur", incoming: "Atıf yapan belge" },
  SUPERSEDES: { outgoing: "Yerine geçer", incoming: "Yerini alan belge" },
  RELATED: { outgoing: "İlgili belge", incoming: "İlgili belge" },
};
export function relationEndpoints(source: string, target: string, kind: RelationKind) {
  const sourceDocumentId = source.toLowerCase();
  const targetDocumentId = target.toLowerCase();
  if (sourceDocumentId === targetDocumentId) throw new AppError(400, "DOCUMENT_RELATION_SELF", "Belge kendisiyle ilişkilendirilemez.");
  return kind === "RELATED" && sourceDocumentId > targetDocumentId
    ? { sourceDocumentId: targetDocumentId, targetDocumentId: sourceDocumentId }
    : { sourceDocumentId, targetDocumentId };
}
