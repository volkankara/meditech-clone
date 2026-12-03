import { z } from "zod";

export const securePasswordSchema = z.string()
  .min(12, "Parola en az 12 karakter olmalıdır.")
  .max(256, "Parola en fazla 256 karakter olabilir.")
  .regex(/[a-z]/, "Parola en az bir küçük harf içermelidir.")
  .regex(/[A-Z]/, "Parola en az bir büyük harf içermelidir.")
  .regex(/[0-9]/, "Parola en az bir rakam içermelidir.")
  .regex(/[^A-Za-z0-9]/, "Parola en az bir özel karakter içermelidir.");
