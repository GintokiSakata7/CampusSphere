import {
  companies,
  invitations,
  tenants,
  users,
  type CampusBridgeDatabase,
} from "@campusbridge/db";
import type { ActorContext } from "@campusbridge/shared";
import { and, eq, sql } from "drizzle-orm";
import type { Bindings } from "../../env.js";
import { generateOpaqueToken, sha256Hex } from "../../lib/crypto.js";
import { findGlobalEmailConflict } from "../../lib/email-uniqueness.js";
import { recordTenantAudit } from "../audit/service.js";
import { buildPublicAppUrl, sendTrackedEmail } from "../notifications/email.js";
import { buildRecruiterInviteEmail } from "../notifications/templates.js";

type TxClient = CampusBridgeDatabase;

export async function resolveOrCreateCompany(
  tx: TxClient,
  params: {
    tenantId: string;
    actor: ActorContext;
    companyId?: string;
    companyName?: string;
    companySector?: string;
    companyTier?: string;
    requestId?: string;
  }
) {
  if (params.companyId) {
    const [existing] = await tx
      .select()
      .from(companies)
      .where(and(eq(companies.tenantId, params.tenantId), eq(companies.id, params.companyId)))
      .limit(1);
    return existing ?? null;
  }

  const trimmedName = params.companyName?.trim();
  if (!trimmedName) {
    return null;
  }

  const [matched] = await tx
    .select()
    .from(companies)
    .where(and(eq(companies.tenantId, params.tenantId), sql`LOWER(TRIM(${companies.name})) = ${trimmedName.toLowerCase()}`))
    .limit(1);

  if (matched) {
    return matched;
  }

  const [created] = await tx
    .insert(companies)
    .values({
      tenantId: params.tenantId,
      name: trimmedName,
      sector: params.companySector?.trim() || null,
      tier: params.companyTier?.trim() || "Product",
    })
    .returning();

  await recordTenantAudit(tx, {
    tenantId: params.tenantId,
    actor: params.actor,
    action: "company.created",
    resourceType: "company",
    resourceId: created!.id,
    newState: { name: created!.name, tier: created!.tier, source: "inline" },
    requestId: params.requestId,
  });

  return created!;
}

export async function prepareRecruiterInvitation(
  tx: TxClient,
  params: {
    tenantId: string;
    actor: ActorContext;
    companyId: string;
    companyName: string;
    email: string;
    fullName: string;
    designation?: string;
    inviteDate?: string;
    autoAssignDriveIds: string[];
    requestId?: string;
  }
) {
  const conflict = await findGlobalEmailConflict(tx, params.email);
  if (conflict) {
    return { error: "email_exists" as const, message: conflict.message };
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const [tenantRow] = await tx
    .select({ name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, params.tenantId))
    .limit(1);
  const [inviterRow] = await tx
    .select({ fullName: users.fullName })
    .from(users)
    .where(eq(users.id, params.actor.userId))
    .limit(1);

  const [inv] = await tx
    .insert(invitations)
    .values({
      tenantId: params.tenantId,
      email: params.email,
      role: "recruiter",
      tokenHash,
      metadata: {
        full_name: params.fullName,
        company_id: params.companyId,
        designation: params.designation ?? null,
        invite_date: params.inviteDate ?? null,
        auto_assign_drive_ids: params.autoAssignDriveIds,
      },
      expiresAt,
      invitedBy: params.actor.userId,
    })
    .returning();

  await recordTenantAudit(tx, {
    tenantId: params.tenantId,
    actor: params.actor,
    action: "recruiter.authorized",
    resourceType: "invitation",
    resourceId: inv!.id,
    newState: {
      email: params.email,
      companyId: params.companyId,
      inviteDate: params.inviteDate ?? null,
      autoAssignCount: params.autoAssignDriveIds.length,
    },
    requestId: params.requestId,
  });

  return {
    error: null,
    invitation: inv!,
    rawToken,
    companyName: params.companyName,
    collegeName: tenantRow?.name ?? "Your Institution",
    inviterName: inviterRow?.fullName ?? params.actor.email,
  };
}

export async function dispatchRecruiterInviteEmail(
  db: Pick<CampusBridgeDatabase, "insert">,
  env: Bindings,
  params: {
    tenantId: string;
    email: string;
    recruiterName: string;
    companyName: string;
    collegeName: string;
    inviterName: string;
    rawToken: string;
  }
) {
  const activationPath = `/activate?token=${params.rawToken}`;
  const emailPayload = buildRecruiterInviteEmail({
    collegeName: params.collegeName,
    companyName: params.companyName,
    recruiterName: params.recruiterName,
    inviterName: params.inviterName,
    activationUrl: buildPublicAppUrl(env, activationPath),
  });
  const emailDelivery = await sendTrackedEmail(db, env, {
    tenantId: params.tenantId,
    to: params.email,
    templateKey: "recruiter.authorized",
    ...emailPayload,
  });
  return { activationPath, emailDelivery };
}
