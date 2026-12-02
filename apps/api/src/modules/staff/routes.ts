import {
  coordinatorScopes,
  invitations,
  tenantMemberships,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  CoordinatorScopeInputSchema,
  InviteStaffSchema,
} from "@campusbridge/shared";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { generateOpaqueToken, sha256Hex } from "../../lib/crypto.js";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { buildPublicAppUrl, sendTrackedEmail } from "../notifications/email.js";
import { buildStaffInviteEmail } from "../notifications/templates.js";

export const staffRouter = new Hono<AppEnv>();

staffRouter.use("/*", requireAuth);
staffRouter.use("/*", requirePermission("coordinators:manage"));

staffRouter.get("/", async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");

  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const members = await tx
      .select({
        membershipId: tenantMemberships.id,
        userId: users.id,
        fullName: users.fullName,
        email: users.email,
        role: tenantMemberships.role,
        isPrimaryOwner: tenantMemberships.isPrimaryOwner,
        status: tenantMemberships.status,
        createdAt: tenantMemberships.createdAt,
      })
      .from(tenantMemberships)
      .innerJoin(users, eq(tenantMemberships.userId, users.id))
      .where(
        and(
          eq(tenantMemberships.tenantId, actor.tenantId!),
          inArray(tenantMemberships.role, ["tpo", "coordinator"])
        )
      )
      .orderBy(desc(tenantMemberships.isPrimaryOwner), tenantMemberships.createdAt);

    const scopes = await tx
      .select()
      .from(coordinatorScopes)
      .where(eq(coordinatorScopes.tenantId, actor.tenantId!));

    const pendingInvites = await tx
      .select({
        id: invitations.id,
        email: invitations.email,
        role: invitations.role,
        metadata: invitations.metadata,
        expiresAt: invitations.expiresAt,
        createdAt: invitations.createdAt,
      })
      .from(invitations)
      .where(
        and(
          eq(invitations.tenantId, actor.tenantId!),
          inArray(invitations.role, ["tpo", "coordinator"]),
          isNull(invitations.acceptedAt)
        )
      )
      .orderBy(desc(invitations.createdAt));

    return {
      members: members.map((m) => ({
        ...m,
        scopes: scopes.filter((s) => s.membershipId === m.membershipId),
      })),
      pending_invitations: pendingInvites,
    };
  });

  return c.json({ data: result });
});

staffRouter.post("/invite", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = InviteStaffSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid staff invitation payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;
  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [tenantRow] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);
    const [inviterRow] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, actor.userId)).limit(1);

    const [inv] = await tx
      .insert(invitations)
      .values({
        tenantId: actor.tenantId!,
        email: input.email,
        role: input.role,
        tokenHash,
        metadata: {
          is_primary_owner: false,
          full_name: input.full_name,
          scopes: input.role === "coordinator" ? input.scopes : [],
        },
        expiresAt,
        invitedBy: actor.userId,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "staff.invited",
      resourceType: "invitation",
      resourceId: inv!.id,
      newState: { email: input.email, role: input.role, scopeCount: input.scopes.length },
      requestId: c.get("requestId"),
    });

    return {
      inv: inv!,
      collegeName: tenantRow?.name ?? "Your Institution",
      inviterName: inviterRow?.fullName ?? actor.email,
    };
  });

  const activationPath = `/activate?token=${rawToken}`;
  const scopeSummary =
    input.role === "coordinator" ? input.scopes.map((s) => s.scope_type.replace("_", " ")).join(", ") : undefined;

  const emailPayload = buildStaffInviteEmail({
    collegeName: created.collegeName,
    inviteeName: input.full_name,
    inviterName: created.inviterName,
    role: input.role,
    scopeSummary,
    activationUrl: buildPublicAppUrl(c.env, activationPath),
  });

  const emailDelivery = await sendTrackedEmail(db, c.env, {
    tenantId: actor.tenantId!,
    to: input.email,
    templateKey: input.role === "tpo" ? "staff.additional_tpo_invited" : "staff.coordinator_invited",
    ...emailPayload,
  });

  return c.json(
    {
      data: {
        invitation: {
          id: created.inv.id,
          email: created.inv.email,
          role: created.inv.role,
          expires_at: created.inv.expiresAt.toISOString(),
        },
        activation_path: activationPath,
        email_delivery: emailDelivery,
      },
    },
    201
  );
});

staffRouter.post("/invitations/:id/resend", async (c) => {
  const invitationId = c.req.param("id");
  const actor = c.get("actor")!;
  const db = c.get("db");
  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);

  const updated = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [tenantRow] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);
    const [inviterRow] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, actor.userId)).limit(1);

    const [row] = await tx
      .update(invitations)
      .set({ tokenHash, expiresAt })
      .where(
        and(
          eq(invitations.tenantId, actor.tenantId!),
          eq(invitations.id, invitationId),
          isNull(invitations.acceptedAt)
        )
      )
      .returning();

    if (!row) return null;

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "staff.invitation_resent",
      resourceType: "invitation",
      resourceId: row.id,
      requestId: c.get("requestId"),
    });

    return {
      row,
      collegeName: tenantRow?.name ?? "Your Institution",
      inviterName: inviterRow?.fullName ?? actor.email,
    };
  });

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Pending staff invitation not found.");
  }

  const meta = (updated.row.metadata ?? {}) as { full_name?: string; scopes?: Array<{ scope_type: string }> };
  const role = updated.row.role === "tpo" ? "tpo" : "coordinator";
  const activationPath = `/activate?token=${rawToken}`;
  const scopeSummary =
    role === "coordinator" && Array.isArray(meta.scopes)
      ? meta.scopes.map((s) => s.scope_type.replace("_", " ")).join(", ")
      : undefined;

  const emailPayload = buildStaffInviteEmail({
    collegeName: updated.collegeName,
    inviteeName: meta.full_name ?? updated.row.email,
    inviterName: updated.inviterName,
    role,
    scopeSummary,
    activationUrl: buildPublicAppUrl(c.env, activationPath),
  });

  const emailDelivery = await sendTrackedEmail(db, c.env, {
    tenantId: actor.tenantId!,
    to: updated.row.email,
    templateKey: "staff.invitation_resent",
    ...emailPayload,
  });

  return c.json({ data: { activation_path: activationPath, email_delivery: emailDelivery } });
});

const UpdateScopesSchema = z.object({
  scopes: z.array(CoordinatorScopeInputSchema).min(1),
});

staffRouter.put("/coordinators/:membershipId/scopes", async (c) => {
  const membershipId = c.req.param("membershipId");
  const raw = await c.req.json().catch(() => null);
  const parsed = UpdateScopesSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "At least one valid scope is required.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const updated = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [member] = await tx
      .select()
      .from(tenantMemberships)
      .where(and(eq(tenantMemberships.tenantId, actor.tenantId!), eq(tenantMemberships.id, membershipId)))
      .limit(1);

    if (!member || member.role !== "coordinator") {
      return null;
    }

    await tx
      .delete(coordinatorScopes)
      .where(and(eq(coordinatorScopes.tenantId, actor.tenantId!), eq(coordinatorScopes.membershipId, membershipId)));

    const inserted = await tx
      .insert(coordinatorScopes)
      .values(
        parsed.data.scopes.map((s) => ({
          tenantId: actor.tenantId!,
          membershipId,
          scopeType: s.scope_type,
          departmentId: s.department_id ?? null,
          branchId: s.branch_id ?? null,
          academicYearId: s.academic_year_id ?? null,
          batchId: s.batch_id ?? null,
          classSection: s.class_section ?? null,
        }))
      )
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "coordinator.scopes_updated",
      resourceType: "tenant_membership",
      resourceId: membershipId,
      newState: parsed.data.scopes,
      requestId: c.get("requestId"),
    });

    return inserted;
  });

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Coordinator membership not found.");
  }

  return c.json({ data: updated });
});

const StaffStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
});

staffRouter.patch("/:membershipId/status", async (c) => {
  const membershipId = c.req.param("membershipId");
  const raw = await c.req.json().catch(() => null);
  const parsed = StaffStatusSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid status.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const [target] = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx
      .select()
      .from(tenantMemberships)
      .where(and(eq(tenantMemberships.tenantId, actor.tenantId!), eq(tenantMemberships.id, membershipId)))
      .limit(1)
  );

  if (!target) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Staff membership not found.");
  }
  if (target.isPrimaryOwner) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Primary TPO ownership is protected and cannot be suspended here.");
  }

  const [updated] = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const rows = await tx
      .update(tenantMemberships)
      .set({ status: parsed.data.status })
      .where(and(eq(tenantMemberships.tenantId, actor.tenantId!), eq(tenantMemberships.id, membershipId)))
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "staff.status_updated",
      resourceType: "tenant_membership",
      resourceId: membershipId,
      prevState: { status: target.status },
      newState: { status: parsed.data.status },
      requestId: c.get("requestId"),
    });
    return rows;
  });

  return c.json({ data: updated });
});
