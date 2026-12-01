import { errorResponseSchema, type MeResponse, meResponseSchema } from "../../shared/src";

export async function fetchMe(): Promise<MeResponse> {
  const res = await fetch("/api/me");
  const body: unknown = await res.json();
  if (!res.ok) {
    const parsed = errorResponseSchema.safeParse(body);
    throw new Error(parsed.success ? parsed.data.error : `HTTP ${res.status}`);
  }
  return meResponseSchema.parse(body);
}
