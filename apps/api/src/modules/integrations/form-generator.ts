import {
  branches,
  companies,
  driveEligibilityRules,
  driveGoogleFormLinks,
  drives,
  googleOauthConnections,
  googleSyncLogs,
  tenants,
  withTenantTx,
  type CampusBridgeDatabase,
} from "@campusbridge/db";
import type { ActorContext } from "@campusbridge/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Bindings } from "../../env.js";
import { recordTenantAudit } from "../audit/service.js";
import {
  GOOGLE_FORM_WRITE_SCOPE,
  createAndPopulateGoogleForm,
  getValidGoogleAccessToken,
} from "./google-client.js";

export interface DriveGoogleFormGenerationResult {
  generated: boolean;
  already_existed?: boolean;
  reason?: "not_found" | "google_not_connected" | "missing_forms_write_scope" | "google_api_error";
  message?: string;
  link_id?: string;
  form_id?: string;
  form_title?: string;
  responder_uri?: string | null;
}

/**
 * Best-effort generation of a real shareable Google Form for a placement drive.
 * Runs short DB transactions before and after the Google HTTP calls so network latency
 * or third-party failures never lock DB connections or roll back core drive creation.
 */
export async function ensureDriveGoogleForm(
  db: CampusBridgeDatabase,
  params: {
    env: Bindings;
    tenantId: string;
    actor: ActorContext;
    driveId: string;
    requestId?: string;
    forceRegenerate?: boolean;
  }
): Promise<DriveGoogleFormGenerationResult> {
  const prep = await withTenantTx(db, params.tenantId, async (tx) => {
    const [driveRow] = await tx
      .select({
        drive: drives,
        companyName: companies.name,
        tenantName: tenants.name,
      })
      .from(drives)
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .innerJoin(tenants, eq(drives.tenantId, tenants.id))
      .where(and(eq(drives.tenantId, params.tenantId), eq(drives.id, params.driveId)))
      .limit(1);

    if (!driveRow) {
      return { status: "not_found" as const };
    }

    const [existingActive] = await tx
      .select()
      .from(driveGoogleFormLinks)
      .where(
        and(
          eq(driveGoogleFormLinks.tenantId, params.tenantId),
          eq(driveGoogleFormLinks.driveId, params.driveId),
          eq(driveGoogleFormLinks.syncStatus, "active")
        )
      )
      .orderBy(desc(driveGoogleFormLinks.updatedAt))
      .limit(1);

    if (existingActive?.responderUri && !params.forceRegenerate) {
      return {
        status: "already_existed" as const,
        link: existingActive,
      };
    }

    const [conn] = await tx
      .select()
      .from(googleOauthConnections)
      .where(eq(googleOauthConnections.tenantId, params.tenantId))
      .limit(1);

    if (!conn || conn.status !== "active") {
      return {
        status: "google_not_connected" as const,
        existingUri: existingActive?.responderUri ?? null,
      };
    }

    if (!conn.scopes.includes(GOOGLE_FORM_WRITE_SCOPE)) {
      return {
        status: "missing_forms_write_scope" as const,
        existingUri: existingActive?.responderUri ?? null,
      };
    }

    const { accessToken } = await getValidGoogleAccessToken(tx, params.env, params.tenantId);

    const [rulesRow] = await tx
      .select()
      .from(driveEligibilityRules)
      .where(and(eq(driveEligibilityRules.tenantId, params.tenantId), eq(driveEligibilityRules.driveId, params.driveId)))
      .limit(1);

    const branchRows = await tx
      .select({ id: branches.id, code: branches.code, name: branches.name })
      .from(branches)
      .where(eq(branches.tenantId, params.tenantId));

    const allowedBranchIds = rulesRow?.allowedBranchIds ?? null;
    const filteredBranches =
      allowedBranchIds && allowedBranchIds.length > 0
        ? branchRows.filter((b) => allowedBranchIds.includes(b.id))
        : branchRows;
    const allowedDepartments = filteredBranches.map((b) => (b.name && b.name !== b.code ? `${b.code} — ${b.name}` : b.code));

    return {
      status: "ready" as const,
      accessToken,
      drive: driveRow.drive,
      companyName: driveRow.companyName,
      tenantName: driveRow.tenantName,
      allowedDepartments,
      requireResume: rulesRow?.requireResume ?? true,
    };
  });

  if (prep.status === "not_found") {
    return { generated: false, reason: "not_found", message: "Drive not found." };
  }
  if (prep.status === "already_existed") {
    return {
      generated: true,
      already_existed: true,
      link_id: prep.link.id,
      form_id: prep.link.formId,
      form_title: prep.link.formTitle,
      responder_uri: prep.link.responderUri,
    };
  }
  if (prep.status === "google_not_connected") {
    return {
      generated: false,
      reason: "google_not_connected",
      message: "Connect your TPO Google Workspace account to auto-generate a shareable Google Form.",
      responder_uri: prep.existingUri,
    };
  }
  if (prep.status === "missing_forms_write_scope") {
    return {
      generated: false,
      reason: "missing_forms_write_scope",
      message:
        "Reconnect your TPO Google Workspace account once to grant Google Form creation permission (forms.body).",
      responder_uri: prep.existingUri,
    };
  }

  const primaryWebOrigin = params.env.WEB_ORIGIN?.split(",")[0]?.trim() || "";
  const campusApplyUrl = primaryWebOrigin ? `${primaryWebOrigin.replace(/\/$/, "")}/apply/${prep.drive.id}` : "";

  const descriptionParts = [
    `${prep.companyName} — ${prep.drive.title} (${prep.tenantName})`,
    campusApplyUrl
      ? `1-Click Auto-Apply & Direct PDF/Photo File Upload on CampusSphere: ${campusApplyUrl}`
      : "Submit this Google Form manually OR sign in to CampusSphere for 1-Click Auto-Apply & Direct File Upload.",
  ];
  if (prep.drive.location) descriptionParts.push(`Location: ${prep.drive.location}`);
  if (prep.drive.ctcMax) descriptionParts.push(`CTC: INR ${prep.drive.ctcMax} LPA`);
  else if (prep.drive.stipendMonthly) descriptionParts.push(`Stipend: INR ${prep.drive.stipendMonthly}/month`);

  let createdForm;
  try {
    createdForm = await createAndPopulateGoogleForm({
      accessToken: prep.accessToken,
      title: `${prep.companyName} — ${prep.drive.title} (${prep.tenantName})`,
      description: descriptionParts.join("\n"),
      campusApplyUrl: campusApplyUrl || undefined,
      allowedDepartments: prep.allowedDepartments,
      requireResume: prep.requireResume,
      customFields: prep.drive.formSchema ?? [],
    });
  } catch (err) {
    return {
      generated: false,
      reason: "google_api_error",
      message: err instanceof Error ? err.message : "Google Forms API rejected form creation.",
    };
  }

  const saved = await withTenantTx(db, params.tenantId, async (tx) => {
    if (params.forceRegenerate) {
      await tx
        .update(driveGoogleFormLinks)
        .set({ syncStatus: "archived", updatedAt: new Date() })
        .where(
          and(
            eq(driveGoogleFormLinks.tenantId, params.tenantId),
            eq(driveGoogleFormLinks.driveId, params.driveId),
            eq(driveGoogleFormLinks.syncStatus, "active")
          )
        );
    }

    const [linkRow] = await tx
      .insert(driveGoogleFormLinks)
      .values({
        tenantId: params.tenantId,
        driveId: params.driveId,
        formId: createdForm.form_id,
        formTitle: createdForm.form_title,
        responderUri: createdForm.responder_uri,
        matchKey: "email",
        identityQuestionId: createdForm.identity_question_id,
        questionMappings: createdForm.question_mappings,
        autoConfirmExternal: false,
        syncStatus: "active",
        createdByUserId: params.actor.userId,
      })
      .returning();

    await tx.insert(googleSyncLogs).values({
      tenantId: params.tenantId,
      driveId: params.driveId,
      operationType: "form_generated",
      sourceRef: createdForm.form_id,
      targetRef: createdForm.responder_uri,
      actorUserId: params.actor.userId,
      summary: {
        form_title: createdForm.form_title,
        question_count: createdForm.question_mappings.length + (createdForm.identity_question_id ? 1 : 0),
      },
    });

    await recordTenantAudit(tx, {
      tenantId: params.tenantId,
      actor: params.actor,
      action: "integrations.drive_google_form_generated",
      resourceType: "drive",
      resourceId: params.driveId,
      newState: {
        form_id: createdForm.form_id,
        responder_uri: createdForm.responder_uri,
      },
      requestId: params.requestId,
    });

    return linkRow!;
  });

  return {
    generated: true,
    already_existed: false,
    link_id: saved.id,
    form_id: saved.formId,
    form_title: saved.formTitle,
    responder_uri: saved.responderUri,
  };
}
