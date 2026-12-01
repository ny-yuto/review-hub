import { z } from "zod";

/**
 * worker と web で共有するスキーマと型。
 * 入力検証と型定義を兼ねるため、ここに zod スキーマを置き、型は z.infer で導出する。
 */

/** GET /api/me の応答 */
export const meResponseSchema = z.object({
  email: z.string(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** API のエラー応答 */
export const errorResponseSchema = z.object({
  error: z.string(),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
