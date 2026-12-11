import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { AppError } from "../lib/errors.js";
import { assertAllowedFilename } from "../lib/path.js";

const documentMimeTypes: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  csv: "text/csv",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

export const documentAccept = ".pdf,.docx,.txt,.csv,.png,.jpg,.jpeg,.webp";
export const previewableMimeTypes = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);

export type ValidatedDocumentFile = {
  bytes: Buffer;
  filename: string;
  extension: string;
  mime: string;
  size: number;
  sha256: string;
};

function startsWith(bytes: Buffer, signature: number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

/** Preserve the extension and whole Unicode characters within the provider's byte budget. */
export function sanitizeDocumentFilename(filename: string, maxBytes = 200): string {
  const cleaned = Array.from(filename.normalize("NFC"))
    .map((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127 || character === "/" || character === "\\" ? "_" : character;
    })
    .join("")
    .trim();
  const extension = /\.[a-z0-9]{1,10}$/i.exec(cleaned)?.[0] ?? "";
  const stem = extension ? cleaned.slice(0, -extension.length) : cleaned;
  let size = Buffer.byteLength(extension), result = "";
  for (const character of stem) {
    const bytes = Buffer.byteLength(character);
    if (size + bytes > maxBytes) break;
    result += character; size += bytes;
  }
  return result + extension || "belge";
}

function assertDocxStructure(bytes: Buffer): void {
  let total = 0;
  let count = 0;
  let hasDocument = false;
  try {
    unzipSync(new Uint8Array(bytes), {
      filter: (entry) => {
        count += 1;
        total += entry.originalSize;
        if (count > 2000 || total > 60 * 1024 * 1024 || entry.originalSize > 10 * 1024 * 1024 || /vbaProject/i.test(entry.name)) {
          throw new Error("Archive limit");
        }
        if (entry.name === "word/document.xml") hasDocument = true;
        return false;
      },
    });
    if (!hasDocument) throw new Error("Not DOCX");
  } catch {
    throw new AppError(400, "DOCUMENT_DOCX_INVALID", "Word dosyası geçersiz veya güvenli işleme sınırını aşıyor.");
  }
}

/**
 * Uzantı, MIME ve dosya imzasını birlikte değerlendirir. Sunucu dosyayı çalıştırmaz; DOCX için ZIP
 * yapısı ve makro içeriği kontrol edilir. Boyut sınırı sistem yapılandırmasından gelir.
 */
export function validateDocumentFile(rawFilename: string, bytes: Buffer, maxBytes: number): ValidatedDocumentFile {
  if (!bytes.length) throw new AppError(400, "DOCUMENT_FILE_EMPTY", "Bir dosya seçin.");
  if (bytes.length > maxBytes) {
    throw new AppError(413, "DOCUMENT_TOO_LARGE", `Bir belge dosyası en fazla ${Math.round(maxBytes / (1024 * 1024))} MB olabilir.`);
  }
  const filename = sanitizeDocumentFilename(rawFilename);
  assertAllowedFilename(filename);
  const extension = filename.includes(".") ? filename.split(".").pop()!.toLocaleLowerCase("en-US") : "";
  const mime = documentMimeTypes[extension];
  if (!extension || !mime) throw new AppError(400, "DOCUMENT_TYPE_UNSUPPORTED", "PDF, DOCX, TXT, CSV, PNG, JPG veya WEBP seçin.");

  const mismatch =
    (extension === "pdf" && !startsWith(bytes, [37, 80, 68, 70, 45])) ||
    (extension === "docx" && !startsWith(bytes, [80, 75, 3, 4])) ||
    (extension === "png" && !startsWith(bytes, [137, 80, 78, 71, 13, 10, 26, 10])) ||
    ((extension === "jpg" || extension === "jpeg") && !startsWith(bytes, [255, 216, 255])) ||
    (extension === "webp" && (!startsWith(bytes, [82, 73, 70, 70]) || bytes.subarray(8, 12).toString("latin1") !== "WEBP")) ||
    ((extension === "txt" || extension === "csv") && bytes.includes(0));
  if (mismatch) throw new AppError(400, "DOCUMENT_CONTENT_MISMATCH", "Dosyanın içeriği uzantısıyla uyuşmuyor.");
  if (extension === "docx") assertDocxStructure(bytes);

  return {
    bytes,
    filename,
    extension,
    mime,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}
