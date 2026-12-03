import { z } from "zod";
import { loadConfig } from "../config.js";
import { DocumentStorage } from "../dms/storage.js";
import { prisma } from "../lib/prisma.js";
import { NextcloudClient } from "../nextcloud/client.js";
import { recoverStorageOperations } from "../services/storage-recovery.js";
import { resolveStorageReceipt, retryStorageReview } from "../services/storage-resolution.js";

const args = process.argv.slice(2);
const command = z.enum(["inspect", "recover", "retry", "resolve"]).parse(args[0]);
const operationId = z.string().uuid().parse(args[1]);
const option = (name: string) => args.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
const config = loadConfig();
const nextcloud = new NextcloudClient(config), storage = new DocumentStorage(nextcloud);
try {
  if (command === "inspect") {
    const operation = await prisma.storageOperation.findUniqueOrThrow({ where: { id: operationId }, select: { id: true, documentId: true, kind: true, status: true, sourceSpaceId: true, targetSpaceId: true, bytes: true, attempts: true, lastErrorCode: true, createdAt: true, leaseExpiresAt: true, nextAttemptAt: true, completedAt: true } });
    process.stdout.write(`${JSON.stringify({ ...operation, bytes: operation.bytes.toString() }, null, 2)}\n`);
  } else {
    if (command === "retry" || command === "resolve") {
      const username = z.string().min(1).parse(option("actor")), reason = z.string().trim().min(3).max(1000).parse(option("reason"));
      const actor = await prisma.user.findUniqueOrThrow({ where: { username }, select: { id: true } });
      if (command === "retry") await retryStorageReview(operationId, actor.id, reason);
      else await resolveStorageReceipt(storage, nextcloud, operationId, actor.id, reason, { reconcileQuota: args.includes("--reconcile-quota") });
    }
    if (command !== "resolve") process.stdout.write(`${JSON.stringify(await recoverStorageOperations(storage, { operationId }))}\n`);
    else process.stdout.write(`${JSON.stringify({ operationId, status: "COMMITTED", resolved: true })}\n`);
  }
} finally { await prisma.$disconnect(); }
