const forbiddenExecutableExtensions = new Set([
  "asp", "aspx", "bat", "cgi", "cmd", "com", "dll", "exe", "jsp", "jspx", "msi", "php", "phtml", "sh",
]);

export class UnsafePathError extends Error {
  constructor(message = "Dosya veya klasör adı güvenli değil.") {
    super(message);
    this.name = "UnsafePathError";
  }
}

export function safePathSegments(path: string): string[] {
  if (path.length > 2048 || path.includes("\0") || path.includes("\\")) {
    throw new UnsafePathError();
  }

  if (!path) return [];

  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return [];

  for (const segment of segments) {
    const hasControlCharacter = Array.from(segment).some((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127;
    });
    if (segment === "." || segment === ".." || segment.length > 255 || hasControlCharacter) {
      throw new UnsafePathError();
    }
  }

  return segments;
}

export function normalizeRelativePath(path: string): string {
  return safePathSegments(path).join("/");
}

export function encodeDavPath(path: string): string {
  return safePathSegments(path).map(encodeURIComponent).join("/");
}

export function assertAllowedFilename(filename: string): void {
  const segments = safePathSegments(filename);
  if (segments.length !== 1) throw new UnsafePathError("Dosya adı klasör yolu içeremez.");
  const extension = filename.includes(".") ? filename.split(".").pop()?.toLocaleLowerCase("en-US") : "";
  if (extension && forbiddenExecutableExtensions.has(extension)) {
    throw new UnsafePathError("Bu dosya türünün yüklenmesine güvenlik nedeniyle izin verilmiyor.");
  }
}
