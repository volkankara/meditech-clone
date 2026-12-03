export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const unauthorized = () => new AppError(401, "UNAUTHORIZED", "Oturum açmanız gerekiyor.");
export const forbidden = (message = "Bu işlem için yetkiniz yok.") => new AppError(403, "FORBIDDEN", message);
export const notFound = (message = "Kayıt bulunamadı.") => new AppError(404, "NOT_FOUND", message);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, details);
