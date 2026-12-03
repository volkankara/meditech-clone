import assert from "node:assert/strict";
import test from "node:test";
import { foldText, suggestDocumentMetadata, titleFromFilename } from "../../server/dms/metadata-extraction.js";

test("metinden tür ve numara önerisi açıklanabilir kurallarla üretilir", () => {
  const suggestion = suggestDocumentMetadata({ filename: "pilot.txt", text: "Kalite sertifikası. Ray bağlantı elemanları.\nBelge no: TEST-500" });
  assert.equal(suggestion.fields.type, "Kalite sertifikası");
  assert.equal(suggestion.fields.number, "TEST-500");
  assert.equal(suggestion.fields.title, "pilot");
  assert.match(suggestion.reasons.number ?? "", /Belge no/);
  assert.equal(suggestDocumentMetadata({ text: "Merhaba dünya" }).fields.type, undefined);
  assert.equal(suggestDocumentMetadata({ text: "Merhaba dünya" }).typeConfidence, 0);
});

test("Türkçe harfler uzunluk korunarak katlanır", () => {
  assert.equal(foldText("İSTANBUL Şişli Çankaya Ğ ı"), "istanbul sisli cankaya g i");
  assert.equal(foldText("İ").length, 1);
});

test("fatura: tür, numara, tarih, satıcı ve proje etiketlerden alınır", () => {
  const text = [
    "FATURA",
    "Fatura No: FTR2026000123",
    "Fatura Tarihi: 12.03.2026",
    "Vergi Numarası: 1234567890 KDV %20 Ödenecek Tutar: 1.250,00 TL",
    "Satıcı: Örnek Ray Sistemleri San. ve Tic. A.Ş.",
    "Proje: Ankara-Sivas YHT Hattı",
  ].join("\n");
  const suggestion = suggestDocumentMetadata({ filename: "fatura_mart.pdf", text });
  assert.equal(suggestion.fields.type, "Fatura");
  assert.equal(suggestion.typeConfidence, 95);
  assert.equal(suggestion.fields.number, "FTR2026000123");
  assert.equal(suggestion.fields.documentDate, "2026-03-12");
  assert.equal(suggestion.fields.company, "Örnek Ray Sistemleri San. ve Tic. A.Ş.");
  assert.equal(suggestion.fields.project, "Ankara-Sivas YHT Hattı");
  assert.equal(suggestion.fields.expiry, undefined);
  assert.equal(suggestion.fields.confidentiality, undefined);
});

test("sertifika: başlık satırı, sertifika numarası, düzenleme ve geçerlilik tarihleri ile etiketler", () => {
  const text = [
    "KALİTE YÖNETİM SİSTEMİ SERTİFİKASI",
    "Sertifika No: ISO-9001-77",
    "Düzenleme Tarihi: 1 Şubat 2025",
    "Geçerlilik Tarihi: 31.01.2028",
    "Bu belge ISO 9001 şartlarına uygunluğu gösterir. Denetim raporu ektedir.",
  ].join("\n");
  const suggestion = suggestDocumentMetadata({ filename: "sertifika.pdf", text });
  assert.equal(suggestion.fields.type, "Kalite sertifikası");
  assert.equal(suggestion.fields.title, "KALİTE YÖNETİM SİSTEMİ SERTİFİKASI");
  assert.equal(suggestion.fields.number, "ISO-9001-77");
  assert.equal(suggestion.fields.documentDate, "2025-02-01");
  assert.equal(suggestion.fields.expiry, "2028-01-31");
  assert.ok(suggestion.fields.tags?.includes("ISO 9001"));
  assert.ok(suggestion.fields.tags?.includes("denetim"));
  assert.match(suggestion.fields.notes ?? "", /^Otomatik özet: Bu belge ISO 9001/);
});

test("göreli geçerlilik süresi belge tarihine eklenir; geçmiş geçerlilik tarihi atılır", () => {
  const relative = suggestDocumentMetadata({ text: "Tarih: 2026-01-15\nBu rapor 2 yıl süreyle geçerlidir." });
  assert.equal(relative.fields.documentDate, "2026-01-15");
  assert.equal(relative.fields.expiry, "2028-01-15");
  const past = suggestDocumentMetadata({ text: "Tarih: 10.10.2026\nGeçerlilik: 01.01.2020" });
  assert.equal(past.fields.documentDate, "2026-10-10");
  assert.equal(past.fields.expiry, undefined);
  assert.equal(suggestDocumentMetadata({ text: "Toplam 31.02.2026 tutar" }).fields.documentDate, undefined);
});

test("gizlilik ibaresi ve personel belgeleri gizli sınıflandırılır", () => {
  assert.equal(suggestDocumentMetadata({ text: "GİZLİ\nRapor içeriği." }).fields.confidentiality, "CONFIDENTIAL");
  const personnel = suggestDocumentMetadata({ text: "Personel özlük dosyası. Bordro ve SGK bildirgesi." });
  assert.equal(personnel.fields.type, "Personel belgesi");
  assert.equal(personnel.fields.confidentiality, "CONFIDENTIAL");
  assert.equal(suggestDocumentMetadata({ text: "Herkese açık duyuru." }).fields.confidentiality, undefined);
});

test("portal sahibinin kendi şirketi firma alanına önerilmez; karşı taraf bulunur", () => {
  const text = "Firma: Buray Demiryolu İnşaat A.Ş.\nYüklenici: Deneme Yapı Ltd. Şti.\nTaraflar arasında sözleşme.";
  const suggestion = suggestDocumentMetadata({ text });
  assert.equal(suggestion.fields.company, "Deneme Yapı Ltd. Şti.");
  const entity = suggestDocumentMetadata({ text: "Bu teklif Örnek Makina Sanayi Ltd. Şti. tarafından hazırlanmıştır." });
  assert.equal(entity.fields.company, "Bu teklif Örnek Makina Sanayi Ltd. Şti.");
  assert.equal(suggestDocumentMetadata({ text: "Buray Demiryolu İnşaat A.Ş. iç yazışması" }).fields.company, undefined);
});

test("dosya adı başlık ve etiketlere dönüşür; metin yoksa yalnız dosya adı kullanılır", () => {
  assert.equal(titleFromFilename("Buray_ERP_Envanter_Yonetimi_Kilavuzu_Bolum1.pdf"), "Buray ERP Envanter Yonetimi Kilavuzu Bolum1");
  assert.equal(titleFromFilename("...pdf"), "Belge");
  const suggestion = suggestDocumentMetadata({ filename: "Buray_ERP_Envanter_Yonetimi_Kilavuzu_Bolum1.pdf", text: "" });
  assert.equal(suggestion.fields.title, "Buray ERP Envanter Yonetimi Kilavuzu Bolum1");
  assert.equal(suggestion.fields.number, undefined);
  assert.equal(suggestion.fields.documentDate, undefined);
  assert.equal(suggestion.fields.tags, "ERP, Envanter, Yonetimi, Kilavuzu");
  assert.equal(suggestion.fields.notes, undefined);
  assert.match(suggestion.method, /kural tabanlı/);
});

test("yazışma: konu satırı başlık olur, sayı numara olur", () => {
  const text = "Sayın Yetkili,\nKonu: Hakediş ödemesi hakkında bilgi talebi\nSayı: E-2026/45\nİlgi: 12.05.2026 tarihli yazınız.\nSaygılarımla.";
  const suggestion = suggestDocumentMetadata({ filename: "yazi.docx", text });
  assert.equal(suggestion.fields.type, "Yazışma");
  assert.equal(suggestion.fields.title, "Hakediş ödemesi hakkında bilgi talebi");
  assert.equal(suggestion.fields.number, "E-2026/45");
  assert.ok(suggestion.fields.tags?.includes("hakediş"));
});

test("sözleşme: cümle satırları başlık sayılmaz, proje adı deseni ve tür öncelikli numara bulunur", () => {
  const text = [
    "Bu sözleşme taraflar arasında imzalanmıştır. Fesih ve cezai şart hükümleri aşağıdadır.",
    "Sözleşme No: SZL-2026-014",
    "Belge No: GEN-1",
    "Ankara Hızlı Tren Projesi kapsamında yürütülecek işler.",
    "İmza tarihi: 05/06/2026",
  ].join("\n");
  const suggestion = suggestDocumentMetadata({ filename: "sozlesme_taslak.docx", text });
  assert.equal(suggestion.fields.type, "Sözleşme");
  assert.equal(suggestion.fields.title, "sozlesme taslak");
  assert.equal(suggestion.fields.number, "SZL-2026-014");
  assert.equal(suggestion.fields.project, "Ankara Hızlı Tren Projesi");
  assert.equal(suggestion.fields.documentDate, "2026-06-05");
});
