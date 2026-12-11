-- Before step permissions existed, every recorded decision was a read receipt
-- and its run always belonged to exactly one document version.
UPDATE "ReadingFlowStep" AS step
SET decision = 'ACK', "decidedSequence" = version.sequence
FROM "ReadingFlowRun" AS run
JOIN "DocumentVersion" AS version ON version.id = run."versionId"
WHERE step."runId" = run.id AND NOT run."grantsAccess"
  AND step.mode = 'ACK' AND step."acknowledgedAt" IS NOT NULL AND step.decision IS NULL;
