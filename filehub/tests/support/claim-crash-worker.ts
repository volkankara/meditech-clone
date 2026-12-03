// A real separate process is killed after claiming a persisted job in the crash recovery test.
import { claimDocumentJob } from "../../server/services/document-worker.js";

const keepAlive = setInterval(() => undefined, 1000);
try {
  process.send?.({ job: await claimDocumentJob(3) });
} catch {
  clearInterval(keepAlive);
  process.exit(1);
}
