import { z } from "zod";
import { loadConfig } from "../config.js";
import { prisma } from "../lib/prisma.js";
import { NextcloudClient } from "../nextcloud/client.js";
import { latestStorageObservation, observeStorageDrift } from "../services/storage-reconciliation.js";

try {
  const command = z.enum(["run", "latest"]).parse(process.argv[2]);
  if (process.argv.length !== 3) throw new Error("Only run or latest is supported; there is no repair/delete command.");
  const result = command === "run" ? await observeStorageDrift(new NextcloudClient(loadConfig())) : await latestStorageObservation();
  process.stdout.write(`${JSON.stringify(result, (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value, 2)}\n`);
} catch {
  process.stderr.write("Storage observation could not complete; no provider or domain data was repaired or deleted.\n");
  process.exitCode = 1;
} finally { await prisma.$disconnect(); }
