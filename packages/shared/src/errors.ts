export const API_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  TENANT_SUSPENDED: "TENANT_SUSPENDED",
  TENANT_MISMATCH: "TENANT_MISMATCH",
  OUT_OF_SCOPE: "OUT_OF_SCOPE",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  ELIGIBILITY_FAILED: "ELIGIBILITY_FAILED",
  RATE_LIMITED: "RATE_LIMITED",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;

export const ERROR_CODES = API_ERROR_CODES;

export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];
export type ErrorCode = ApiErrorCode;

export interface ApiErrorEnvelope {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: unknown;
    request_id?: string;
  };
}
