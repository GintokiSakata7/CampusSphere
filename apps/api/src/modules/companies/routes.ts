import {
  companies,
  drives,
  recruiterDriveAssignments,
  recruiters,
  tenantMemberships,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  CompanyCreateSchema,
  CompanyUpdateSchema,
  InviteRecruiterSchema,
  hasPermission,
} from "@campusbridge/shared";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { dispatchRecruiterInviteEmail, prepareRecruiterInvitation, resolveOrCreateCompany } from "./service.js";

export const companiesRouter = new Hono<AppEnv>();

companiesRouter.use("/*", requireAuth);

companiesRouter.get("/", async (c) => {
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "companies:manage") && !hasPermission(actor, "org:structure:read")) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to view companies.");
  }
  const db = c.get("db");
  const rows = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [companyList, driveCounts] = await Promise.all([
      tx
        .select()
        .from(companies)
        .where(eq(companies.tenantId, actor.tenantId!))
        .orderBy(desc(companies.createdAt)),
      tx
        .select({ companyId: drives.companyId, value: count() })
        .from(drives)
        .where(eq(drives.tenantId, actor.tenantId!))
        .groupBy(drives.companyId),
    ]);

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

companiesRouter.patch("/:id", requirePermission("companies:manage"), async (c) => {
  const companyId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = CompanyUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid company update.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  const updated = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [existing] = await tx
      .select()
      .from(companies)
      .where(and(eq(companies.tenantId, actor.tenantId!), eq(companies.id, companyId)))
      .limit(1);
    if (!existing) return null;

    const [row] = await tx
      .update(companies)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.sector !== undefined ? { sector: input.sector || null } : {}),
        ...(input.tier !== undefined ? { tier: input.tier } : {}),
        ...(input.website !== undefined ? { website: input.website || null } : {}),
        ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
      })
      .where(and(eq(companies.tenantId, actor.tenantId!), eq(companies.id, companyId)))
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "company.updated",
      resourceType: "company",
      resourceId: companyId,
      prevState: { name: existing.name, sector: existing.sector, tier: existing.tier },
      newState: { name: row!.name, sector: row!.sector, tier: row!.tier },
      requestId: c.get("requestId"),
    });

    return row!;
  });

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Company not found in this institution.");
  }

  return c.json({ data: updated });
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
  if (!input.company_id && input.company_name && !hasPermission(actor, "companies:manage")) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not permitted to create a new company inline.");
  }

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const company = await resolveOrCreateCompany(tx, {
      tenantId: actor.tenantId!,
      actor,
      companyId: input.company_id,
      companyName: input.company_name,
      companySector: input.company_sector,
      companyTier: input.company_tier,
      requestId: c.get("requestId"),
    });

    if (!company) return { error: "company_not_found" as const };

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

    return prepareRecruiterInvitation(tx, {
      tenantId: actor.tenantId!,
      actor,
      companyId: company.id,
      companyName: company.name,
      email: input.email,
      fullName: input.full_name,
      designation: input.designation,
      inviteDate: input.invite_date,
      autoAssignDriveIds: validAutoDriveIds,
      requestId: c.get("requestId"),
    });
  });

  if (created.error === "company_not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Company not found in this institution.");
  }
  if (created.error === "invalid_drives") {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "One or more selected drives do not belong to this institution.");
  }
  if (created.error === "email_exists") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, created.message);
  }

  const { activationPath, emailDelivery } = await dispatchRecruiterInviteEmail(db, c.env, {
    tenantId: actor.tenantId!,
    email: input.email,
    recruiterName: input.full_name,
    companyName: created.companyName,
    collegeName: created.collegeName,
    inviterName: created.inviterName,
    rawToken: created.rawToken,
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
