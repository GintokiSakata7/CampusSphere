import { coordinatorScopes, platformUsers, sessions, tenantMemberships, tenants, users } from "@campusbridge/db";
import { ERROR_CODES, type ActorContext, type SystemRole } from "@campusbridge/shared";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { jsonError } from "../lib/http.js";
import type { AppEnv } from "../types.js";

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Resolves authenticated user + active tenant membership or platform super_admin role.
 * Never trusts client-supplied tenant IDs without matching active membership in PostgreSQL.
 */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authHeader = c.req.header("Authorization");
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;

  if (!bearer) {
    return jsonError(c, 401, ERROR_CODES.UNAUTHORIZED, "Authentication token required.");
  }

  const db = c.get("db");
  const tokenHash = await sha256Hex(bearer);
  const now = new Date();

  const [sessionRow] = await db
    .select({
      userId: users.id,
      email: users.email,
      userStatus: users.status,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .limit(1);

  if (!sessionRow || sessionRow.userStatus !== "active") {
    return jsonError(c, 401, ERROR_CODES.UNAUTHORIZED, "Invalid, expired, or suspended session.");
  }

  // Check if route is platform-level Super Admin
  const [platformRow] = await db
    .select({ isActive: platformUsers.isActive })
    .from(platformUsers)
    .where(eq(platformUsers.userId, sessionRow.userId))
    .limit(1);

  const requestedTenantHeader = c.req.header("X-Tenant-ID");

  if (c.req.path.startsWith("/api/v1/platform") && platformRow?.isActive) {
    const actor: ActorContext = {
      userId: sessionRow.userId,
      email: sessionRow.email,
      role: "super_admin",
      tenantId: null,
      membershipId: null,
      isPrimaryOwner: false,
    };
    c.set("actor", actor);
    await next();
    return;
  }

  // Resolve tenant membership strictly from database
  const memberships = await db
    .select({
      membershipId: tenantMemberships.id,
      tenantId: tenantMemberships.tenantId,
      role: tenantMemberships.role,
      isPrimaryOwner: tenantMemberships.isPrimaryOwner,
      membershipStatus: tenantMemberships.status,
      tenantStatus: tenants.status,
    })
    .from(tenantMemberships)
    .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
    .where(eq(tenantMemberships.userId, sessionRow.userId));

  const rolePriority: Record<string, number> = {
    tpo: 4,
    coordinator: 3,
    recruiter: 2,
    student: 1,
  };
  const candidates = requestedTenantHeader
    ? memberships.filter((m) => m.tenantId === requestedTenantHeader)
    : memberships;
  const matched = [...candidates].sort((a, b) => {
    const activeDiff =
      Number(b.membershipStatus === "active" && b.tenantStatus === "active") -
      Number(a.membershipStatus === "active" && a.tenantStatus === "active");
    if (activeDiff !== 0) return activeDiff;
    const ownerDiff = Number(b.isPrimaryOwner) - Number(a.isPrimaryOwner);
    if (ownerDiff !== 0) return ownerDiff;
    return (rolePriority[b.role] ?? 0) - (rolePriority[a.role] ?? 0);
  })[0];

  if (!matched) {
    return jsonError(
      c,
      403,
      requestedTenantHeader ? ERROR_CODES.TENANT_MISMATCH : ERROR_CODES.FORBIDDEN,
      "Active tenant membership not found."
    );
  }

  if (matched.tenantStatus !== "active" || matched.membershipStatus !== "active") {
    return jsonError(c, 403, ERROR_CODES.TENANT_SUSPENDED, "College tenant or membership is suspended.");
  }

  const actor: ActorContext = {
    userId: sessionRow.userId,
    email: sessionRow.email,
    role: matched.role as SystemRole,
    tenantId: matched.tenantId,
    membershipId: matched.membershipId,
    isPrimaryOwner: matched.isPrimaryOwner,
  };
  c.set("actor", actor);

  if (actor.role === "coordinator" && actor.membershipId) {
    const scopes = await db
      .select({
        scopeType: coordinatorScopes.scopeType,
        departmentId: coordinatorScopes.departmentId,
        branchId: coordinatorScopes.branchId,
        academicYearId: coordinatorScopes.academicYearId,
        batchId: coordinatorScopes.batchId,
        classSection: coordinatorScopes.classSection,
      })
      .from(coordinatorScopes)
      .where(and(eq(coordinatorScopes.tenantId, matched.tenantId), eq(coordinatorScopes.membershipId, actor.membershipId)));
    c.set("coordinatorScopes", scopes);
  }

  await next();
  return;
};
