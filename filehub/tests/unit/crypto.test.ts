import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, randomToken, sha256, verifyPassword } from "../../server/lib/crypto.js";

test("parolalar Argon2id ile hashlenir ve plaintext tutulmaz", async () => {
  const password = "Yeterince-Uzun-Guvenli-Parola-42";
  const passwordHash = await hashPassword(password);
  assert.match(passwordHash, /^\$argon2id\$/);
  assert.equal(passwordHash.includes(password), false);
  assert.equal(await verifyPassword(passwordHash, password), true);
  assert.equal(await verifyPassword(passwordHash, `${password}!`), false);
});

test("opaque tokenlar yüksek entropili ve veritabanı özeti sabit boyutludur", () => {
  const left = randomToken();
  const right = randomToken();
  assert.notEqual(left, right);
  assert.equal(sha256(left).length, 64);
});

