import {
  coordinatorScopes,
  invitations,
  platformUsers,
  recruiterDriveAssignments,
  recruiters,
  sessions,
  tenantMemberships,
  tenants,
  users,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  AcceptInvitationSchema,
  LoginSchema,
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
import { requireAuth } from "../../middleware/auth.js";
import type { AppEnv } from "../../types.js";
import { recordPlatformAudit, recordTenantAudit } from "../audit/service.js";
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
    .where(eq(tenantMemberships.userId, userRow.id));

  const allowedRoles: ReadonlySet<string> =
    portal === "student"
      ? new Set(["student"])
      : portal === "staff"
        ? new Set(["tpo", "coordinator"])
        : new Set(["recruiter"]);

  const filtered = memberships
    .filter((m) => allowedRoles.has(m.role) && (!tenant_slug || m.tenantSlug === tenant_slug))
    .sort((a, b) => {
      const activeDiff =
        Number(b.membershipStatus === "active" && b.tenantStatus === "active") -
        Number(a.membershipStatus === "active" && a.tenantStatus === "active");
      if (activeDiff !== 0) return activeDiff;
      const ownerDiff = Number(b.isPrimaryOwner) - Number(a.isPrimaryOwner);
      if (ownerDiff !== 0) return ownerDiff;
      return (LOGIN_ROLE_PRIORITY[b.role] ?? 0) - (LOGIN_ROLE_PRIORITY[a.role] ?? 0);
    });

  const selected = filtered[0];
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

  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    userId: userRow.id,
    tokenHash,
    expiresAt,
  });

  const scopes =
    selected.role === "coordinator"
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
              eq(coordinatorScopes.tenantId, selected.tenantId),
              eq(coordinatorScopes.membershipId, selected.membershipId)
            )
          )
      : [];

  await recordTenantAudit(db, {
    tenantId: selected.tenantId,
    actor: {
      userId: userRow.id,
      email: userRow.email,
      role: selected.role as Role,
      tenantId: selected.tenantId,
      membershipId: selected.membershipId,
      isPrimaryOwner: selected.isPrimaryOwner,
    },
    action: "auth.login",
    resourceType: "session",
    requestId: c.get("requestId"),
  });

  return c.json({
    data: {
      token: rawToken,
      expires_at: expiresAt.toISOString(),
      user: {
        id: userRow.id,
        email: userRow.email,
        full_name: userRow.fullName,
      },
      membership: {
        id: selected.membershipId,
        tenant_id: selected.tenantId,
        tenant_name: selected.tenantName,
        tenant_slug: selected.tenantSlug,
        role: selected.role,
        is_primary_owner: selected.isPrimaryOwner,
      },
      coordinator_scopes: scopes,
    },
  });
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
