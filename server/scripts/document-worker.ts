import { setTimeout as delay } from "node:timers/promises";
import { loadConfig } from "../config.js";
import { DocumentStorage } from "../dms/storage.js";
import { prisma } from "../lib/prisma.js";
import { NextcloudClient } from "../nextcloud/client.js";
import { DocumentWorker } from "../services/document-worker.js";

const config = loadConfig();
if (!config.DMS_SERVER_PROCESSING_ENABLED) throw new Error("DMS_SERVER_PROCESSING_ENABLED gerekli.");
const worker = new DocumentWorker(config, new DocumentStorage(new NextcloudClient(config)));
let stopping = false;
process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });
console.log("Document worker ready");
try {
  do {
    try { if (!await worker.runOnce()) await delay(1000); }
    catch { console.error("Document worker database operation failed"); await delay(1000); }
  } while (!stopping);
} finally { await prisma.$disconnect(); }
