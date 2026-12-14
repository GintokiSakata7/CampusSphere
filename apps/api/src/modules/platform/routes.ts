import {
  backgroundJobs,
  collegeRegistrationRequests,
  fileMetadata,
  invitations,
  platformAuditLogs,
  tenantSettings,
  tenants,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  CollegeRegistrationRequestSchema,
  RejectCollegeRequestSchema,
} from "@campusbridge/shared";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { generateOpaqueToken, sha256Hex } from "../../lib/crypto.js";
import { findGlobalEmailConflict } from "../../lib/email-uniqueness.js";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordPlatformAudit } from "../audit/service.js";
import { runScheduledCronTick } from "../jobs/worker.js";
import { buildPublicAppUrl, sendTrackedEmail } from "../notifications/email.js";
import { buildCollegeRejectedEmail, buildPrimaryTpoAcceptedEmail } from "../notifications/templates.js";

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

export const platformRouter = new Hono<AppEnv>();

// Public intake endpoint for prospective college registration requests
platformRouter.post("/college-requests", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = CollegeRegistrationRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(
      c,
      422,
      API_ERROR_CODES.VALIDATION_ERROR,
      "Invalid college registration payload.",
      parsed.error.flatten()
    );
  }

  const db = c.get("db");
  const data = parsed.data;

  const existing = await db
    .select({ id: collegeRegistrationRequests.id })
    .from(collegeRegistrationRequests)
    .where(eq(collegeRegistrationRequests.aisheCode, data.aishe_code))
    .limit(1);

  if (existing.length > 0) {
    return jsonError(
      c,
      409,
      API_ERROR_CODES.CONFLICT,
      "A college registration request with this AISHE code already exists."
    );
  }

  const emailConflict = await findGlobalEmailConflict(db, data.tpo_email);
  if (emailConflict) {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, emailConflict.message);
  }

  const [created] = await db
    .insert(collegeRegistrationRequests)
    .values({
      collegeName: data.college_name,
      aisheCode: data.aishe_code,
      officialDomain: data.official_domain,
      city: data.city,
      state: data.state,
      tpoName: data.tpo_name,
      tpoEmail: data.tpo_email,
      tpoPhone: data.tpo_phone,
      status: "submitted",
    })
    .returning();

  return c.json({ data: created }, 201);
});

platformRouter.use("/*", requireAuth);

platformRouter.get("/overview", requirePermission("platform:tenants:manage"), async (c) => {
  const db = c.get("db");
  const [totalTenants] = await db.select({ value: count() }).from(tenants);
  const [activeTenants] = await db
    .select({ value: count() })
    .from(tenants)
    .where(eq(tenants.status, "active"));
  const [pendingReqs] = await db
    .select({ value: count() })
    .from(collegeRegistrationRequests)
    .where(eq(collegeRegistrationRequests.status, "submitted"));

  const requests = await db
    .select()
    .from(collegeRegistrationRequests)
    .orderBy(desc(collegeRegistrationRequests.createdAt))
    .limit(25);

  const tenantRows = await db.select().from(tenants).orderBy(desc(tenants.createdAt)).limit(25);

  const auditRows = await db
    .select()
    .from(platformAuditLogs)
    .orderBy(desc(platformAuditLogs.createdAt))
    .limit(15);

  return c.json({
    data: {
      metrics: {
        total_tenants: totalTenants?.value ?? 0,
        active_tenants: activeTenants?.value ?? 0,
        pending_requests: pendingReqs?.value ?? 0,
      },
      requests,
      tenants: tenantRows,
      audit_logs: auditRows,
    },
  });
});

platformRouter.get("/college-requests", requirePermission("platform:tenants:manage"), async (c) => {
  const db = c.get("db");
  const rows = await db
    .select()
    .from(collegeRegistrationRequests)
    .orderBy(desc(collegeRegistrationRequests.createdAt))
    .limit(50);
  return c.json({ data: rows });
});

platformRouter.post("/college-requests/:id/approve", requirePermission("platform:tenants:manage"), async (c) => {
  const requestId = c.req.param("id");
  const actor = c.get("actor")!;
  const db = c.get("db");

  const [reqRow] = await db
    .select()
    .from(collegeRegistrationRequests)
    .where(eq(collegeRegistrationRequests.id, requestId))
    .limit(1);

  if (!reqRow) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "College registration request not found.");
  }
  if (reqRow.status !== "submitted") {
    return jsonError(
      c,
      409,
      API_ERROR_CODES.CONFLICT,
      `Only submitted registration requests can be approved (current status: ${reqRow.status}).`
    );
  }

  const emailConflict = await findGlobalEmailConflict(db, reqRow.tpoEmail, {
    ignoreSubmittedRequestId: reqRow.id,
  });
  if (emailConflict) {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, emailConflict.message);
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);

  const result = await db.transaction(async (tx) => {
    const [tenant] = await tx
      .insert(tenants)
      .values({
        requestId: reqRow.id,
        name: reqRow.collegeName,
        slug: `${toSlug(reqRow.collegeName)}-${reqRow.aisheCode.toLowerCase().slice(0, 8)}`,
        aisheCode: reqRow.aisheCode,
        officialDomain: reqRow.officialDomain,
        status: "active",
        onboardingStage: "tpo_invited",
      })
      .returning();

    if (!tenant) {
      throw new Error("Failed to provision tenant");
    }

    await tx.insert(tenantSettings).values({ tenantId: tenant.id });

    await tx.insert(invitations).values({
      tenantId: tenant.id,
      email: reqRow.tpoEmail,
      role: "tpo",
      tokenHash,
      metadata: { is_primary_owner: true, full_name: reqRow.tpoName },
      expiresAt,
      invitedBy: actor.userId,
    });

    await tx
      .update(collegeRegistrationRequests)
      .set({
        status: "approved",
        reviewedBy: actor.userId,
        reviewedAt: new Date(),
      })
      .where(eq(collegeRegistrationRequests.id, reqRow.id));

    await recordPlatformAudit(tx, {
      actorUserId: actor.userId,
      action: "platform.college_approved",
      targetTenantId: tenant.id,
      resourceType: "tenant",
      resourceId: tenant.id,
      newState: { aisheCode: reqRow.aisheCode, tpoEmail: reqRow.tpoEmail },
    });

    return tenant;
  });

  const activationPath = `/activate?token=${rawToken}`;
  const emailPayload = buildPrimaryTpoAcceptedEmail({
    collegeName: reqRow.collegeName,
    aisheCode: reqRow.aisheCode,
    tpoName: reqRow.tpoName,
    activationUrl: buildPublicAppUrl(c.env, activationPath),
  });
  const emailDelivery = await sendTrackedEmail(db, c.env, {
    tenantId: result.id,
    to: reqRow.tpoEmail,
    templateKey: "platform.primary_tpo_accepted",
    ...emailPayload,
  });

  return c.json({
    data: {
      tenant: result,
      primary_tpo_invite_expires_at: expiresAt.toISOString(),
      activation_path: activationPath,
      email_delivery: emailDelivery,
    },
  });
});

platformRouter.post("/tenants/:id/resend-tpo-invite", requirePermission("platform:tenants:manage"), async (c) => {
  const tenantId = c.req.param("id");
  const actor = c.get("actor")!;
  const db = c.get("db");

  const [tenantRow] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!tenantRow || !tenantRow.requestId) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Tenant or original registration request not found.");
  }

  const [reqRow] = await db
    .select()
    .from(collegeRegistrationRequests)
    .where(eq(collegeRegistrationRequests.id, tenantRow.requestId))
    .limit(1);

  if (!reqRow) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Original TPO contact not found.");
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);

  await db.transaction(async (tx) => {
    await tx
      .delete(invitations)
      .where(
        and(
          eq(invitations.tenantId, tenantRow.id),
          eq(invitations.email, reqRow.tpoEmail),
          eq(invitations.role, "tpo"),
          isNull(invitations.acceptedAt)
        )
      );

    await tx.insert(invitations).values({
      tenantId: tenantRow.id,
      email: reqRow.tpoEmail,
      role: "tpo",
      tokenHash,
      metadata: { is_primary_owner: true, full_name: reqRow.tpoName },
      expiresAt,
      invitedBy: actor.userId,
    });
  });

  const activationPath = `/activate?token=${rawToken}`;
  const emailPayload = buildPrimaryTpoAcceptedEmail({
    collegeName: reqRow.collegeName,
    aisheCode: reqRow.aisheCode,
    tpoName: reqRow.tpoName,
    activationUrl: buildPublicAppUrl(c.env, activationPath),
  });
  const emailDelivery = await sendTrackedEmail(db, c.env, {
    tenantId: tenantRow.id,
    to: reqRow.tpoEmail,
    templateKey: "platform.primary_tpo_accepted_resend",
    ...emailPayload,
  });

  return c.json({ data: { activation_path: activationPath, email_delivery: emailDelivery } });
});

platformRouter.post("/college-requests/:id/reject", requirePermission("platform:tenants:manage"), async (c) => {
  const requestId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = RejectCollegeRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Rejection reason is required.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const [updated] = await db
    .update(collegeRegistrationRequests)
    .set({
      status: "rejected",
      rejectionReason: parsed.data.reason,
      reviewedBy: actor.userId,
      reviewedAt: new Date(),
    })
    .where(eq(collegeRegistrationRequests.id, requestId))
    .returning();

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "College registration request not found.");
  }

  await recordPlatformAudit(db, {
    actorUserId: actor.userId,
    action: "platform.college_rejected",
    resourceType: "college_registration_request",
    resourceId: requestId,
    reason: parsed.data.reason,
  });

  const emailPayload = buildCollegeRejectedEmail({
    collegeName: updated.collegeName,
    tpoName: updated.tpoName,
    reason: parsed.data.reason,
  });
  const emailDelivery = await sendTrackedEmail(db, c.env, {
    to: updated.tpoEmail,
    templateKey: "platform.college_rejected",
    ...emailPayload,
  });

  return c.json({ data: { request: updated, email_delivery: emailDelivery } });
});

platformRouter.post("/tenants/:id/suspend", requirePermission("platform:tenants:manage"), async (c) => {
  const tenantId = c.req.param("id");
  const actor = c.get("actor")!;
  const db = c.get("db");

  const [updated] = await db
    .update(tenants)
    .set({ status: "suspended", updatedAt: new Date() })
    .where(eq(tenants.id, tenantId))
    .returning();

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Tenant not found.");
  }

  await recordPlatformAudit(db, {
    actorUserId: actor.userId,
    action: "platform.tenant_suspended",
    targetTenantId: tenantId,
    resourceType: "tenant",
    resourceId: tenantId,
  });

  return c.json({ data: updated });
});

platformRouter.post("/tenants/:id/reactivate", requirePermission("platform:tenants:manage"), async (c) => {
  const tenantId = c.req.param("id");
  const actor = c.get("actor")!;
  const db = c.get("db");

  const [updated] = await db
    .update(tenants)
    .set({ status: "active", updatedAt: new Date() })
    .where(eq(tenants.id, tenantId))
    .returning();

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Tenant not found.");
  }

  await recordPlatformAudit(db, {
    actorUserId: actor.userId,
    action: "platform.tenant_reactivated",
    targetTenantId: tenantId,
    resourceType: "tenant",
    resourceId: tenantId,
  });

  return c.json({ data: updated });
});

platformRouter.get("/operations", requirePermission("platform:tenants:manage"), async (c) => {
  const db = c.get("db");
  const jobs = await db
    .select({
      id: backgroundJobs.id,
      tenant_id: backgroundJobs.tenantId,
      job_type: backgroundJobs.jobType,
      status: backgroundJobs.status,
      attempts: backgroundJobs.attempts,
      max_attempts: backgroundJobs.maxAttempts,
      run_after: backgroundJobs.runAfter,
      completed_at: backgroundJobs.completedAt,
      last_error: backgroundJobs.lastError,
      created_at: backgroundJobs.createdAt,
    })
    .from(backgroundJobs)
    .orderBy(desc(backgroundJobs.createdAt))
    .limit(40);

  const scanSummaryRows = await db
    .select({
      scanStatus: fileMetadata.scanStatus,
      total: count(),
    })
    .from(fileMetadata)
    .groupBy(fileMetadata.scanStatus);

  return c.json({
    data: {
      jobs,
      scan_summary: scanSummaryRows.map((r) => ({ status: r.scanStatus, count: r.total })),
    },
  });
});

platformRouter.post("/jobs/run-cron", requirePermission("platform:tenants:manage"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const outcome = await runScheduledCronTick(db, c.env);

  await recordPlatformAudit(db, {
    actorUserId: actor.userId,
    action: "platform.cron_triggered",
    resourceType: "background_job",
    newState: outcome,
  });

  return c.json({ data: outcome });
});
