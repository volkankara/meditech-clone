import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { loadConfig } from "../../server/config.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { beginArchiveUpload, markArchiveUploadStarted } from "../../server/services/archive-operations.js";

const config = loadConfig({ ...process.env, NODE_ENV: "test" });
const nextcloud = new NextcloudClient(config);
const bytes = Buffer.from("archive crash completed external PUT");
const signal = AbortSignal.timeout(30_000);
const operation = await beginArchiveUpload(config, nextcloud, { jobId: process.env.ARCHIVE_CRASH_JOB_ID!, token: process.env.ARCHIVE_CRASH_TOKEN! }, BigInt(bytes.length), createHash("sha256").update(bytes).digest("hex"), signal);
await markArchiveUploadStarted(operation);
await nextcloud.uploadServiceFile(operation.resultRef, Readable.from([bytes]), bytes.length, signal, false);
process.send?.({ operationId: operation.id, resultRef: operation.resultRef });
// Parent deliberately SIGKILLs after confirmed external completion but before its SQL receipt.
setInterval(() => undefined, 60_000);
await new Promise<void>(() => undefined);
