import { z } from "zod";
import { loadConfig } from "../config.js";
import { prisma } from "../lib/prisma.js";
import { NextcloudClient } from "../nextcloud/client.js";
import { recoverArchiveObjects, retryArchiveReview } from "../services/archive-operations.js";

const args = process.argv.slice(2);
const command = z.enum(["inspect", "retry"]).parse(args[0]);
const operationId = z.string().uuid().parse(args[1]);
const option = (name: string) => args.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
try {
  if (command === "retry") {
    const actor = await prisma.user.findUniqueOrThrow({ where: { username: z.string().min(1).parse(option("actor")) }, select: { id: true } });
    const reason = z.string().trim().min(20).max(1000).parse(option("reason"));
    const nextcloud = new NextcloudClient(loadConfig()), signal = AbortSignal.timeout(60_000);
    await retryArchiveReview(nextcloud, operationId, actor.id, reason, { providerWriteIdleConfirmed: args.includes("--provider-write-idle-confirmed"), signal });
    await recoverArchiveObjects(nextcloud, { operationId, signal });
  }
  const operation = await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: operationId }, select: { id: true, archiveJobId: true, kind: true, phase: true, sizeBytes: true, reservedBytes: true, providerWriteCompleted: true, attempts: true, errorCode: true, nextAttemptAt: true, completedAt: true } });
  process.stdout.write(`${JSON.stringify({ ...operation, sizeBytes: operation.sizeBytes.toString(), reservedBytes: operation.reservedBytes.toString() }, null, 2)}\n`);
} finally { await prisma.$disconnect(); }
