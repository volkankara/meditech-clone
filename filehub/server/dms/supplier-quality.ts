export type Criterion = { label: string; weight: number };
export const supplierDecisions = { APPROVED: "Onaylı", CONDITIONAL: "Koşullu", REJECTED: "Uygun değil" };
export type SupplierDecision = keyof typeof supplierDecisions;
export function scoreSupplier(criteria: Criterion[], scores: number[], approveAt: number, conditionAt: number) {
  const hundredths = criteria.reduce((sum, rule, i) => sum + rule.weight * scores[i], 0);
  const decision: SupplierDecision =
    hundredths >= approveAt * 100 ? "APPROVED" : hundredths >= conditionAt * 100 ? "CONDITIONAL" : "REJECTED";
  return { hundredths, decision };
}
