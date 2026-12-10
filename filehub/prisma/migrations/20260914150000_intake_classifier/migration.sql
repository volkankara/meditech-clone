-- Belge kabul tahminini üreten yöntem: "ai" (model) veya "rules" (anahtar kelime kuralları). Mevcut kayıtlar kural tabanlıdır.
ALTER TABLE "IntakeRecord" ADD COLUMN "classifier" VARCHAR(16) NOT NULL DEFAULT 'rules';
