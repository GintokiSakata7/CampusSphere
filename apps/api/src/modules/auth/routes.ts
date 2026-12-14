import {
  coordinatorScopes,
  invitations,
  mfaChallenges,
  platformUsers,
  recruiterDriveAssignments,
  recruiters,
  sessions,
  tenantMemberships,
  tenants,
  userMfaSecrets,
  users,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  AcceptInvitationSchema,
  LoginSchema,
  MfaCodeSchema,
  MfaDisableSchema,
  MfaVerifyLoginSchema,
  PlatformLoginSchema,
  StudentOtpRequestSchema,
  StudentOtpVerifyPasswordSchema,
  hasPermission,
  type Role,
} from "@campusbridge/shared";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { generateNumericOtp, generateOpaqueToken, hashPassword, sha256Hex, verifyPassword } from "../../lib/crypto.js";
import { findGlobalEmailConflict } from "../../lib/email-uniqueness.js";
import { jsonError } from "../../lib/http.js";
import {
  buildOtpAuthUri,
  generateMfaBackupCodes,
  generateTotpSecret,
  normalizeAndHashBackupCode,
  verifyTotpCode,
} from "../../lib/totp.js";
import { requireAuth } from "../../middleware/auth.js";
import type { AppEnv } from "../../types.js";
import { recordPlatformAudit, recordTenantAudit } from "../audit/service.js";
import { decryptTenantSecret, encryptTenantSecret } from "../integrations/crypto.js";
import { sendTrackedEmail } from "../notifications/email.js";
import { buildStudentPasswordOtpEmail } from "../notifications/templates.js";

export const authRouter = new Hono<AppEnv>();

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface InvitationMetadata {
  is_primary_owner?: boolean;
  full_name?: string;
  company_id?: string;
  designation?: string;
  invite_date?: string | null;
  auto_assign_drive_ids?: string[];
  scopes?: Array<{
    scope_type: string;
    department_id?: string | null;
    branch_id?: string | null;
    academic_year_id?: string | null;
    batch_id?: string | null;
    class_section?: string | null;
  }>;
}

const ACTIVATION_INVITE_ROLES = ["tpo", "coordinator", "student", "recruiter"] as const;
const LOGIN_ROLE_PRIORITY: Record<string, number> = {
  tpo: 4,
  coordinator: 3,
  recruiter: 2,
  student: 1,
};

const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;

function resolveMfaEncryptionKey(env: AppEnv["Bindings"]): string {
  const key = env.TOKEN_ENCRYPTION_KEY?.trim() || env.AUTH_SECRET?.trim();
  if (!key) {
    if (env.APP_ENV === "production") {
      throw new Error("AUTH_SECRET or TOKEN_ENCRYPTION_KEY is required in production for MFA.");
    }
    return "campusbridge-dev-mfa-encryption-key";
  }
  return key;
}

async function resolveSelectedMembershipForPortal(
  db: NonNullable<AppEnv["Variables"]["db"]>,
  userId: string,
  portal: "student" | "staff" | "recruiter",
  tenantSlug?: string
) {
  const memberships = await db
    .select({
      membershipId: tenantMemberships.id,
      tenantId: tenantMemberships.tenantId,
      role: tenantMemberships.role,
      isPrimaryOwner: tenantMemberships.isPrimaryOwner,
      membershipStatus: tenantMemberships.status,
      tenantName: tenants.name,
      tenantSlug: tenants.slug,
      tenantStatus: tenants.status,
    })
    .from(tenantMemberships)
    .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
    .where(eq(tenantMemberships.userId, userId));

  const allowedRoles: ReadonlySet<string> =
    portal === "student"
      ? new Set(["student"])
      : portal === "staff"
        ? new Set(["tpo", "coordinator"])
        : new Set(["recruiter"]);

  return memberships
    .filter((m) => allowedRoles.has(m.role) && (!tenantSlug || m.tenantSlug === tenantSlug))
    .sort((a, b) => {
      const activeDiff =
        Number(b.membershipStatus === "active" && b.tenantStatus === "active") -
        Number(a.membershipStatus === "active" && a.tenantStatus === "active");
      if (activeDiff !== 0) return activeDiff;
      const ownerDiff = Number(b.isPrimaryOwner) - Number(a.isPrimaryOwner);
      if (ownerDiff !== 0) return ownerDiff;
      return (LOGIN_ROLE_PRIORITY[b.role] ?? 0) - (LOGIN_ROLE_PRIORITY[a.role] ?? 0);
    })[0];
}

async function issueTenantLoginSession(
  db: NonNullable<AppEnv["Variables"]["db"]>,
  params: {
    userRow: { id: string; email: string; fullName: string };
    selected: NonNullable<Awaited<ReturnType<typeof resolveSelectedMembershipForPortal>>>;
    requestId?: string;
    auditAction?: string;
  }
) {
  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    userId: params.userRow.id,
    tokenHash,
    expiresAt,
  });

  const scopes =
    params.selected.role === "coordinator"
      ? await db
          .select({
            scopeType: coordinatorScopes.scopeType,
            departmentId: coordinatorScopes.departmentId,
            branchId: coordinatorScopes.branchId,
            academicYearId: coordinatorScopes.academicYearId,
            batchId: coordinatorScopes.batchId,
            classSection: coordinatorScopes.classSection,
          })
          .from(coordinatorScopes)
          .where(
            and(
              eq(coordinatorScopes.tenantId, params.selected.tenantId),
              eq(coordinatorScopes.membershipId, params.selected.membershipId)
            )
          )
      : [];

  await recordTenantAudit(db, {
    tenantId: params.selected.tenantId,
    actor: {
      userId: params.userRow.id,
      email: params.userRow.email,
      role: params.selected.role as Role,
      tenantId: params.selected.tenantId,
      membershipId: params.selected.membershipId,
      isPrimaryOwner: params.selected.isPrimaryOwner,
    },
    action: params.auditAction ?? "auth.login",
    resourceType: "session",
    requestId: params.requestId,
  });

  return {
    token: rawToken,
    expires_at: expiresAt.toISOString(),
    user: {
      id: params.userRow.id,
      email: params.userRow.email,
      full_name: params.userRow.fullName,
    },
    membership: {
      id: params.selected.membershipId,
      tenant_id: params.selected.tenantId,
      tenant_name: params.selected.tenantName,
      tenant_slug: params.selected.tenantSlug,
      role: params.selected.role,
      is_primary_owner: params.selected.isPrimaryOwner,
    },
    coordinator_scopes: scopes,
  };
}

/**
 * Public college portal login for Student, Staff (TPO / Coordinator), and Recruiter.
 * Super Admin accounts are deliberately rejected here and must use /auth/platform/login.
 */
authRouter.post("/login", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = LoginSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid login credentials format.", parsed.error.flatten());
  }

  const db = c.get("db");
  const { email, password, portal, tenant_slug } = parsed.data;

  const [userRow] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!userRow) {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "Invalid email or password.");
  }

  const passwordValid = await verifyPassword(password, userRow.passwordHash);
  if (!passwordValid) {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "Invalid email or password.");
  }
  if (userRow.status !== "active") {
    return jsonError(c, 403, API_ERROR_CODES.TENANT_SUSPENDED, "Your account is currently suspended.");
  }

  const selected = await resolveSelectedMembershipForPortal(db, userRow.id, portal, tenant_slug);
  if (!selected) {
    return jsonError(
      c,
      403,
      API_ERROR_CODES.FORBIDDEN,
      portal === "student"
        ? "No active student account found. Staff members should use the Staff sign-in tab."
        : portal === "staff"
          ? "No active TPO or Coordinator staff membership found for this email."
          : "No authorized recruiter membership found for this email."
    );
  }

  if (selected.tenantStatus !== "active" || selected.membershipStatus !== "active") {
    return jsonError(c, 403, API_ERROR_CODES.TENANT_SUSPENDED, "Your institution or account is currently suspended.");
  }

  if (userRow.mfaEnabled) {
    const mfaToken = generateOpaqueToken();
    const tokenHash = await sha256Hex(mfaToken);
    await db.insert(mfaChallenges).values({
      userId: userRow.id,
      tokenHash,
      portal,
      tenantSlug: selected.tenantSlug,
      expiresAt: new Date(Date.now() + MFA_CHALLENGE_TTL_MS),
    });
    return c.json({
      data: {
        mfa_required: true,
        mfa_token: mfaToken,
        portal,
        email: userRow.email,
      },
    });
  }

  const sessionPayload = await issueTenantLoginSession(db, {
    userRow,
    selected,
    requestId: c.get("requestId"),
  });
  return c.json({ data: sessionPayload });
});

/**
 * Restricted Majin Studios Super Admin login route (never linked in college UI).
 */
authRouter.post("/platform/login", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = PlatformLoginSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid login payload.", parsed.error.flatten());
  }

  const db = c.get("db");
  const { email, password } = parsed.data;

  const [row] = await db
    .select({
      user: users,
      platformRole: platformUsers.platformRole,
      platformActive: platformUsers.isActive,
    })
    .from(users)
    .innerJoin(platformUsers, eq(users.id, platformUsers.userId))
    .where(eq(users.email, email))
    .limit(1);

  if (!row || !row.platformActive || row.user.status !== "active") {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "Invalid credentials.");
  }

  const valid = await verifyPassword(password, row.user.passwordHash);
  if (!valid) {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "Invalid credentials.");
  }

  if (row.user.mfaEnabled) {
    const mfaToken = generateOpaqueToken();
    const tokenHash = await sha256Hex(mfaToken);
    await db.insert(mfaChallenges).values({
      userId: row.user.id,
      tokenHash,
      portal: "platform",
      expiresAt: new Date(Date.now() + MFA_CHALLENGE_TTL_MS),
    });
    return c.json({
      data: {
        mfa_required: true,
        mfa_token: mfaToken,
        portal: "platform",
        email: row.user.email,
      },
    });
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    userId: row.user.id,
    tokenHash,
    expiresAt,
  });

  await recordPlatformAudit(db, {
    actorUserId: row.user.id,
    action: "platform.login",
    resourceType: "session",
  });

  return c.json({
    data: {
      token: rawToken,
      expires_at: expiresAt.toISOString(),
      user: {
        id: row.user.id,
        email: row.user.email,
        full_name: row.user.fullName,
      },
      role: "super_admin",
    },
  });
});

authRouter.post("/mfa/verify-login", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = MfaVerifyLoginSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid MFA verification payload.", parsed.error.flatten());
  }

  const db = c.get("db");
  const now = new Date();
  const tokenHash = await sha256Hex(parsed.data.mfa_token);

  const [challenge] = await db
    .select()
    .from(mfaChallenges)
    .where(and(eq(mfaChallenges.tokenHash, tokenHash), isNull(mfaChallenges.consumedAt), gt(mfaChallenges.expiresAt, now)))
    .limit(1);

  if (!challenge) {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "MFA session challenge expired or invalid. Sign in again.");
  }

  const [userRow] = await db.select().from(users).where(eq(users.id, challenge.userId)).limit(1);
  const [mfaSecretRow] = await db
    .select()
    .from(userMfaSecrets)
    .where(eq(userMfaSecrets.userId, challenge.userId))
    .limit(1);

  if (!userRow || userRow.status !== "active" || !userRow.mfaEnabled || !mfaSecretRow) {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "MFA configuration not active for this account.");
  }

  const secretBase32 = await decryptTenantSecret(
    mfaSecretRow.encryptedSecret,
    resolveMfaEncryptionKey(c.env),
    userRow.id
  );
  let verified = await verifyTotpCode(secretBase32, parsed.data.code);
  let consumedBackupHash: string | null = null;

  if (!verified) {
    const candidateBackupHash = await normalizeAndHashBackupCode(parsed.data.code);
    if ((mfaSecretRow.backupCodeHashes ?? []).includes(candidateBackupHash)) {
      verified = true;
      consumedBackupHash = candidateBackupHash;
    }
  }

  if (!verified) {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "Invalid 6-digit authenticator or backup code.");
  }

  await db.update(mfaChallenges).set({ consumedAt: now }).where(eq(mfaChallenges.id, challenge.id));
  if (consumedBackupHash) {
    const remaining = (mfaSecretRow.backupCodeHashes ?? []).filter((h) => h !== consumedBackupHash);
    await db
      .update(userMfaSecrets)
      .set({ backupCodeHashes: remaining, updatedAt: now })
      .where(eq(userMfaSecrets.userId, userRow.id));
  }

  if (challenge.portal === "platform") {
    const [plat] = await db
      .select()
      .from(platformUsers)
      .where(eq(platformUsers.userId, userRow.id))
      .limit(1);
    if (!plat || !plat.isActive) {
      return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Platform access disabled.");
    }
    const rawToken = generateOpaqueToken();
    const sessionHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await db.insert(sessions).values({ userId: userRow.id, tokenHash: sessionHash, expiresAt });
    await recordPlatformAudit(db, {
      actorUserId: userRow.id,
      action: "platform.login_mfa",
      resourceType: "session",
    });
    return c.json({
      data: {
        token: rawToken,
        expires_at: expiresAt.toISOString(),
        user: { id: userRow.id, email: userRow.email, full_name: userRow.fullName },
        role: "super_admin",
      },
    });
  }

  const portal = challenge.portal as "student" | "staff" | "recruiter";
  const selected = await resolveSelectedMembershipForPortal(db, userRow.id, portal, challenge.tenantSlug ?? undefined);
  if (!selected || selected.tenantStatus !== "active" || selected.membershipStatus !== "active") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "No active membership found for this login.");
  }

  const sessionPayload = await issueTenantLoginSession(db, {
    userRow,
    selected,
    requestId: c.get("requestId"),
    auditAction: "auth.login_mfa",
  });
  return c.json({ data: sessionPayload });
});

authRouter.get("/mfa/status", requireAuth, async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");

  const [userRow] = await db
    .select({ mfaEnabled: users.mfaEnabled })
    .from(users)
    .where(eq(users.id, actor.userId))
    .limit(1);
  const [mfaRow] = await db
    .select({ backupCodeHashes: userMfaSecrets.backupCodeHashes, verifiedAt: userMfaSecrets.verifiedAt })
    .from(userMfaSecrets)
    .where(eq(userMfaSecrets.userId, actor.userId))
    .limit(1);

  return c.json({
    data: {
      mfa_enabled: Boolean(userRow?.mfaEnabled),
      has_secret_configured: Boolean(mfaRow?.verifiedAt),
      backup_codes_remaining: (mfaRow?.backupCodeHashes ?? []).length,
      recommended_or_required: actor.role === "super_admin" || actor.role === "tpo",
    },
  });
});

authRouter.post("/mfa/setup", requireAuth, async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const secret = generateTotpSecret();
  const { codes, hashes } = await generateMfaBackupCodes(6);
  const encryptedSecret = await encryptTenantSecret(secret, resolveMfaEncryptionKey(c.env), actor.userId);
  const now = new Date();

  await db
    .insert(userMfaSecrets)
    .values({
      userId: actor.userId,
      encryptedSecret,
      backupCodeHashes: hashes,
      verifiedAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: userMfaSecrets.userId,
      set: {
        encryptedSecret,
        backupCodeHashes: hashes,
        verifiedAt: null,
        updatedAt: now,
      },
    });

  return c.json({
    data: {
      secret,
      otpauth_uri: buildOtpAuthUri({ accountEmail: actor.email, secret }),
      backup_codes: codes,
    },
  });
});

authRouter.post("/mfa/confirm", requireAuth, async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = MfaCodeSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid authenticator code.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const [mfaRow] = await db.select().from(userMfaSecrets).where(eq(userMfaSecrets.userId, actor.userId)).limit(1);
  if (!mfaRow) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Run MFA setup before confirming.");
  }

  const secret = await decryptTenantSecret(mfaRow.encryptedSecret, resolveMfaEncryptionKey(c.env), actor.userId);
  const valid = await verifyTotpCode(secret, parsed.data.code);
  if (!valid) {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "Invalid 6-digit authenticator code.");
  }

  const now = new Date();
  await db.update(userMfaSecrets).set({ verifiedAt: now, updatedAt: now }).where(eq(userMfaSecrets.userId, actor.userId));
  await db.update(users).set({ mfaEnabled: true, updatedAt: now }).where(eq(users.id, actor.userId));

  if (actor.tenantId) {
    await recordTenantAudit(db, {
      tenantId: actor.tenantId,
      actor,
      action: "auth.mfa_enabled",
      resourceType: "user",
      resourceId: actor.userId,
      requestId: c.get("requestId"),
    });
  } else {
    await recordPlatformAudit(db, {
      actorUserId: actor.userId,
      action: "platform.mfa_enabled",
      resourceType: "user",
      resourceId: actor.userId,
    });
  }

  return c.json({ data: { mfa_enabled: true } });
});

authRouter.post("/mfa/disable", requireAuth, async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = MfaDisableSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Current password and 6-digit/backup code required.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const [userRow] = await db.select().from(users).where(eq(users.id, actor.userId)).limit(1);
  const [mfaRow] = await db.select().from(userMfaSecrets).where(eq(userMfaSecrets.userId, actor.userId)).limit(1);

  if (!userRow || !(await verifyPassword(parsed.data.current_password, userRow.passwordHash))) {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "Current password is incorrect.");
  }
  if (!userRow.mfaEnabled || !mfaRow) {
    return jsonError(c, 400, API_ERROR_CODES.VALIDATION_ERROR, "MFA is not currently enabled.");
  }

  const secret = await decryptTenantSecret(mfaRow.encryptedSecret, resolveMfaEncryptionKey(c.env), actor.userId);
  let codeValid = await verifyTotpCode(secret, parsed.data.code);
  if (!codeValid) {
    const backupHash = await normalizeAndHashBackupCode(parsed.data.code);
    codeValid = (mfaRow.backupCodeHashes ?? []).includes(backupHash);
  }
  if (!codeValid) {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "Invalid authenticator or backup code.");
  }

  const now = new Date();
  await db.update(users).set({ mfaEnabled: false, updatedAt: now }).where(eq(users.id, actor.userId));
  await db.delete(userMfaSecrets).where(eq(userMfaSecrets.userId, actor.userId));

  if (actor.tenantId) {
    await recordTenantAudit(db, {
      tenantId: actor.tenantId,
      actor,
      action: "auth.mfa_disabled",
      resourceType: "user",
      resourceId: actor.userId,
      requestId: c.get("requestId"),
    });
  } else {
    await recordPlatformAudit(db, {
      actorUserId: actor.userId,
      action: "platform.mfa_disabled",
      resourceType: "user",
      resourceId: actor.userId,
    });
  }

  return c.json({ data: { mfa_enabled: false } });
});

authRouter.post("/logout", requireAuth, async (c) => {
  const authHeader = c.req.header("Authorization");
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  if (bearer) {
    const db = c.get("db");
    const tokenHash = await sha256Hex(bearer);
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, tokenHash));
  }
  return c.json({ data: { logged_out: true } });
});

authRouter.get("/invitations/:token", async (c) => {
  const rawToken = c.req.param("token");
  const db = c.get("db");
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();

  const [inv] = await db
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      metadata: invitations.metadata,
      expiresAt: invitations.expiresAt,
      tenantName: tenants.name,
      tenantSlug: tenants.slug,
      tenantStatus: tenants.status,
    })
    .from(invitations)
    .innerJoin(tenants, eq(invitations.tenantId, tenants.id))
    .where(
      and(
        eq(invitations.tokenHash, tokenHash),
        inArray(invitations.role, [...ACTIVATION_INVITE_ROLES]),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, now)
      )
    )
    .limit(1);

  if (!inv) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Invitation link is invalid or has expired.");
  }
  if (inv.tenantStatus !== "active") {
    return jsonError(c, 403, API_ERROR_CODES.TENANT_SUSPENDED, "Your institution is currently suspended.");
  }

  return c.json({
    data: {
      email: inv.email,
      role: inv.role,
      tenant_name: inv.tenantName,
      tenant_slug: inv.tenantSlug,
      metadata: inv.metadata,
      expires_at: inv.expiresAt.toISOString(),
    },
  });
});

authRouter.post("/invitations/accept", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = AcceptInvitationSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid activation payload.", parsed.error.flatten());
  }

  const db = c.get("db");
  const { token, password, full_name, phone } = parsed.data;
  const tokenHash = await sha256Hex(token);
  const now = new Date();

  const [inv] = await db
    .select({
      invitation: invitations,
      tenantName: tenants.name,
      tenantSlug: tenants.slug,
      tenantStatus: tenants.status,
    })
    .from(invitations)
    .innerJoin(tenants, eq(invitations.tenantId, tenants.id))
    .where(
      and(
        eq(invitations.tokenHash, tokenHash),
        inArray(invitations.role, [...ACTIVATION_INVITE_ROLES]),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, now)
      )
    )
    .limit(1);

  if (!inv) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Invitation link is invalid, already used, or expired.");
  }
  if (inv.tenantStatus !== "active") {
    return jsonError(c, 403, API_ERROR_CODES.TENANT_SUSPENDED, "This institution is currently suspended.");
  }

  const meta = (inv.invitation.metadata ?? {}) as InvitationMetadata;
  const passwordHash = await hashPassword(password);
  const sessionToken = generateOpaqueToken();
  const sessionTokenHash = await sha256Hex(sessionToken);
  const sessionExpiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const activated = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${inv.invitation.tenantId}, true)`);

    const [existingUser] = await tx
      .select()
      .from(users)
      .where(eq(users.email, inv.invitation.email))
      .limit(1);

    if (existingUser && existingUser.status === "suspended") {
      return { error: "user_suspended" as const };
    }
    if (existingUser && existingUser.passwordHash) {
      return { error: "email_exists" as const };
    }

    const resolvedName = full_name?.trim() || meta.full_name || existingUser?.fullName || inv.invitation.email.split("@")[0] || "User";

    const userRow = existingUser
      ? (
          await tx
            .update(users)
            .set({
              passwordHash,
              fullName: resolvedName,
              phone: phone ?? existingUser.phone,
              emailVerifiedAt: now,
              status: "active",
              updatedAt: now,
            })
            .where(eq(users.id, existingUser.id))
            .returning()
        )[0]!
      : (
          await tx
            .insert(users)
            .values({
              email: inv.invitation.email,
              passwordHash,
              fullName: resolvedName,
              phone: phone ?? null,
              emailVerifiedAt: now,
              status: "active",
            })
            .returning()
        )[0]!;

    const [membership] = await tx
      .insert(tenantMemberships)
      .values({
        tenantId: inv.invitation.tenantId,
        userId: userRow.id,
        role: inv.invitation.role,
        isPrimaryOwner: Boolean(meta.is_primary_owner && inv.invitation.role === "tpo"),
        status: "active",
      })
      .onConflictDoUpdate({
        target: [tenantMemberships.tenantId, tenantMemberships.userId, tenantMemberships.role],
        set: { status: "active" },
      })
      .returning();

    if (inv.invitation.role === "coordinator" && Array.isArray(meta.scopes) && meta.scopes.length > 0) {
      await tx
        .delete(coordinatorScopes)
        .where(
          and(
            eq(coordinatorScopes.tenantId, inv.invitation.tenantId),
            eq(coordinatorScopes.membershipId, membership!.id)
          )
        );
      for (const s of meta.scopes) {
        await tx.insert(coordinatorScopes).values({
          tenantId: inv.invitation.tenantId,
          membershipId: membership!.id,
          scopeType: s.scope_type,
          departmentId: s.department_id ?? null,
          branchId: s.branch_id ?? null,
          academicYearId: s.academic_year_id ?? null,
          batchId: s.batch_id ?? null,
          classSection: s.class_section ?? null,
        });
      }
    }

    if (inv.invitation.role === "recruiter" && meta.company_id) {
      const [existingRecruiter] = await tx
        .select({ id: recruiters.id })
        .from(recruiters)
        .where(
          and(
            eq(recruiters.tenantId, inv.invitation.tenantId),
            eq(recruiters.membershipId, membership!.id)
          )
        )
        .limit(1);

      let recruiterId = existingRecruiter?.id;
      if (existingRecruiter) {
        await tx
          .update(recruiters)
          .set({
            companyId: meta.company_id,
            designation: meta.designation ?? null,
          })
          .where(and(eq(recruiters.tenantId, inv.invitation.tenantId), eq(recruiters.id, existingRecruiter.id)));
      } else {
        const [insertedRec] = await tx
          .insert(recruiters)
          .values({
            tenantId: inv.invitation.tenantId,
            membershipId: membership!.id,
            companyId: meta.company_id,
            designation: meta.designation ?? null,
          })
          .returning({ id: recruiters.id });
        recruiterId = insertedRec?.id;
      }

      if (recruiterId && Array.isArray(meta.auto_assign_drive_ids) && meta.auto_assign_drive_ids.length > 0) {
        for (const autoDriveId of meta.auto_assign_drive_ids) {
          await tx
            .insert(recruiterDriveAssignments)
            .values({
              tenantId: inv.invitation.tenantId,
              recruiterId,
              driveId: autoDriveId,
              canUpdateStages: true,
              canScheduleInterviews: true,
              canExportApplicants: false,
            })
            .onConflictDoNothing();
        }
      }
    }

    if (inv.invitation.role === "tpo" && meta.is_primary_owner) {
      await tx
        .update(tenants)
        .set({ onboardingStage: "org_setup", updatedAt: now })
        .where(eq(tenants.id, inv.invitation.tenantId));
    }

    await tx.update(invitations).set({ acceptedAt: now }).where(eq(invitations.id, inv.invitation.id));

    await tx.insert(sessions).values({
      userId: userRow.id,
      tokenHash: sessionTokenHash,
      expiresAt: sessionExpiresAt,
    });

    await recordTenantAudit(tx, {
      tenantId: inv.invitation.tenantId,
      actor: {
        userId: userRow.id,
        email: userRow.email,
        role: inv.invitation.role as Role,
        tenantId: inv.invitation.tenantId,
        membershipId: membership!.id,
        isPrimaryOwner: membership!.isPrimaryOwner,
      },
      action: "auth.invitation_accepted",
      resourceType: "tenant_membership",
      resourceId: membership!.id,
      requestId: c.get("requestId"),
    });

    return { error: null, userRow, membership: membership! };
  });

  if (activated.error === "user_suspended") {
    return jsonError(c, 403, API_ERROR_CODES.TENANT_SUSPENDED, "Your account is currently suspended.");
  }
  if (activated.error === "email_exists") {
    return jsonError(
      c,
      409,
      API_ERROR_CODES.CONFLICT,
      "Email already exists. An active account with this email already exists."
    );
  }

  return c.json({
    data: {
      token: sessionToken,
      expires_at: sessionExpiresAt.toISOString(),
      user: {
        id: activated.userRow.id,
        email: activated.userRow.email,
        full_name: activated.userRow.fullName,
      },
      membership: {
        id: activated.membership.id,
        tenant_id: activated.membership.tenantId,
        tenant_name: inv.tenantName,
        tenant_slug: inv.tenantSlug,
        role: activated.membership.role,
        is_primary_owner: activated.membership.isPrimaryOwner,
      },
      coordinator_scopes: meta.scopes ?? [],
    },
  });
});

authRouter.get("/me", requireAuth, (c) =>
  c.json({
    data: {
      actor: c.get("actor"),
      coordinator_scopes: c.get("coordinatorScopes") ?? [],
    },
  })
);

const CHECK_EMAIL_PERMISSIONS = [
  "students:write_all",
  "students:write_scoped",
  "coordinators:manage",
  "recruiters:authorize",
  "platform:tenants:manage",
] as const;

authRouter.get("/check-email", requireAuth, async (c) => {
  const actor = c.get("actor")!;
  const allowed = CHECK_EMAIL_PERMISSIONS.some((perm) => hasPermission(actor, perm));
  if (!allowed) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "You are not authorized to check email availability.");
  }

  const rawEmail = (c.req.query("email") ?? "").trim().toLowerCase();
  if (!rawEmail || !rawEmail.includes("@")) {
    return jsonError(c, 400, API_ERROR_CODES.VALIDATION_ERROR, "Please provide a valid email query parameter.");
  }

  const conflict = await findGlobalEmailConflict(c.get("db"), rawEmail);
  return c.json({
    data: {
      available: !conflict,
      conflict: conflict
        ? {
            reason: conflict.reason,
            existing_role: conflict.existingRole,
            message: conflict.message,
          }
        : null,
    },
  });
});

async function resolveAuthenticatedStudentFromHeader(
  db: AppEnv["Variables"]["db"],
  authHeader: string | undefined
): Promise<{ userId: string; email: string; fullName: string; tenantId: string; membershipId: string; tenantName: string } | null> {
  if (!authHeader?.startsWith("Bearer ")) return null;
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const [sessionRow] = await db
    .select({
      userId: users.id,
      email: users.email,
      fullName: users.fullName,
      userStatus: users.status,
      tenantId: tenants.id,
      tenantName: tenants.name,
      tenantStatus: tenants.status,
      membershipId: tenantMemberships.id,
      role: tenantMemberships.role,
      membershipStatus: tenantMemberships.status,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .innerJoin(tenantMemberships, eq(tenantMemberships.userId, users.id))
    .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
    .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .limit(1);

  if (
    !sessionRow ||
    sessionRow.userStatus !== "active" ||
    sessionRow.tenantStatus !== "active" ||
    sessionRow.membershipStatus !== "active" ||
    sessionRow.role !== "student"
  ) {
    return null;
  }

  return {
    userId: sessionRow.userId,
    email: sessionRow.email,
    fullName: sessionRow.fullName,
    tenantId: sessionRow.tenantId,
    membershipId: sessionRow.membershipId,
    tenantName: sessionRow.tenantName,
  };
}

/**
 * Issues a single-use 6-digit OTP so students can update or reset their password.
 * Works both for authenticated students inside their dashboard and unauthenticated on login.
 */
authRouter.post("/student/password-otp/request", async (c) => {
  const raw = await c.req.json().catch(() => ({}));
  const parsed = StudentOtpRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid OTP request payload.", parsed.error.flatten());
  }

  const db = c.get("db");
  const authedStudent = await resolveAuthenticatedStudentFromHeader(db, c.req.header("Authorization"));
  const targetEmail = authedStudent?.email ?? parsed.data.email?.trim().toLowerCase();

  if (!targetEmail) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Please provide your registered student email.");
  }

  let studentAccount = authedStudent;
  if (!studentAccount) {
    const [row] = await db
      .select({
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        userStatus: users.status,
        tenantId: tenants.id,
        tenantName: tenants.name,
        tenantStatus: tenants.status,
        membershipId: tenantMemberships.id,
      })
      .from(users)
      .innerJoin(tenantMemberships, eq(tenantMemberships.userId, users.id))
      .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
      .where(
        and(
          eq(users.email, targetEmail),
          eq(tenantMemberships.role, "student"),
          eq(tenantMemberships.status, "active")
        )
      )
      .limit(1);

    if (row && row.userStatus === "active" && row.tenantStatus === "active") {
      studentAccount = {
        userId: row.userId,
        email: row.email,
        fullName: row.fullName,
        tenantId: row.tenantId,
        membershipId: row.membershipId,
        tenantName: row.tenantName,
      };
    }
  }

  if (!studentAccount) {
    return c.json({
      data: {
        sent: true,
        message: "If an active student account matches that email, a 6-digit OTP has been issued.",
      },
    });
  }

  const otp = generateNumericOtp(6);
  const otpHash = await sha256Hex(`otp:${studentAccount.tenantId}:${studentAccount.userId}:${otp}`);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${studentAccount!.tenantId}, true)`);
    await tx
      .delete(invitations)
      .where(
        and(
          eq(invitations.tenantId, studentAccount!.tenantId),
          eq(invitations.email, studentAccount!.email),
          eq(invitations.role, "student_pwd_otp")
        )
      );

    await tx.insert(invitations).values({
      tenantId: studentAccount!.tenantId,
      email: studentAccount!.email,
      role: "student_pwd_otp",
      tokenHash: otpHash,
      metadata: {
        purpose: "password_otp",
        user_id: studentAccount!.userId,
        attempts: 0,
      },
      expiresAt,
      invitedBy: studentAccount!.userId,
    });
  });

  const emailTemplate = buildStudentPasswordOtpEmail({
    collegeName: studentAccount.tenantName,
    studentName: studentAccount.fullName,
    otp,
  });
  const delivery = await sendTrackedEmail(db, c.env, {
    tenantId: studentAccount.tenantId,
    to: studentAccount.email,
    templateKey: "student.password_otp",
    ...emailTemplate,
  });

  const includeDevOtp = c.env.APP_ENV !== "production" && delivery.status !== "sent";
  return c.json({
    data: {
      sent: true,
      email: studentAccount.email,
      email_status: delivery.status,
      ...(includeDevOtp ? { dev_otp: otp } : {}),
      message:
        delivery.status === "sent"
          ? `A 6-digit OTP was sent to ${studentAccount.email}.`
          : `OTP generated for ${studentAccount.email} (valid 10 minutes).`,
    },
  });
});

/**
 * Verifies the 6-digit student OTP and updates the student's password.
 */
authRouter.post("/student/password-otp/verify", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = StudentOtpVerifyPasswordSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid OTP verification payload.", parsed.error.flatten());
  }

  const db = c.get("db");
  const authedStudent = await resolveAuthenticatedStudentFromHeader(db, c.req.header("Authorization"));
  const targetEmail = authedStudent?.email ?? parsed.data.email?.trim().toLowerCase();
  if (!targetEmail) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Student email is required.");
  }

  const now = new Date();
  const [studentRow] = await db
    .select({
      userId: users.id,
      email: users.email,
      tenantId: tenantMemberships.tenantId,
      membershipId: tenantMemberships.id,
    })
    .from(users)
    .innerJoin(tenantMemberships, eq(tenantMemberships.userId, users.id))
    .where(
      and(
        eq(users.email, targetEmail),
        eq(tenantMemberships.role, "student"),
        eq(tenantMemberships.status, "active")
      )
    )
    .limit(1);

  if (!studentRow) {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "Invalid OTP or student account.");
  }

  const candidateHash = await sha256Hex(`otp:${studentRow.tenantId}:${studentRow.userId}:${parsed.data.otp}`);
  const nextPasswordHash = await hashPassword(parsed.data.new_password);

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${studentRow.tenantId}, true)`);

    const [otpRecord] = await tx
      .select()
      .from(invitations)
      .where(
        and(
          eq(invitations.tenantId, studentRow.tenantId),
          eq(invitations.email, studentRow.email),
          eq(invitations.role, "student_pwd_otp"),
          isNull(invitations.acceptedAt),
          gt(invitations.expiresAt, now)
        )
      )
      .limit(1);

    if (!otpRecord) {
      return { error: "expired_or_missing" as const };
    }

    const meta = (otpRecord.metadata ?? {}) as { attempts?: number };
    const attempts = Number(meta.attempts ?? 0);
    if (attempts >= 5) {
      await tx.update(invitations).set({ expiresAt: now }).where(eq(invitations.id, otpRecord.id));
      return { error: "too_many_attempts" as const };
    }

    if (otpRecord.tokenHash !== candidateHash) {
      const nextAttempts = attempts + 1;
      await tx
        .update(invitations)
        .set({
          metadata: { ...meta, attempts: nextAttempts },
          ...(nextAttempts >= 5 ? { expiresAt: now } : {}),
        })
        .where(eq(invitations.id, otpRecord.id));
      return { error: "invalid_otp" as const };
    }

    await tx
      .update(users)
      .set({
        passwordHash: nextPasswordHash,
        emailVerifiedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, studentRow.userId));

    await tx.update(invitations).set({ acceptedAt: now }).where(eq(invitations.id, otpRecord.id));

    await recordTenantAudit(tx, {
      tenantId: studentRow.tenantId,
      actor: {
        userId: studentRow.userId,
        email: studentRow.email,
        role: "student",
        tenantId: studentRow.tenantId,
        membershipId: studentRow.membershipId,
        isPrimaryOwner: false,
      },
      action: "student.password_updated_via_otp",
      resourceType: "user",
      resourceId: studentRow.userId,
      requestId: c.get("requestId"),
    });

    return { error: null };
  });

  if (outcome.error === "expired_or_missing") {
    return jsonError(c, 400, API_ERROR_CODES.VALIDATION_ERROR, "OTP has expired or was not requested. Request a new OTP.");
  }
  if (outcome.error === "too_many_attempts") {
    return jsonError(c, 429, API_ERROR_CODES.VALIDATION_ERROR, "Too many invalid attempts. Request a new OTP.");
  }
  if (outcome.error === "invalid_otp") {
    return jsonError(c, 401, API_ERROR_CODES.UNAUTHORIZED, "Invalid 6-digit OTP code.");
  }

  return c.json({ data: { updated: true } });
});
