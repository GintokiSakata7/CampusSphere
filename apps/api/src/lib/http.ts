import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiErrorEnvelope, ErrorCode } from "@campusbridge/shared";
import type { AppEnv } from "../types.js";

export function jsonError(
  c: Context<AppEnv>,
  status: ContentfulStatusCode,
  code: ErrorCode,
  message: string,
  details?: unknown
) {
  const body: ApiErrorEnvelope = {
    error: {
      code,
      message,
      details,
      request_id: c.get("requestId"),
    },
  };
  return c.json(body, status);
}
