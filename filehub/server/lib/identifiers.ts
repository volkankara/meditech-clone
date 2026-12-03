export function normalizeIdentifier(value: string): string {
  return value
    .trim()
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .normalize("NFC")
    .replaceAll("\u0307", "");
}
