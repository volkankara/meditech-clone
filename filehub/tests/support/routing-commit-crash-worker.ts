import { Prisma } from "@prisma/client";
import { z } from "zod";
import { loadConfig } from "../../server/config.js";
import { DocumentStorage } from "../../server/dms/storage.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { DocumentWorker } from "../../server/services/document-worker.js";

// Fault injection belongs only to this local fixture, never a runtime environment switch.
const eventId = z.uuid().parse(process.argv[2]);
const config = loadConfig();
if (process.env.FILEHUB_ROUTING_TEST_LOCAL !== "true" || config.NODE_ENV !== "test"
  || !["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname)
  || !["localhost", "127.0.0.1"].includes(new URL(config.NEXTCLOUD_URL).hostname)) throw new Error("Local routing fixture only");

const update = prisma.dmsOutbox.updateMany.bind(prisma.dmsOutbox);
Object.defineProperty(prisma.dmsOutbox, "updateMany", { configurable: true, value: (args: Prisma.DmsOutboxUpdateManyArgs) => {
  if (args.where?.id === eventId && args.data.status === "READY") {
    process.send?.({ beforeAcknowledgement: eventId });
    return new Promise<never>(() => undefined);
  }
  return update(args);
} });
try {
  await new DocumentWorker(config, new DocumentStorage(new NextcloudClient(config))).runRoutingOutboxOnce(eventId);
  throw new Error("Fixture did not reach acknowledgement barrier");
} finally { await prisma.$disconnect(); }
