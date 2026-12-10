import { PrismaClient } from "@prisma/client";

declare global {
  var fileHubPrisma: PrismaClient | undefined;
}

export const prisma = globalThis.fileHubPrisma ?? new PrismaClient({
  log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
});

if (process.env.NODE_ENV !== "production") globalThis.fileHubPrisma = prisma;
