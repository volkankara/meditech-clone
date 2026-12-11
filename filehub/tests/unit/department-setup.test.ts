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

test("departman kurulumu ön kontrolü: kurumsal departman alanları adet limitine girmez", () => {
  // 10 departman + kabul alanı = 11 alan; limit 10 ve dolu olsa bile kota yetiyorsa kurulum engellenmez.
  assert.doesNotThrow(() => assertDepartmentSetupAllowance({ spaceCount: 0, maxSpaces: 10, remainingQuota: 55n * gib }, 11, 5n * gib));
  assert.doesNotThrow(() => assertDepartmentSetupAllowance({ spaceCount: 10, maxSpaces: 10, remainingQuota: 5n * gib }, 1, 5n * gib));
});

test("departman kurulumu ön kontrolü: sığan kurulum ve alan gerektirmeyen tekrar geçer", () => {
  assert.doesNotThrow(() => assertDepartmentSetupAllowance({ spaceCount: 6, maxSpaces: 10, remainingQuota: 20n * gib }, 4, 5n * gib), "Kotaya tam sığan kurulum geçmeli.");
  assert.doesNotThrow(() => assertDepartmentSetupAllowance({ spaceCount: 10, maxSpaces: 10, remainingQuota: 0n }, 0, 5n * gib), "Tüm alanlar mevcutsa kalan kota sıfır olsa da tekrar engellenmemeli.");
});
