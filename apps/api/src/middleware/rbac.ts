import { ERROR_CODES, hasPermission, type Permission } from "@campusbridge/shared";
import type { MiddlewareHandler } from "hono";
import { jsonError } from "../lib/http.js";
import type { AppEnv, CoordinatorScopeRow } from "../types.js";

export function requirePermission(permission: Permission): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const actor = c.get("actor");
    if (!actor) {
      return jsonError(c, 401, ERROR_CODES.UNAUTHORIZED, "Authentication required.");
    }
    if (!hasPermission(actor, permission)) {
      return jsonError(c, 403, ERROR_CODES.FORBIDDEN, `Missing required permission: ${permission}`);
    }
    await next();
    return;
  };
}

export function isStudentInCoordinatorScopes(
  student: { departmentId: string; branchId: string; batchId: string; classSection: string | null },
  scopes: CoordinatorScopeRow[]
): boolean {
  if (scopes.length === 0) return false;
  return scopes.some((s) => {
    switch (s.scopeType) {
      case "department":
        return s.departmentId === student.departmentId;
      case "branch":
        return s.branchId === student.branchId;
      case "batch":
        return s.batchId === student.batchId;
      case "class":
        return (
          s.branchId === student.branchId &&
          s.batchId === student.batchId &&
          s.classSection === student.classSection
        );
      default:
        return false;
    }
  });
}
