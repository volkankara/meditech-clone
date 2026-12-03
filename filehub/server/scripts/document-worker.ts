import { setTimeout as delay } from "node:timers/promises";
import { loadConfig } from "../config.js";
import { DocumentStorage } from "../dms/storage.js";
import { prisma } from "../lib/prisma.js";
import { NextcloudClient } from "../nextcloud/client.js";
import { DocumentWorker } from "../services/document-worker.js";
import { deliverDocumentNotificationsOnce, enqueueExpiryRemindersOnce } from "../services/notifications.js";

import { enqueueQualityDeadlines } from "../services/quality-deadlines.js";

const config = loadConfig();
if (!config.DMS_SERVER_PROCESSING_ENABLED) throw new Error("DMS_SERVER_PROCESSING_ENABLED gerekli.");
const worker = new DocumentWorker(config, new DocumentStorage(new NextcloudClient(config)));
let stopping = false;
let nextReminderScan = 0;
process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });
console.log("Document worker ready");
worker.startRecovery();
try {
  do {
    try {
      if (Date.now() >= nextReminderScan) {
        const [scheduled, quality] = await Promise.all([enqueueExpiryRemindersOnce(), enqueueQualityDeadlines()]);
        nextReminderScan = scheduled < 50 && quality < 250 ? Date.now() + 60_000 : 0;
      }
      const processed = await worker.runOnce();
      const notified = await deliverDocumentNotificationsOnce(undefined, config.DMS_PROCESSING_MAX_ATTEMPTS);
      if (!processed && !notified) await delay(1000);
    }
    catch { console.error("Document worker database operation failed"); await delay(1000); }
  } while (!stopping);
} finally { await worker.stopRecovery(); await prisma.$disconnect(); }
