import { coordinatorScopes, platformUsers, sessions, tenantMemberships, tenants, users } from "@campusbridge/db";
import { ERROR_CODES, type ActorContext, type SystemRole } from "@campusbridge/shared";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { sha256Hex } from "../lib/crypto.js";
import { isValidUuid, jsonError } from "../lib/http.js";
import type { AppEnv } from "../types.js";

const PORTAL_ROLES: Record<string, ReadonlySet<string>> = {
  student: new Set(["student"]),
  staff: new Set(["tpo", "coordinator"]),
  recruiter: new Set(["recruiter"]),
};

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

  const authRows = await db
    .select({
      userId: users.id,
      email: users.email,
      userStatus: users.status,
      platformActive: platformUsers.isActive,
      membershipId: tenantMemberships.id,
      tenantId: tenantMemberships.tenantId,
      role: tenantMemberships.role,
      isPrimaryOwner: tenantMemberships.isPrimaryOwner,
      membershipStatus: tenantMemberships.status,
      tenantStatus: tenants.status,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .leftJoin(platformUsers, eq(platformUsers.userId, users.id))
    .leftJoin(tenantMemberships, eq(tenantMemberships.userId, users.id))
    .leftJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
    .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)));

  const firstRow = authRows[0];
  if (!firstRow || firstRow.userStatus !== "active") {
    return jsonError(c, 401, ERROR_CODES.UNAUTHORIZED, "Invalid, expired, or suspended session.");
  }

  const isPlatformActive = Boolean(firstRow.platformActive);
  const memberships = authRows.flatMap((row) =>
    row.membershipId && row.tenantId && row.role && row.membershipStatus && row.tenantStatus
      ? [
          {
            membershipId: row.membershipId,
            tenantId: row.tenantId,
            role: row.role,
            isPrimaryOwner: Boolean(row.isPrimaryOwner),
            membershipStatus: row.membershipStatus,
            tenantStatus: row.tenantStatus,
          },
        ]
      : []
  );

  const requestedTenantHeader = c.req.header("X-Tenant-ID");
  if (requestedTenantHeader && !isValidUuid(requestedTenantHeader)) {
    return jsonError(c, 400, ERROR_CODES.TENANT_MISMATCH, "Invalid tenant header.");
  }

  const portalHeader = c.req.header("X-Portal");
  const isPlatformRoute = c.req.path.startsWith("/api/v1/platform");
  const isAuthSessionRoute = c.req.path === "/api/v1/auth/me" || c.req.path === "/api/v1/auth/logout";

  if (isPlatformRoute) {
    if (!isPlatformActive) {
      return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Missing required permission: platform:tenants:manage");
    }
    const actor: ActorContext = {
      userId: firstRow.userId,
      email: firstRow.email,
      role: "super_admin",
      tenantId: null,
      membershipId: null,
      isPrimaryOwner: false,
    };
    c.set("actor", actor);
    await next();
    return;
  }

  if (portalHeader === "platform") {
    if (!isPlatformActive) {
      return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Platform administrator access denied.");
    }
    const actor: ActorContext = {
      userId: firstRow.userId,
      email: firstRow.email,
      role: "super_admin",
      tenantId: null,
      membershipId: null,
      isPrimaryOwner: false,
    };
    c.set("actor", actor);
    await next();
    return;
  }

  // Allow super_admin users calling /auth/me or /auth/logout without X-Portal when they have no tenant memberships
  if (isAuthSessionRoute && !requestedTenantHeader && !portalHeader && isPlatformActive && memberships.length === 0) {
    const actor: ActorContext = {
      userId: firstRow.userId,
      email: firstRow.email,
      role: "super_admin",
      tenantId: null,
      membershipId: null,
      isPrimaryOwner: false,
    };
    c.set("actor", actor);
    await next();
    return;
  }

  const rolePriority: Record<string, number> = {
    tpo: 4,
    coordinator: 3,
    recruiter: 2,
    student: 1,
  };
  const portalAllowed = portalHeader ? PORTAL_ROLES[portalHeader] : undefined;
  const candidates = memberships.filter(
    (m) =>
      (!requestedTenantHeader || m.tenantId === requestedTenantHeader) &&
      (!portalAllowed || portalAllowed.has(m.role))
  );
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
    userId: firstRow.userId,
    email: firstRow.email,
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
