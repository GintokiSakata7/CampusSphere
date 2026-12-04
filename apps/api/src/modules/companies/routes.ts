import {
  companies,
  drives,
  invitations,
  platformUsers,
  recruiterDriveAssignments,
  recruiters,
  tenantMemberships,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  CompanyCreateSchema,
  InviteRecruiterSchema,
  hasPermission,
} from "@campusbridge/shared";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { generateOpaqueToken, sha256Hex } from "../../lib/crypto.js";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { buildPublicAppUrl, sendTrackedEmail } from "../notifications/email.js";
import { buildRecruiterInviteEmail } from "../notifications/templates.js";

export const companiesRouter = new Hono<AppEnv>();

companiesRouter.use("/*", requireAuth);

companiesRouter.get("/", async (c) => {
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "companies:manage") && !hasPermission(actor, "org:structure:read")) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to view companies.");
  }
  const db = c.get("db");
  const rows = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const companyList = await tx
      .select()
      .from(companies)
      .where(eq(companies.tenantId, actor.tenantId!))
      .orderBy(desc(companies.createdAt));

    const driveCounts = await tx
      .select({ companyId: drives.companyId, value: count() })
      .from(drives)
      .where(eq(drives.tenantId, actor.tenantId!))
      .groupBy(drives.companyId);

    const countMap = new Map(driveCounts.map((d) => [d.companyId, d.value]));
    return companyList.map((comp) => ({
      ...comp,
      drives_count: countMap.get(comp.id) ?? 0,
    }));
  });

  return c.json({ data: rows });
});

companiesRouter.post("/", requirePermission("companies:manage"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = CompanyCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid company payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [row] = await tx
      .insert(companies)
      .values({
        tenantId: actor.tenantId!,
        name: input.name,
        sector: input.sector ?? null,
        tier: input.tier,
        website: input.website || null,
        notes: input.notes ?? null,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "company.created",
      resourceType: "company",
      resourceId: row!.id,
      newState: { name: input.name, tier: input.tier },
      requestId: c.get("requestId"),
    });
    return row!;
  });

  return c.json({ data: created }, 201);
});

companiesRouter.get("/recruiters", requirePermission("recruiters:authorize"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");

  const rows = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const recRows = await tx
      .select({
        recruiterId: recruiters.id,
        designation: recruiters.designation,
        companyId: companies.id,
        companyName: companies.name,
        membershipId: tenantMemberships.id,
        membershipStatus: tenantMemberships.status,
        fullName: users.fullName,
        email: users.email,
      })
      .from(recruiters)
      .innerJoin(companies, eq(recruiters.companyId, companies.id))
      .innerJoin(tenantMemberships, eq(recruiters.membershipId, tenantMemberships.id))
      .innerJoin(users, eq(tenantMemberships.userId, users.id))
      .where(eq(recruiters.tenantId, actor.tenantId!))
      .orderBy(desc(recruiters.createdAt));

    const assignments = await tx
      .select({ recruiterId: recruiterDriveAssignments.recruiterId, value: count() })
      .from(recruiterDriveAssignments)
      .where(eq(recruiterDriveAssignments.tenantId, actor.tenantId!))
      .groupBy(recruiterDriveAssignments.recruiterId);

    const assignMap = new Map(assignments.map((a) => [a.recruiterId, a.value]));
    return recRows.map((r) => ({
      ...r,
      assigned_drives_count: assignMap.get(r.recruiterId) ?? 0,
    }));
  });

  return c.json({ data: rows });
});

companiesRouter.post("/recruiters/invite", requirePermission("recruiters:authorize"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = InviteRecruiterSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid recruiter invitation.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;
  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [company] = await tx
      .select()
      .from(companies)
      .where(and(eq(companies.tenantId, actor.tenantId!), eq(companies.id, input.company_id)))
      .limit(1);

    if (!company) return { error: "company_not_found" as const };

    const [existingUser] = await tx.select().from(users).where(eq(users.email, input.email)).limit(1);
    if (existingUser) {
      const [plat] = await tx
        .select({ userId: platformUsers.userId })
        .from(platformUsers)
        .where(eq(platformUsers.userId, existingUser.id))
        .limit(1);
      if (plat) {
        return { error: "role_conflict" as const, existingRole: "platform administrator" };
      }

      const [existingMembership] = await tx
        .select({ role: tenantMemberships.role })
        .from(tenantMemberships)
        .where(and(eq(tenantMemberships.tenantId, actor.tenantId!), eq(tenantMemberships.userId, existingUser.id)))
        .limit(1);
      if (existingMembership) {
        return { error: "role_conflict" as const, existingRole: existingMembership.role };
      }
    }

    let validAutoDriveIds: string[] = [];
    if (input.auto_assign_drive_ids.length > 0) {
      const uniqueIds = [...new Set(input.auto_assign_drive_ids)];
      const matchedDrives = await tx
        .select({ id: drives.id })
        .from(drives)
        .where(and(eq(drives.tenantId, actor.tenantId!), inArray(drives.id, uniqueIds)));
      if (matchedDrives.length !== uniqueIds.length) {
        return { error: "invalid_drives" as const };
      }
      validAutoDriveIds = uniqueIds;
    }

    await tx
      .delete(invitations)
      .where(
        and(
          eq(invitations.tenantId, actor.tenantId!),
          eq(invitations.email, input.email),
          eq(invitations.role, "recruiter"),
          isNull(invitations.acceptedAt)
        )
      );

    const [tenantRow] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);
    const [inviterRow] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, actor.userId)).limit(1);

    const [inv] = await tx
      .insert(invitations)
      .values({
        tenantId: actor.tenantId!,
        email: input.email,
        role: "recruiter",
        tokenHash,
        metadata: {
          full_name: input.full_name,
          company_id: company.id,
          designation: input.designation ?? null,
          invite_date: input.invite_date ?? null,
          auto_assign_drive_ids: validAutoDriveIds,
        },
        expiresAt,
        invitedBy: actor.userId,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "recruiter.authorized",
      resourceType: "invitation",
      resourceId: inv!.id,
      newState: {
        email: input.email,
        companyId: company.id,
        inviteDate: input.invite_date ?? null,
        autoAssignCount: validAutoDriveIds.length,
      },
      requestId: c.get("requestId"),
    });

    return {
      error: null,
      invitation: inv!,
      companyName: company.name,
      collegeName: tenantRow?.name ?? "Your Institution",
      inviterName: inviterRow?.fullName ?? actor.email,
    };
  });

  if (created.error === "company_not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Company not found in this institution.");
  }
  if (created.error === "invalid_drives") {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "One or more selected drives do not belong to this institution.");
  }
  if (created.error === "role_conflict") {
    return jsonError(
      c,
      409,
      API_ERROR_CODES.CONFLICT,
      `This email is already registered in this institution as ${created.existingRole}.`
    );
  }

  const activationPath = `/activate?token=${rawToken}`;
  const emailPayload = buildRecruiterInviteEmail({
    collegeName: created.collegeName,
    companyName: created.companyName,
    recruiterName: input.full_name,
    inviterName: created.inviterName,
    activationUrl: buildPublicAppUrl(c.env, activationPath),
  });
  const emailDelivery = await sendTrackedEmail(db, c.env, {
    tenantId: actor.tenantId!,
    to: input.email,
    templateKey: "recruiter.authorized",
    ...emailPayload,
  });

  return c.json(
    {
      data: {
        invitation: {
          id: created.invitation.id,
          email: created.invitation.email,
          expires_at: created.invitation.expiresAt.toISOString(),
        },
        activation_path: activationPath,
        email_delivery: emailDelivery,
      },
    },
    201
  );
});
