import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../../server/lib/errors.js";
import { assertDepartmentSetupAllowance } from "../../server/services/intake.js";

const gib = 1024n ** 3n;

function expectSetupError(run: () => void, code: string): AppError {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof AppError, "AppError bekleniyordu.");
  assert.equal(caught.statusCode, 422);
  assert.equal(caught.code, code);
  assert.match(caught.message, /Hiçbir alan oluşturulmadı/);
  return caught;
}

test("departman kurulumu ön kontrolü: limit kurulumun yalnız bir kısmına yetiyorsa tek 422 döner", () => {
  // Gözlenen durum: 10 departman × 5 GiB, 50 GiB kullanıcı kotası, limit 10 → 10 departman + kabul alanı = 11 alan.
  const limit = expectSetupError(() => assertDepartmentSetupAllowance({ spaceCount: 0, maxSpaces: 10, remainingQuota: 50n * gib }, 11, 5n * gib), "SPACE_LIMIT_REACHED");
  assert.match(limit.message, /11 yeni alan gerekiyor; 0 alanınız var ve limit 10 olduğundan en fazla 10 yeni alan/);
  assert.match(limit.message, /Kullanıcı başına alan limiti/);
  assert.deepEqual(limit.details, { spacesNeeded: 11, spacesAvailable: 10, spaceCount: 0, maxSpaces: 10 });

  // Yarıda kalmış kurulumun tekrarı: departmanlar mevcut, yalnız kabul alanı eksik ama limit dolu.
  const repeat = expectSetupError(() => assertDepartmentSetupAllowance({ spaceCount: 10, maxSpaces: 10, remainingQuota: 0n }, 1, 5n * gib), "SPACE_LIMIT_REACHED");
  assert.match(repeat.message, /1 yeni alan gerekiyor; 10 alanınız var ve limit 10 olduğundan en fazla 0 yeni alan/);
});

test("departman kurulumu ön kontrolü: toplam kota kalan kullanıcı kotasını aşarsa gereken ve kalan miktar söylenir", () => {
  const quota = expectSetupError(() => assertDepartmentSetupAllowance({ spaceCount: 2, maxSpaces: 25, remainingQuota: 12n * gib }, 4, 5n * gib), "QUOTA_EXCEEDED");
  assert.match(quota.message, /4 alan × 5 GB = 20 GB kota gerekiyor; kullanıcı kotanızın kalan kısmı 12 GB/);
  assert.match(quota.message, /kullanıcı kotanızı/);
  assert.deepEqual(quota.details, { spacesNeeded: 4, quotaBytes: (5n * gib).toString(), quotaNeededBytes: (20n * gib).toString(), remainingQuotaBytes: (12n * gib).toString() });

  // Kalan kota GB'ın tam katı değilse ondalıklı GB, 1 GB altındaki MB katları MB, negatif kalan 0 GB olarak yazılır.
  const fractional = expectSetupError(() => assertDepartmentSetupAllowance({ spaceCount: 0, maxSpaces: 10, remainingQuota: 1536n * 1024n ** 2n }, 1, 2n * gib), "QUOTA_EXCEEDED");
  assert.match(fractional.message, /kalan kısmı 1,5 GB/);
  const megabytes = expectSetupError(() => assertDepartmentSetupAllowance({ spaceCount: 0, maxSpaces: 10, remainingQuota: 512n * 1024n ** 2n }, 1, gib), "QUOTA_EXCEEDED");
  assert.match(megabytes.message, /kalan kısmı 512 MB/);
  const negative = expectSetupError(() => assertDepartmentSetupAllowance({ spaceCount: 0, maxSpaces: 10, remainingQuota: -gib }, 1, gib), "QUOTA_EXCEEDED");
  assert.match(negative.message, /kalan kısmı 0 GB/);
});

test("departman kurulumu ön kontrolü: sığan kurulum ve alan gerektirmeyen tekrar geçer", () => {
  assert.doesNotThrow(() => assertDepartmentSetupAllowance({ spaceCount: 6, maxSpaces: 10, remainingQuota: 20n * gib }, 4, 5n * gib));
  assert.doesNotThrow(() => assertDepartmentSetupAllowance({ spaceCount: 0, maxSpaces: 4, remainingQuota: 20n * gib }, 4, 5n * gib), "Limite ve kotaya tam sığan kurulum geçmeli.");
  assert.doesNotThrow(() => assertDepartmentSetupAllowance({ spaceCount: 10, maxSpaces: 10, remainingQuota: 0n }, 0, 5n * gib), "Tüm alanlar mevcutsa dolu limit tekrarı engellememeli.");
});
