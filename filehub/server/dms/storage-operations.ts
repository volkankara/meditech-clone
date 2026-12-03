export const activeStorageOperationStatuses = ["PENDING", "WRITTEN", "RECOVERING", "REVIEW_REQUIRED"];
export const storageWriteDeadlineMs = 60_000;
export const storageOperationLeaseMs = 5 * 60_000;

/** A MOVE whose outcome cannot be proved must never overwrite either folder. */
export function moveRecoveryDecision(sourceExists: boolean, targetExists: boolean, documentSpace: string | null, sourceSpace: string, targetSpace: string): "ROLLBACK_MOVE" | "ROLLED_BACK" | "REVIEW_REQUIRED" {
  if (documentSpace !== sourceSpace || sourceSpace === targetSpace) return "REVIEW_REQUIRED";
  if (sourceExists && !targetExists) return "ROLLED_BACK";
  if (!sourceExists && targetExists) return "ROLLBACK_MOVE";
  return "REVIEW_REQUIRED";
}
