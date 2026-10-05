import { extractServerText } from "./server-extraction.js";

process.once("message", async (input: { bytes: Buffer; mime: string; languagePath: string }) => {
  try {
    const result = await extractServerText(input.bytes, input.mime, input.languagePath);
    process.send?.({ result }, () => process.exit(0));
  } catch {
    // Parser diagnostics can contain document content; return a fixed message.
    process.send?.({ error: "Belge sunucuda işlenemedi." }, () => process.exit(1));
  }
});
