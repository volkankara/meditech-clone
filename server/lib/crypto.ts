import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { hash, verify, type Options } from "@node-rs/argon2";

const passwordOptions: Options = {
  algorithm: 2,
  memoryCost: 19456,
  timeCost: 3,
  parallelism: 1,
  outputLen: 32,
};

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, passwordOptions);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password, passwordOptions);
  } catch {
    return false;
  }
}

export function constantTimeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

