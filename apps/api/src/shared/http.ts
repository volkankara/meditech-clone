import { like, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { z } from 'zod';
import type { ErrorRequestHandler, Request, Response } from 'express';
import type { Actor } from '@portal/contracts';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function ensure(condition: unknown, status: number, message: string): asserts condition {
  if (!condition) throw new HttpError(status, message);
}
export function first<T>(items: T[], message = 'Kayıt bulunamadı.'): T {
  const item = items[0];
  ensure(item !== undefined, 404, message);
  return item;
}
export const paramId = (req: Request, name = 'id') =>
  z.coerce.number().int().positive().parse(req.params[name]);
export function activeUser(res: Response): Actor {
  const value: Actor | undefined = res.locals.actor;
  ensure(value, 401, 'Devam etmek için oturum açın.');
  return value;
}
export function searchFor(term: string, ...columns: SQLWrapper[]): SQL | undefined {
  if (!term) return undefined;
  const pattern = '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
  const fold = (value: SQLWrapper | string) =>
    sql`lower(translate(${value}, 'İIıÇçĞğÖöŞşÜü', 'iiiccggoossuu'))`;
  return or(...columns.map((column) => like(fold(column), fold(pattern))));
}
export const offset = (filter: { page: number; size: number }) => (filter.page - 1) * filter.size;
export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  let status = 500;
  let message = 'İşlem tamamlanamadı. Lütfen tekrar deneyin.';
  if (error instanceof z.ZodError) {
    status = 400;
    message = error.issues[0]?.message ?? 'Gönderilen değerler geçersiz.';
  } else if (error instanceof HttpError) {
    status = error.status;
    message = error.message;
  } else {
    const details = z
      .object({
        code: z.string().optional(),
        status: z.number().optional(),
        cause: z.object({ code: z.string().optional() }).optional(),
      })
      .safeParse(error);
    const code = details.success ? (details.data.cause?.code ?? details.data.code) : undefined;
    if (code === '23505' || code === '23P01') {
      status = 409;
      message = 'Aynı bilgilerle kayıtlı bir işlem var.';
    }
    if (code === '23503' || code === '23514') {
      status = 422;
      message = 'İlişkili kayıt veya alan değeri geçersiz.';
    }
    if (details.success && details.data.status === 413) {
      status = 413;
      message = 'Dosya boyutu sınırı aşıldı.';
    }
    if (details.success && details.data.status === 400) {
      status = 400;
      message = 'İstek içeriği okunamadı.';
    }
  }
  if (status === 500)
    console.error(
      JSON.stringify({
        event: 'http.error',
        requestId: res.locals.requestId,
        errorType: error instanceof Error ? error.name : 'unknown',
      }),
    );
  res.status(status).json({ message, requestId: res.locals.requestId });
};
