import {
  applications,
  applicationStageHistory,
  batches,
  branches,
  companies,
  departments,
  driveEligibilityRules,
  driveGoogleFormLinks,
  driveGoogleSheetDestinations,
  driveStages,
  driveStudentEligibility,
  drives,
  eligibilityOverrides,
  googleOauthConnections,
  googleSyncLogs,
  googleWorkspaceWorkbooks,
  googleFormResponseReceipts,
  studentAcademicRecords,
  studentProfiles,
  tenantMemberships,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  DriveReconcileRequestSchema,
  GoogleFormLinkCreateSchema,
  GoogleSheetExportDriveSchema,
  GoogleSheetImportPreviewSchema,
  SheetCombineRequestSchema,
  evaluateStudentEligibility,
} from "@campusbridge/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { generateInitialPassword, hashPassword } from "../../lib/crypto.js";
import { findGlobalEmailConflict } from "../../lib/email-uniqueness.js";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { combineSheetRows, reconcileDriveWithCompanySheet, type DriveReconcileCandidate, type RosterEnrichmentRecord } from "./combine.js";
import { encryptTenantSecret, signOAuthState, verifyOAuthState } from "./crypto.js";
import { ensureDriveGoogleForm } from "./form-generator.js";
import {
  GOOGLE_FORM_WRITE_SCOPE,
  buildGoogleOAuthUrl,
  addSpreadsheetTab,
  createAndPopulateSpreadsheet,
  exchangeGoogleAuthCode,
  fetchGoogleFormResponses,
  fetchGoogleFormSchema,
  fetchGoogleUserEmail,
  fetchSpreadsheetInfo,
  fetchSpreadsheetRows,
  getTokenMasterKey,
  getValidGoogleAccessToken,
  parseGoogleFormId,
  parseGoogleSpreadsheetId,
  replaceSpreadsheetTab,
} from "./google-client.js";

export const integrationsRouter = new Hono<AppEnv>();

function resolveReturnOrigin(c: { req: { header: (k: string) => string | undefined }; env: { WEB_ORIGIN?: string } }): string {
  const reqOrigin = c.req.header("Origin");
  const allowed = (c.env.WEB_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && !s.includes("*"));
  if (reqOrigin && allowed.includes(reqOrigin)) return reqOrigin;
  return allowed[0] ?? "http://localhost:5173";
}

function buildCallbackUrl(c: { req: { url: string } }): string {
  const u = new URL(c.req.url);
  return `${u.origin}/api/v1/integrations/google/callback`;
}

export function safeDriveTabName(companyName: string, driveTitle: string, requestedName?: string): string {
  const raw = requestedName && requestedName !== "Applicants" ? requestedName : `${companyName} - ${driveTitle}`;
  const cleaned = raw.replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").trim();
  return (cleaned || "Drive Applicants").slice(0, 95);
}

export function uniqueDriveTabName(baseName: string, existingNames: string[]): string {
  const names = new Set(existingNames.map((name) => name.toLocaleLowerCase()));
  if (!names.has(baseName.toLocaleLowerCase())) return baseName;
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${baseName.slice(0, 90)} (${suffix})`;
    if (!names.has(candidate.toLocaleLowerCase())) return candidate;
  }
  throw new Error("Unable to allocate a unique Google Sheet tab name.");
}

// Public browser OAuth callback from Google (authenticated via HMAC-signed state, never unverified header)
integrationsRouter.get("/google/callback", async (c) => {
  const code = c.req.query("code");
  const stateParam = c.req.query("state");
  const oauthErr = c.req.query("error");
  const fallbackOrigin = resolveReturnOrigin(c);

  if (oauthErr) {
    return c.redirect(`${fallbackOrigin}/tpo/integrations?google_error=${encodeURIComponent(oauthErr)}`);
  }
  if (!code || !stateParam || !c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET || !c.env.AUTH_SECRET) {
    return c.redirect(`${fallbackOrigin}/tpo/integrations?google_error=missing_oauth_config`);
  }

  const state = await verifyOAuthState(stateParam, c.env.AUTH_SECRET);
  if (!state) {
    return c.redirect(`${fallbackOrigin}/tpo/integrations?google_error=invalid_or_expired_state`);
  }

  const returnOrigin = state.return_origin || fallbackOrigin;
  const db = c.get("db");

  try {
    // Re-verify actor still holds active TPO membership in state.tenant_id
    const [membership] = await db
      .select({ id: tenantMemberships.id })
      .from(tenantMemberships)
      .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
      .where(
        and(
          eq(tenantMemberships.tenantId, state.tenant_id),
          eq(tenantMemberships.userId, state.user_id),
          eq(tenantMemberships.role, "tpo"),
          eq(tenantMemberships.status, "active"),
          eq(tenants.status, "active")
        )
      )
      .limit(1);

    if (!membership) {
      return c.redirect(`${returnOrigin}/tpo/integrations?google_error=forbidden`);
    }

    const tokenData = await exchangeGoogleAuthCode({
      code,
      clientId: c.env.GOOGLE_CLIENT_ID,
      clientSecret: c.env.GOOGLE_CLIENT_SECRET,
      redirectUri: buildCallbackUrl(c),
    });

    const googleEmail = await fetchGoogleUserEmail(tokenData.access_token);
    const masterKey = getTokenMasterKey(c.env);
    const encryptedAccessToken = await encryptTenantSecret(tokenData.access_token, masterKey, state.tenant_id);
    const encryptedRefreshToken = tokenData.refresh_token
      ? await encryptTenantSecret(tokenData.refresh_token, masterKey, state.tenant_id)
      : null;

    const expiresAt = new Date(Date.now() + (tokenData.expires_in || 3600) * 1000);
    const scopes = tokenData.scope ? tokenData.scope.split(" ").filter(Boolean) : [];

    await withTenantTx(db, state.tenant_id, async (tx) => {
      const [existing] = await tx
        .select({ id: googleOauthConnections.id, encryptedRefreshToken: googleOauthConnections.encryptedRefreshToken })
        .from(googleOauthConnections)
        .where(eq(googleOauthConnections.tenantId, state.tenant_id))
        .limit(1);

      if (existing) {
        await tx
          .update(googleOauthConnections)
          .set({
            connectedByUserId: state.user_id,
            googleEmail,
            scopes,
            encryptedAccessToken,
            encryptedRefreshToken: encryptedRefreshToken ?? existing.encryptedRefreshToken,
            tokenExpiresAt: expiresAt,
            status: "active",
            lastError: null,
            updatedAt: new Date(),
          })
          .where(and(eq(googleOauthConnections.tenantId, state.tenant_id), eq(googleOauthConnections.id, existing.id)));
      } else {
        await tx.insert(googleOauthConnections).values({
          tenantId: state.tenant_id,
          connectedByUserId: state.user_id,
          googleEmail,
          scopes,
          encryptedAccessToken,
          encryptedRefreshToken,
          tokenExpiresAt: expiresAt,
          status: "active",
        });
      }

      await recordTenantAudit(tx, {
        tenantId: state.tenant_id,
        actor: {
          userId: state.user_id,
          email: googleEmail,
          role: "tpo",
          tenantId: state.tenant_id,
          membershipId: membership.id,
          isPrimaryOwner: false,
        },
        action: "google.connected",
        resourceType: "google_oauth_connection",
        newState: { googleEmail },
        requestId: c.get("requestId"),
      });
    });

    return c.redirect(`${returnOrigin}/tpo/integrations?google=connected`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "oauth_failed";
    return c.redirect(`${returnOrigin}/tpo/integrations?google_error=${encodeURIComponent(msg.slice(0, 120))}`);
  }
});

// All remaining integration endpoints require verified TPO session & `google:manage` permission
integrationsRouter.use("/*", requireAuth, requirePermission("google:manage"));

integrationsRouter.get("/drives/:driveId/sheet-destination", async (c) => {
  const actor = c.get("actor")!;
  const driveId = c.req.param("driveId");
  const db = c.get("db");
  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [destination] = await tx
      .select()
      .from(driveGoogleSheetDestinations)
      .where(and(
        eq(driveGoogleSheetDestinations.tenantId, actor.tenantId!),
        eq(driveGoogleSheetDestinations.driveId, driveId)
      ))
      .limit(1);
    if (!destination) return null;
    const [workbook] = await tx
      .select()
      .from(googleWorkspaceWorkbooks)
      .where(and(
        eq(googleWorkspaceWorkbooks.tenantId, actor.tenantId!),
        eq(googleWorkspaceWorkbooks.id, destination.workbookId)
      ))
      .limit(1);
    if (!workbook) return null;
    return {
      spreadsheet_id: workbook.spreadsheetId,
      spreadsheet_url: workbook.spreadsheetUrl,
      workbook_title: workbook.title,
      tab_name: destination.tabName,
      last_exported_at: destination.lastExportedAt,
      last_exported_row_count: destination.lastExportedRowCount,
    };
  });
  return c.json({ data: result });
});

integrationsRouter.post("/drives/:driveId/generate-google-form", async (c) => {
  const driveId = c.req.param("driveId");
  const raw = await c.req.json().catch(() => ({}));
  const forceRegenerate = Boolean(
    raw && typeof raw === "object" && "force_regenerate" in raw && (raw as { force_regenerate?: unknown }).force_regenerate === true
  );
  const actor = c.get("actor")!;
  const db = c.get("db");

  const result = await ensureDriveGoogleForm(db, {
    env: c.env,
    tenantId: actor.tenantId!,
    actor,
    driveId,
    requestId: c.get("requestId"),
    forceRegenerate,
  });

  if (!result.generated) {
    const status =
      result.reason === "not_found"
        ? 404
        : result.reason === "google_not_connected" || result.reason === "missing_forms_write_scope"
          ? 409
          : 400;
    const code =
      result.reason === "not_found"
        ? API_ERROR_CODES.NOT_FOUND
        : result.reason === "google_not_connected" || result.reason === "missing_forms_write_scope"
          ? API_ERROR_CODES.CONFLICT
          : API_ERROR_CODES.VALIDATION_ERROR;
    return jsonError(c, status, code, result.message ?? "Unable to generate Google Form.");
  }

  return c.json({ data: result }, result.already_existed ? 200 : 201);
});

integrationsRouter.get("/drives/:driveId/form-responses", async (c) => {
  const driveId = c.req.param("driveId");
  const actor = c.get("actor")!;
  const db = c.get("db");

  const prep = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const links = await tx
      .select()
      .from(driveGoogleFormLinks)
      .where(
        and(
          eq(driveGoogleFormLinks.tenantId, actor.tenantId!),
          eq(driveGoogleFormLinks.driveId, driveId),
          eq(driveGoogleFormLinks.syncStatus, "active")
        )
      )
      .orderBy(desc(driveGoogleFormLinks.updatedAt));

    if (links.length === 0) {
      return { links: [], accessToken: null, receipts: [], roster: [], apps: [] };
    }

    let accessToken: string | null = null;
    try {
      const tokenRes = await getValidGoogleAccessToken(tx, c.env, actor.tenantId!);
      accessToken = tokenRes.accessToken;
    } catch {
      accessToken = null;
    }

    const linkIds = links.map((l) => l.id);
    const receipts = await tx
      .select()
      .from(googleFormResponseReceipts)
      .where(
        and(
          eq(googleFormResponseReceipts.tenantId, actor.tenantId!),
          inArray(googleFormResponseReceipts.formLinkId, linkIds)
        )
      );

    const roster = await tx
      .select({
        profile: studentProfiles,
        academics: studentAcademicRecords,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        departmentCode: departments.code,
        branchCode: branches.code,
        batchLabel: batches.label,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
      .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
      .leftJoin(branches, eq(studentProfiles.branchId, branches.id))
      .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
      .where(eq(studentProfiles.tenantId, actor.tenantId!));

    const apps = await tx
      .select({
        id: applications.id,
        studentId: applications.studentId,
        status: applications.status,
      })
      .from(applications)
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.driveId, driveId)));

    return { links, accessToken, receipts, roster, apps };
  });

  if (prep.links.length === 0) {
    return c.json({ data: { links: [], responses: [], live_error: null } });
  }

  const byEmail = new Map(prep.roster.map((r) => [r.email.toLowerCase(), r]));
  const byRoll = new Map(prep.roster.map((r) => [r.profile.rollNumber.toUpperCase(), r]));
  const appByStudentId = new Map(prep.apps.map((a) => [a.studentId, a]));
  const receiptByKey = new Map(prep.receipts.map((r) => [`${r.formLinkId}:${r.responseId}`, r]));

  interface FormResponseView {
    response_id: string;
    form_link_id: string;
    form_title: string;
    submitted_at: string;
    respondent_email: string | null;
    identity_value: string | null;
    roll_number: string;
    full_name: string;
    department: string;
    cgpa: string;
    phone: string;
    resume_url: string | null;
    photo_url: string | null;
    processing_status: string;
    application_id: string | null;
    application_status: string | null;
    student_id: string | null;
    answers: Record<string, string>;
  }

  const responses: FormResponseView[] = [];
  let liveError: string | null = null;

  if (prep.accessToken) {
    for (const link of prep.links) {
      try {
        const [schema, rawResponses] = (await Promise.all([
          fetchGoogleFormSchema(prep.accessToken, link.formId).catch(() => null),
          fetchGoogleFormResponses(prep.accessToken, link.formId, null),
        ])) as [
          Awaited<ReturnType<typeof fetchGoogleFormSchema>> | null,
          Awaited<ReturnType<typeof fetchGoogleFormResponses>>,
        ];
        const titleByQuestionId = new Map<string, string>();
        for (const q of schema?.questions ?? []) {
          titleByQuestionId.set(q.question_id, q.title);
        }
        for (const m of link.questionMappings) {
          if (!titleByQuestionId.has(m.questionId)) titleByQuestionId.set(m.questionId, m.label);
        }

        for (const resp of rawResponses) {
          const rawKey = link.identityQuestionId
            ? resp.answers_by_question_id[link.identityQuestionId]
            : resp.respondent_email;
          const normalized =
            link.matchKey === "roll_number"
              ? (rawKey ?? "").trim().toUpperCase()
              : (rawKey ?? resp.respondent_email ?? "").trim().toLowerCase();
          const matchedStudent =
            link.matchKey === "roll_number" ? byRoll.get(normalized) : byEmail.get(normalized);
          const matchedApp = matchedStudent ? appByStudentId.get(matchedStudent.profile.id) ?? null : null;
          const receipt = receiptByKey.get(`${link.id}:${resp.response_id}`) ?? null;

          const labeledAnswers: Record<string, string> = {};
          let parsedRoll = "";
          let parsedName = "";
          let parsedDept = "";
          let parsedCgpa = "";
          let parsedPhone = "";
          let parsedResumeUrl = "";
          let parsedPhotoUrl = "";

          for (const [qId, val] of Object.entries(resp.answers_by_question_id)) {
            const label = titleByQuestionId.get(qId) ?? qId;
            labeledAnswers[label] = val;
            if (!parsedRoll && /roll/i.test(label)) parsedRoll = val;
            else if (!parsedName && /\bfull name\b|\bname\b/i.test(label) && !/company/i.test(label)) parsedName = val;
            else if (!parsedDept && /dept|department|branch/i.test(label)) parsedDept = val;
            else if (!parsedCgpa && /cgpa|gpa|percentage/i.test(label)) parsedCgpa = val;
            else if (!parsedPhone && /phone|mobile|contact/i.test(label)) parsedPhone = val;
            else if (!parsedResumeUrl && /resume|cv/i.test(label)) parsedResumeUrl = val;
            else if (!parsedPhotoUrl && /photo|picture|image|avatar/i.test(label)) parsedPhotoUrl = val;
          }

          responses.push({
            response_id: resp.response_id,
            form_link_id: link.id,
            form_title: link.formTitle,
            submitted_at: resp.last_submitted_time,
            respondent_email: resp.respondent_email ?? null,
            identity_value: rawKey ?? resp.respondent_email ?? null,
            roll_number: matchedStudent?.profile.rollNumber ?? (parsedRoll || "—"),
            full_name: matchedStudent?.fullName ?? (parsedName || resp.respondent_email || "Google Form Respondent"),
            department: matchedStudent?.departmentCode ?? matchedStudent?.branchCode ?? (parsedDept || "—"),
            cgpa: matchedStudent?.academics?.currentCgpa ?? (parsedCgpa || ""),
            phone: matchedStudent?.phone ?? (parsedPhone || ""),
            resume_url: parsedResumeUrl || null,
            photo_url: parsedPhotoUrl || null,
            processing_status:
              receipt?.processingStatus ?? (matchedApp ? "processed" : matchedStudent ? "pending_sync" : "unmatched"),
            application_id: receipt?.applicationId ?? matchedApp?.id ?? null,
            application_status: matchedApp?.status ?? null,
            student_id: matchedStudent?.profile.id ?? null,
            answers: labeledAnswers,
          });
        }
      } catch (err) {
        liveError = err instanceof Error ? err.message : "Unable to load live Google Form responses.";
      }
    }
  } else {
    liveError = "Connect Google Workspace to view live Google Form responses.";
  }

  responses.sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at));

  return c.json({
    data: {
      links: prep.links.map((l) => ({
        id: l.id,
        formId: l.formId,
        formTitle: l.formTitle,
        responderUri: l.responderUri,
        lastSyncedAt: l.lastSyncedAt,
      })),
      responses,
      live_error: liveError,
    },
  });
});

integrationsRouter.get("/google/status", async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const oauthConfigured = Boolean(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET);

  const data = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [conn] = await tx
      .select({
        id: googleOauthConnections.id,
        googleEmail: googleOauthConnections.googleEmail,
        status: googleOauthConnections.status,
        scopes: googleOauthConnections.scopes,
        lastError: googleOauthConnections.lastError,
        updatedAt: googleOauthConnections.updatedAt,
      })
      .from(googleOauthConnections)
      .where(eq(googleOauthConnections.tenantId, actor.tenantId!))
      .limit(1);

    const formLinks = await tx
      .select({
        id: driveGoogleFormLinks.id,
        driveId: driveGoogleFormLinks.driveId,
        driveTitle: drives.title,
        formId: driveGoogleFormLinks.formId,
        formTitle: driveGoogleFormLinks.formTitle,
        responderUri: driveGoogleFormLinks.responderUri,
        matchKey: driveGoogleFormLinks.matchKey,
        syncStatus: driveGoogleFormLinks.syncStatus,
        lastSyncedAt: driveGoogleFormLinks.lastSyncedAt,
        lastSyncError: driveGoogleFormLinks.lastSyncError,
      })
      .from(driveGoogleFormLinks)
      .innerJoin(drives, eq(driveGoogleFormLinks.driveId, drives.id))
      .where(and(eq(driveGoogleFormLinks.tenantId, actor.tenantId!), eq(driveGoogleFormLinks.syncStatus, "active")))
      .orderBy(desc(driveGoogleFormLinks.updatedAt));

    const logs = await tx
      .select()
      .from(googleSyncLogs)
      .where(eq(googleSyncLogs.tenantId, actor.tenantId!))
      .orderBy(desc(googleSyncLogs.createdAt))
      .limit(15);

    const activeConnection = conn && conn.status !== "disconnected" ? conn : null;
    const canGenerateForms = Boolean(
      activeConnection &&
        activeConnection.status === "active" &&
        activeConnection.scopes.includes(GOOGLE_FORM_WRITE_SCOPE)
    );

    return {
      oauth_configured: oauthConfigured,
      callback_url: buildCallbackUrl(c),
      can_generate_forms: canGenerateForms,
      connection: activeConnection,
      form_links: formLinks,
      recent_logs: logs,
    };
  });

  return c.json({ data });
});

integrationsRouter.get("/google/connect-url", async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET || !c.env.AUTH_SECRET) {
    return jsonError(
      c,
      503,
      API_ERROR_CODES.VALIDATION_ERROR,
      "Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured on the server yet."
    );
  }
  const actor = c.get("actor")!;
  const state = await signOAuthState(
    {
      tenant_id: actor.tenantId!,
      user_id: actor.userId,
      return_origin: resolveReturnOrigin(c),
      exp: Date.now() + 10 * 60 * 1000,
    },
    c.env.AUTH_SECRET
  );

  const authUrl = buildGoogleOAuthUrl({
    clientId: c.env.GOOGLE_CLIENT_ID,
    redirectUri: buildCallbackUrl(c),
    state,
  });

  return c.json({ data: { auth_url: authUrl } });
});

integrationsRouter.post("/google/disconnect", async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");

  await withTenantTx(db, actor.tenantId!, async (tx) => {
    await tx
      .delete(googleOauthConnections)
      .where(eq(googleOauthConnections.tenantId, actor.tenantId!));

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "google.disconnected",
      resourceType: "google_oauth_connection",
      requestId: c.get("requestId"),
    });
  });

  return c.json({ data: { disconnected: true } });
});

integrationsRouter.get("/google/spreadsheets/:spreadsheetId", async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const spreadsheetParam = c.req.param("spreadsheetId");

  try {
    const info = await withTenantTx(db, actor.tenantId!, async (tx) => {
      const { accessToken } = await getValidGoogleAccessToken(tx, c.env, actor.tenantId!);
      const meta = await fetchSpreadsheetInfo(accessToken, spreadsheetParam);
      const firstTab = meta.tabs[0] ?? "Sheet1";
      const sampleRows = await fetchSpreadsheetRows(accessToken, meta.spreadsheet_id, `${firstTab}!A1:Z20`);
      return { ...meta, sample_rows: sampleRows };
    });
    return c.json({ data: info });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to inspect spreadsheet.";
    const status = msg === "GOOGLE_NOT_CONNECTED" || msg === "GOOGLE_NEEDS_REAUTH" ? 409 : 400;
    return jsonError(c, status, API_ERROR_CODES.VALIDATION_ERROR, msg);
  }
});

integrationsRouter.post("/sheets/combine", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = SheetCombineRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid sheet combine request.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  try {
    const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
      let leftRows = input.left_rows ?? [];
      let rightRows = input.right_rows ?? [];
      let googleToken: string | null = null;

      if (input.left_google_sheet || input.right_google_sheet || input.push_to_google_title) {
        const tokenRes = await getValidGoogleAccessToken(tx, c.env, actor.tenantId!);
        googleToken = tokenRes.accessToken;
      }

      if (input.left_google_sheet && googleToken) {
        leftRows = await fetchSpreadsheetRows(
          googleToken,
          input.left_google_sheet.spreadsheet_id,
          input.left_google_sheet.range
        );
      }
      if (input.right_google_sheet && googleToken) {
        rightRows = await fetchSpreadsheetRows(
          googleToken,
          input.right_google_sheet.spreadsheet_id,
          input.right_google_sheet.range
        );
      }

      let rosterByEmail: Map<string, RosterEnrichmentRecord> | undefined;
      let rosterByRoll: Map<string, RosterEnrichmentRecord> | undefined;

      if (input.enrich_from_roster) {
        const roster = await tx
          .select({
            rollNumber: studentProfiles.rollNumber,
            fullName: users.fullName,
            email: users.email,
            departmentCode: departments.code,
            batchLabel: batches.label,
            currentCgpa: studentAcademicRecords.currentCgpa,
            activeBacklogs: studentAcademicRecords.activeBacklogs,
            placementStatus: studentProfiles.placementStatus,
            primaryResumeFileId: studentProfiles.primaryResumeFileId,
          })
          .from(studentProfiles)
          .innerJoin(users, eq(studentProfiles.userId, users.id))
          .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
          .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
          .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
          .where(eq(studentProfiles.tenantId, actor.tenantId!));

        rosterByEmail = new Map();
        rosterByRoll = new Map();
        for (const r of roster) {
          const item: RosterEnrichmentRecord = {
            rollNumber: r.rollNumber,
            fullName: r.fullName,
            email: r.email,
            departmentCode: r.departmentCode,
            batchLabel: r.batchLabel,
            currentCgpa: r.currentCgpa,
            activeBacklogs: r.activeBacklogs,
            placementStatus: r.placementStatus,
            hasResume: Boolean(r.primaryResumeFileId),
          };
          rosterByEmail.set(r.email.toLowerCase(), item);
          rosterByRoll.set(r.rollNumber.toUpperCase(), item);
        }
      }

      const combined = combineSheetRows({
        leftLabel: input.left_label,
        rightLabel: input.right_label,
        leftRows,
        rightRows,
        matchOn: input.match_on,
        leftKeyColumn: input.left_key_column,
        rightKeyColumn: input.right_key_column,
        joinType: input.join_type,
        rosterByEmail,
        rosterByRoll,
      });

      let pushedSheet: { spreadsheet_id: string; spreadsheet_url: string } | null = null;
      if (input.push_to_google_title && googleToken) {
        const matrixRows = combined.rows.map((row) => combined.headers.map((h) => row[h] ?? ""));
        pushedSheet = await createAndPopulateSpreadsheet({
          accessToken: googleToken,
          title: input.push_to_google_title,
          tabName: "Combined Results",
          headers: combined.headers,
          rows: matrixRows,
        });
      }

      await tx.insert(googleSyncLogs).values({
        tenantId: actor.tenantId!,
        operationType: "sheet_combine",
        sourceRef: `${input.left_label} + ${input.right_label}`,
        targetRef: pushedSheet?.spreadsheet_url ?? "CSV/Preview",
        matchedCount: combined.stats.matched_count,
        createdCount: combined.stats.combined_count,
        summary: combined.stats,
        actorUserId: actor.userId,
      });

      await recordTenantAudit(tx, {
        tenantId: actor.tenantId!,
        actor,
        action: "integrations.sheets_combined",
        resourceType: "google_sync_log",
        newState: {
          ...combined.stats,
          pushedToGoogle: Boolean(pushedSheet),
        },
        requestId: c.get("requestId"),
      });

      return { ...combined, pushed_sheet: pushedSheet };
    });

    return c.json({ data: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Sheet combine failed.";
    return jsonError(c, 400, API_ERROR_CODES.VALIDATION_ERROR, msg);
  }
});

integrationsRouter.post("/sheets/import-students", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = GoogleSheetImportPreviewSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid sheet import payload.", parsed.error.flatten());
  }

  const dryRun = c.req.query("dry_run") !== "false";
  const actor = c.get("actor")!;
  const db = c.get("db");
  const { spreadsheet_id, range, mapping } = parsed.data;

  try {
    const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
      const { accessToken } = await getValidGoogleAccessToken(tx, c.env, actor.tenantId!);
      const sheetId = parseGoogleSpreadsheetId(spreadsheet_id);
      const rawRows = await fetchSpreadsheetRows(accessToken, sheetId, range);

      const deptRows = await tx.select().from(departments).where(eq(departments.tenantId, actor.tenantId!));
      const branchRows = await tx.select().from(branches).where(eq(branches.tenantId, actor.tenantId!));
      const batchRows = await tx.select().from(batches).where(eq(batches.tenantId, actor.tenantId!));

      const deptByCode = new Map(deptRows.map((d) => [d.code.toUpperCase(), d]));
      const branchByDept = new Map(branchRows.map((b) => [b.departmentId, b.id]));
      const batchByYear = new Map(batchRows.map((b) => [b.graduationYear, b.id]));

      const seenEmails = new Set<string>();
      const results: Array<{
        roll_number: string;
        full_name?: string;
        email: string;
        initial_password?: string;
        status: "valid" | "created" | "skipped";
        reason?: string;
      }> = [];

      for (const r of rawRows) {
        const roll = (r[mapping.roll_number] ?? "").trim();
        const fullName = (r[mapping.full_name] ?? "").trim();
        const email = (r[mapping.email] ?? "").trim().toLowerCase();
        const deptCode = (r[mapping.department_code] ?? "").trim().toUpperCase();
        const gradYear = Number.parseInt((r[mapping.graduation_year] ?? "").trim(), 10);
        const cgpa = mapping.current_cgpa ? Number.parseFloat(r[mapping.current_cgpa] || "0") || 0 : 0;
        const backlogs = mapping.active_backlogs ? Number.parseInt(r[mapping.active_backlogs] || "0", 10) || 0 : 0;

        if (!roll || !fullName || !email || !deptCode || !Number.isInteger(gradYear)) {
          results.push({ roll_number: roll || "?", email: email || "?", status: "skipped", reason: "Missing required column value" });
          continue;
        }
        const dept = deptByCode.get(deptCode);
        const batchId = batchByYear.get(gradYear);
        if (!dept || !batchId) {
          results.push({
            roll_number: roll,
            email,
            status: "skipped",
            reason: !dept ? `Unknown department '${deptCode}'` : `Unknown batch graduation year ${gradYear}`,
          });
          continue;
        }
        if (seenEmails.has(email)) {
          results.push({ roll_number: roll, email, status: "skipped", reason: "Duplicate email in sheet" });
          continue;
        }
        const [existingRoll] = await tx
          .select({ id: studentProfiles.id })
          .from(studentProfiles)
          .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.rollNumber, roll)))
          .limit(1);
        if (existingRoll) {
          results.push({ roll_number: roll, email, status: "skipped", reason: "Duplicate roll number" });
          continue;
        }
        const conflict = await findGlobalEmailConflict(tx, email);
        if (conflict) {
          results.push({ roll_number: roll, email, status: "skipped", reason: conflict.message });
          continue;
        }
        seenEmails.add(email);

        if (dryRun) {
          results.push({ roll_number: roll, email, status: "valid" });
          continue;
        }

        let branchId = branchByDept.get(dept.id);
        if (!branchId) {
          const [newBranch] = await tx
            .insert(branches)
            .values({ tenantId: actor.tenantId!, departmentId: dept.id, code: dept.code, name: dept.name, degreeType: "BTech" })
            .returning({ id: branches.id });
          branchId = newBranch!.id;
          branchByDept.set(dept.id, branchId);
        }

        const rowInitialPassword = generateInitialPassword();
        const rowPasswordHash = await hashPassword(rowInitialPassword);
        const [newUser] = await tx
          .insert(users)
          .values({ email, passwordHash: rowPasswordHash, fullName, status: "active" })
          .returning({ id: users.id });
        await tx.insert(tenantMemberships).values({ tenantId: actor.tenantId!, userId: newUser!.id, role: "student", isPrimaryOwner: false });
        const [profile] = await tx
          .insert(studentProfiles)
          .values({
            tenantId: actor.tenantId!,
            userId: newUser!.id,
            rollNumber: roll,
            departmentId: dept.id,
            branchId,
            batchId,
          })
          .returning({ id: studentProfiles.id });
        await tx.insert(studentAcademicRecords).values({
          studentId: profile!.id,
          tenantId: actor.tenantId!,
          currentCgpa: Math.min(10, Math.max(0, cgpa)).toFixed(2),
          activeBacklogs: Math.max(0, backlogs),
          totalBacklogs: Math.max(0, backlogs),
          verifiedBy: actor.userId,
        });
        results.push({
          roll_number: roll,
          full_name: fullName,
          email,
          initial_password: rowInitialPassword,
          status: "created",
        });
      }

      const validOrCreated = results.filter((x) => x.status === "created" || x.status === "valid").length;
      const skippedCount = results.filter((x) => x.status === "skipped").length;

      if (!dryRun) {
        await tx.insert(googleSyncLogs).values({
          tenantId: actor.tenantId!,
          operationType: "sheet_import",
          sourceRef: `${sheetId}!${range}`,
          createdCount: validOrCreated,
          skippedCount,
          summary: { rowCount: rawRows.length },
          actorUserId: actor.userId,
        });
      }

      return { dry_run: dryRun, created_or_valid_count: validOrCreated, skipped_count: skippedCount, results };
    });

    return c.json({ data: outcome });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to import from Google Sheet.";
    return jsonError(c, 400, API_ERROR_CODES.VALIDATION_ERROR, msg);
  }
});

integrationsRouter.post("/drives/:driveId/reconcile", async (c) => {
  const driveId = c.req.param("driveId");
  const raw = await c.req.json().catch(() => null);
  const parsed = DriveReconcileRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid drive reconciliation request.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;
  if (!input.company_google_sheet && (!input.company_rows || input.company_rows.length === 0)) {
    return jsonError(
      c,
      422,
      API_ERROR_CODES.VALIDATION_ERROR,
      "Upload a Company Sheet CSV or provide a connected Google Sheet to reconcile."
    );
  }

  try {
    const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
      const [driveRow] = await tx
        .select({ drive: drives, companyName: companies.name })
        .from(drives)
        .innerJoin(companies, eq(drives.companyId, companies.id))
        .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
        .limit(1);

      if (!driveRow) return { error: "not_found" as const };

      let targetStage: typeof driveStages.$inferSelect | null = null;
      if (input.apply_actions?.advance_stage_id) {
        const [st] = await tx
          .select()
          .from(driveStages)
          .where(
            and(
              eq(driveStages.tenantId, actor.tenantId!),
              eq(driveStages.driveId, driveId),
              eq(driveStages.id, input.apply_actions.advance_stage_id)
            )
          )
          .limit(1);
        if (!st) return { error: "stage_not_found" as const };
        targetStage = st;
      }

      let companyRows = input.company_rows ?? [];
      let googleToken: string | null = null;
      if (input.company_google_sheet || input.push_to_google_title) {
        const tokenRes = await getValidGoogleAccessToken(tx, c.env, actor.tenantId!);
        googleToken = tokenRes.accessToken;
      }
      if (input.company_google_sheet && googleToken) {
        companyRows = await fetchSpreadsheetRows(
          googleToken,
          input.company_google_sheet.spreadsheet_id,
          input.company_google_sheet.range
        );
      }

      const stageRows = await tx
        .select()
        .from(driveStages)
        .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, driveId)));
      const stageMap = new Map(stageRows.map((s) => [s.id, s.stageName]));

      const eligRows = await tx
        .select()
        .from(driveStudentEligibility)
        .where(and(eq(driveStudentEligibility.tenantId, actor.tenantId!), eq(driveStudentEligibility.driveId, driveId)));
      const eligMap = new Map(eligRows.map((e) => [e.studentId, e.isEligible]));

      const appRows = await tx
        .select({
          app: applications,
          profile: studentProfiles,
          fullName: users.fullName,
          email: users.email,
          deptCode: departments.code,
          batchLabel: batches.label,
          cgpa: studentAcademicRecords.currentCgpa,
          backlogs: studentAcademicRecords.activeBacklogs,
        })
        .from(applications)
        .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
        .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
        .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
        .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.driveId, driveId)));

      const candidateMap = new Map<string, DriveReconcileCandidate>();
      for (const r of appRows) {
        candidateMap.set(r.profile.id, {
          studentId: r.profile.id,
          applicationId: r.app.id,
          rollNumber: r.profile.rollNumber,
          fullName: r.fullName,
          email: r.email,
          departmentCode: r.deptCode,
          batchLabel: r.batchLabel,
          cgpa: r.cgpa,
          activeBacklogs: r.backlogs,
          placementStatus: r.profile.placementStatus,
          hasResume: Boolean(r.profile.primaryResumeFileId),
          applied: true,
          applicationStatus: r.app.status,
          currentStageName: r.app.currentStageId ? (stageMap.get(r.app.currentStageId) ?? null) : null,
          externalConfirmed: Boolean(r.app.externalConfirmedAt),
          isEligibleInDrive: eligMap.get(r.profile.id) ?? true,
          customAnswers: r.app.customAnswers,
        });
      }

      const fullRoster = await tx
        .select({
          profile: studentProfiles,
          fullName: users.fullName,
          email: users.email,
          deptCode: departments.code,
          batchLabel: batches.label,
          cgpa: studentAcademicRecords.currentCgpa,
          backlogs: studentAcademicRecords.activeBacklogs,
        })
        .from(studentProfiles)
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
        .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
        .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
        .where(eq(studentProfiles.tenantId, actor.tenantId!));

      const rosterByEmail = new Map<string, RosterEnrichmentRecord>();
      const rosterByRoll = new Map<string, RosterEnrichmentRecord>();
      for (const r of fullRoster) {
        const rec: RosterEnrichmentRecord = {
          rollNumber: r.profile.rollNumber,
          fullName: r.fullName,
          email: r.email,
          departmentCode: r.deptCode,
          batchLabel: r.batchLabel,
          currentCgpa: r.cgpa,
          activeBacklogs: r.backlogs,
          placementStatus: r.profile.placementStatus,
          hasResume: Boolean(r.profile.primaryResumeFileId),
        };
        rosterByEmail.set(r.email.toLowerCase(), rec);
        rosterByRoll.set(r.profile.rollNumber.toUpperCase(), rec);

        if (input.drive_scope === "eligible_and_applicants" && !candidateMap.has(r.profile.id) && eligMap.get(r.profile.id) === true) {
          candidateMap.set(r.profile.id, {
            studentId: r.profile.id,
            applicationId: null,
            rollNumber: r.profile.rollNumber,
            fullName: r.fullName,
            email: r.email,
            departmentCode: r.deptCode,
            batchLabel: r.batchLabel,
            cgpa: r.cgpa,
            activeBacklogs: r.backlogs,
            placementStatus: r.profile.placementStatus,
            hasResume: Boolean(r.profile.primaryResumeFileId),
            applied: false,
            applicationStatus: null,
            currentStageName: null,
            externalConfirmed: false,
            isEligibleInDrive: true,
          });
        }
      }

      const reconciled = reconcileDriveWithCompanySheet({
        driveLabel: `${driveRow.companyName} - ${driveRow.drive.title}`,
        companyLabel: input.company_label,
        candidates: Array.from(candidateMap.values()),
        companyRows,
        matchOn: input.match_on,
        companyKeyColumn: input.company_key_column,
        joinType: input.join_type,
        rosterByEmail,
        rosterByRoll,
      });

      let confirmedCount = 0;
      let advancedCount = 0;
      const matchedAppIds = reconciled.matched_application_ids;

      if (matchedAppIds.length > 0 && input.apply_actions) {
        if (input.apply_actions.confirm_external) {
          await tx
            .update(applications)
            .set({
              externalConfirmedAt: new Date(),
              ...(input.apply_actions.external_confirmation_ref
                ? { externalConfirmationRef: input.apply_actions.external_confirmation_ref }
                : {}),
            })
            .where(and(eq(applications.tenantId, actor.tenantId!), inArray(applications.id, matchedAppIds)));
          confirmedCount = matchedAppIds.length;
        }

        if (targetStage) {
          const outcomeVal = input.apply_actions.stage_outcome;
          await tx.insert(applicationStageHistory).values(
            matchedAppIds.map((appId) => ({
              tenantId: actor.tenantId!,
              applicationId: appId,
              driveStageId: targetStage.id,
              outcome: outcomeVal,
              remarks: input.apply_actions?.stage_remarks ?? `Reconciled from ${input.company_label}`,
              updatedByUserId: actor.userId,
              updatedByRole: actor.role,
            }))
          );

          const nextStatus =
            outcomeVal === "failed"
              ? "rejected"
              : targetStage.stageCategory === "selected" && outcomeVal === "passed"
                ? "selected"
                : "in_process";

          await tx
            .update(applications)
            .set({ currentStageId: targetStage.id, status: nextStatus })
            .where(and(eq(applications.tenantId, actor.tenantId!), inArray(applications.id, matchedAppIds)));
          advancedCount = matchedAppIds.length;
        }
      }

      let pushedSheet: { spreadsheet_id: string; spreadsheet_url: string } | null = null;
      if (input.push_to_google_title && googleToken) {
        const matrixRows = reconciled.rows.map((row) => reconciled.headers.map((h) => row[h] ?? ""));
        pushedSheet = await createAndPopulateSpreadsheet({
          accessToken: googleToken,
          title: input.push_to_google_title,
          tabName: "Reconciled List",
          headers: reconciled.headers,
          rows: matrixRows,
        });
      }

      await tx.insert(googleSyncLogs).values({
        tenantId: actor.tenantId!,
        driveId,
        operationType: "drive_reconcile",
        sourceRef: input.company_label,
        targetRef: pushedSheet?.spreadsheet_url ?? "Drive Workspace",
        matchedCount: reconciled.stats.matched_count,
        createdCount: confirmedCount + advancedCount,
        skippedCount: reconciled.stats.company_only_count,
        summary: { ...reconciled.stats, confirmedCount, advancedCount },
        actorUserId: actor.userId,
      });

      await recordTenantAudit(tx, {
        tenantId: actor.tenantId!,
        actor,
        action: "integrations.drive_reconciled",
        resourceType: "drive",
        resourceId: driveId,
        newState: {
          companyLabel: input.company_label,
          ...reconciled.stats,
          confirmedCount,
          advancedCount,
        },
        requestId: c.get("requestId"),
      });

      return {
        error: null,
        ...reconciled,
        applied: { confirmed_count: confirmedCount, advanced_count: advancedCount },
        pushed_sheet: pushedSheet,
      };
    });

    if ("error" in outcome && outcome.error === "not_found") {
      return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found in this institution.");
    }
    if ("error" in outcome && outcome.error === "stage_not_found") {
      return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Target drive stage not found for this drive.");
    }
    return c.json({ data: outcome });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to reconcile drive with company sheet.";
    return jsonError(c, 400, API_ERROR_CODES.VALIDATION_ERROR, msg);
  }
});

integrationsRouter.post("/drives/:driveId/export-sheet", async (c) => {
  const driveId = c.req.param("driveId");
  const raw = await c.req.json().catch(() => ({}));
  const parsed = GoogleSheetExportDriveSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid export payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  try {
    const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
      const { accessToken } = await getValidGoogleAccessToken(tx, c.env, actor.tenantId!);

      const [driveRow] = await tx
        .select({ drive: drives, companyName: companies.name })
        .from(drives)
        .innerJoin(companies, eq(drives.companyId, companies.id))
        .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
        .limit(1);

      if (!driveRow) return { error: "not_found" as const };

      const stages = await tx
        .select()
        .from(driveStages)
        .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, driveId)))
        .orderBy(asc(driveStages.sequenceOrder));
      const stageMap = new Map(stages.map((stage) => [stage.id, stage.stageName]));

      const apps = await tx
        .select({
          app: applications,
          rollNumber: studentProfiles.rollNumber,
          fullName: users.fullName,
          email: users.email,
          deptCode: departments.code,
          batchLabel: batches.label,
          cgpa: studentAcademicRecords.currentCgpa,
          backlogs: studentAcademicRecords.activeBacklogs,
        })
        .from(applications)
        .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
        .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
        .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
        .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.driveId, driveId)))
        .orderBy(desc(applications.appliedAt));

      const formFields = driveRow.drive.formSchema ?? [];
      const headers = [
        "Application ID",
        "Roll Number",
        "Student Name",
        "Email",
        "Department",
        "Batch",
        "CGPA",
        "Backlogs",
        "Status",
        "Current Stage",
        "External Form Confirmed",
        "External Confirmation Ref",
        "Applied At",
        ...formFields.map((field) => field.label),
      ];

      const rows = apps.map((row) => [
        row.app.id,
        row.rollNumber,
        row.fullName,
        row.email,
        row.deptCode ?? "",
        row.batchLabel ?? "",
        row.cgpa ?? "0.00",
        String(row.backlogs ?? 0),
        row.app.status,
        row.app.currentStageId ? (stageMap.get(row.app.currentStageId) ?? "") : "",
        row.app.externalConfirmedAt ? "Yes" : "No",
        row.app.externalConfirmationRef ?? "",
        row.app.appliedAt.toISOString(),
        ...formFields.map((field) => String(row.app.customAnswers?.[field.key] ?? "")),
      ]);

      const [existingWorkbook] = await tx
        .select()
        .from(googleWorkspaceWorkbooks)
        .where(eq(googleWorkspaceWorkbooks.tenantId, actor.tenantId!))
        .limit(1);
      const [existingDestination] = await tx
        .select()
        .from(driveGoogleSheetDestinations)
        .where(and(
          eq(driveGoogleSheetDestinations.tenantId, actor.tenantId!),
          eq(driveGoogleSheetDestinations.driveId, driveId)
        ))
        .limit(1);

      let workbook = existingWorkbook;
      let tabName = existingDestination?.tabName ?? safeDriveTabName(
        driveRow.companyName,
        driveRow.drive.title,
        parsed.data.tab_name
      );
      let spreadsheetUrl: string;
      let spreadsheetId: string;

      if (!workbook) {
        const workbookTitle = parsed.data.spreadsheet_title ?? "CampusSphere - College Placement Workbook";
        const createdSheet = await createAndPopulateSpreadsheet({
          accessToken,
          title: workbookTitle,
          tabName,
          headers,
          rows,
        });
        const [savedWorkbook] = await tx.insert(googleWorkspaceWorkbooks).values({
          tenantId: actor.tenantId!,
          spreadsheetId: createdSheet.spreadsheet_id,
          spreadsheetUrl: createdSheet.spreadsheet_url,
          title: workbookTitle,
          createdByUserId: actor.userId,
        }).returning();
        workbook = savedWorkbook!;
        spreadsheetId = createdSheet.spreadsheet_id;
        spreadsheetUrl = createdSheet.spreadsheet_url;
      } else {
        spreadsheetId = workbook.spreadsheetId;
        spreadsheetUrl = workbook.spreadsheetUrl;
        const sheetInfo = await fetchSpreadsheetInfo(accessToken, spreadsheetId);
        if (!existingDestination || !sheetInfo.tabs.some((name) => name === tabName)) {
          tabName = uniqueDriveTabName(tabName, sheetInfo.tabs);
          await addSpreadsheetTab(accessToken, spreadsheetId, tabName);
        }
        await replaceSpreadsheetTab({
          accessToken,
          spreadsheetIdOrUrl: spreadsheetId,
          tabName,
          headers,
          rows,
        });
      }

      const now = new Date();
      if (existingDestination) {
        await tx.update(driveGoogleSheetDestinations).set({
          tabName,
          lastExportedAt: now,
          lastExportedRowCount: rows.length,
          updatedAt: now,
        }).where(eq(driveGoogleSheetDestinations.id, existingDestination.id));
      } else {
        await tx.insert(driveGoogleSheetDestinations).values({
          tenantId: actor.tenantId!,
          driveId,
          workbookId: workbook!.id,
          tabName,
          lastExportedAt: now,
          lastExportedRowCount: rows.length,
        });
      }

      await tx.insert(googleSyncLogs).values({
        tenantId: actor.tenantId!,
        driveId,
        operationType: existingDestination ? "sheet_refresh_drive" : "sheet_export_drive",
        targetRef: spreadsheetUrl,
        createdCount: rows.length,
        actorUserId: actor.userId,
        summary: { tab_name: tabName, workbook_id: workbook!.id },
      });

      await recordTenantAudit(tx, {
        tenantId: actor.tenantId!,
        actor,
        action: "integrations.drive_sheet_exported",
        resourceType: "drive",
        resourceId: driveId,
        newState: { spreadsheet_id: spreadsheetId, tab_name: tabName, exported_rows: rows.length },
        requestId: c.get("requestId"),
      });

      return {
        error: null,
        spreadsheet_id: spreadsheetId,
        spreadsheet_url: spreadsheetUrl,
        tab_name: tabName,
        exported_rows: rows.length,
        updated_existing_destination: Boolean(existingDestination),
      };
    });

    if ("error" in outcome && outcome.error === "not_found") {
      return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found in this institution.");
    }
    return c.json({ data: outcome });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Export to Google Sheet failed.";
    return jsonError(c, 400, API_ERROR_CODES.VALIDATION_ERROR, msg);
  }
});

integrationsRouter.get("/google/forms/:formId", async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const formIdParam = c.req.param("formId");

  try {
    const schema = await withTenantTx(db, actor.tenantId!, async (tx) => {
      const { accessToken } = await getValidGoogleAccessToken(tx, c.env, actor.tenantId!);
      return fetchGoogleFormSchema(accessToken, formIdParam);
    });
    return c.json({ data: schema });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to inspect Google Form.";
    return jsonError(c, 400, API_ERROR_CODES.VALIDATION_ERROR, msg);
  }
});

integrationsRouter.post("/google/forms/link", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = GoogleFormLinkCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid form link payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  try {
    const link = await withTenantTx(db, actor.tenantId!, async (tx) => {
      const [driveRow] = await tx
        .select({ id: drives.id })
        .from(drives)
        .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, input.drive_id)))
        .limit(1);
      if (!driveRow) return null;

      const { accessToken } = await getValidGoogleAccessToken(tx, c.env, actor.tenantId!);
      const formMeta = await fetchGoogleFormSchema(accessToken, input.form_id_or_url);
      const formId = parseGoogleFormId(formMeta.form_id);

      const mappings = input.question_mappings.map((m) => ({
        questionId: m.question_id,
        targetKey: m.target_key,
        label: m.label,
      }));

      const [existing] = await tx
        .select({ id: driveGoogleFormLinks.id })
        .from(driveGoogleFormLinks)
        .where(
          and(
            eq(driveGoogleFormLinks.tenantId, actor.tenantId!),
            eq(driveGoogleFormLinks.driveId, input.drive_id),
            eq(driveGoogleFormLinks.formId, formId)
          )
        )
        .limit(1);

      const [saved] = existing
        ? await tx
            .update(driveGoogleFormLinks)
            .set({
              formTitle: formMeta.title,
              responderUri: formMeta.responder_uri,
              matchKey: input.match_key,
              identityQuestionId: input.identity_question_id ?? null,
              questionMappings: mappings,
              autoConfirmExternal: input.auto_confirm_external,
              syncStatus: "active",
              updatedAt: new Date(),
            })
            .where(eq(driveGoogleFormLinks.id, existing.id))
            .returning()
        : await tx
            .insert(driveGoogleFormLinks)
            .values({
              tenantId: actor.tenantId!,
              driveId: input.drive_id,
              formId,
              formTitle: formMeta.title,
              responderUri: formMeta.responder_uri,
              matchKey: input.match_key,
              identityQuestionId: input.identity_question_id ?? null,
              questionMappings: mappings,
              autoConfirmExternal: input.auto_confirm_external,
              createdByUserId: actor.userId,
            })
            .returning();

      return saved!;
    });

    if (!link) return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found in this institution.");
    return c.json({ data: link }, 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to link Google Form.";
    return jsonError(c, 400, API_ERROR_CODES.VALIDATION_ERROR, msg);
  }
});

integrationsRouter.post("/google/forms/links/:linkId/sync", async (c) => {
  const linkId = c.req.param("linkId");
  const actor = c.get("actor")!;
  const db = c.get("db");

  try {
    const stats = await withTenantTx(db, actor.tenantId!, async (tx) => {
      const [link] = await tx
        .select()
        .from(driveGoogleFormLinks)
        .where(and(eq(driveGoogleFormLinks.tenantId, actor.tenantId!), eq(driveGoogleFormLinks.id, linkId)))
        .limit(1);
      if (!link) return { error: "not_found" as const };

      const [driveRow] = await tx
        .select()
        .from(drives)
        .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, link.driveId)))
        .limit(1);
      if (!driveRow) return { error: "not_found" as const };

      const [ruleRow] = await tx
        .select()
        .from(driveEligibilityRules)
        .where(and(eq(driveEligibilityRules.tenantId, actor.tenantId!), eq(driveEligibilityRules.driveId, link.driveId)))
        .limit(1);

      const [firstStage] = await tx
        .select()
        .from(driveStages)
        .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, link.driveId)))
        .orderBy(asc(driveStages.sequenceOrder))
        .limit(1);

      const { accessToken } = await getValidGoogleAccessToken(tx, c.env, actor.tenantId!);
      const responses = await fetchGoogleFormResponses(
        accessToken,
        link.formId,
        link.lastSyncedAt
          ? new Date(link.lastSyncedAt.getTime() - 5 * 60 * 1000).toISOString()
          : null
      );

      const roster = await tx
        .select({
          profile: studentProfiles,
          academics: studentAcademicRecords,
          email: users.email,
        })
        .from(studentProfiles)
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
        .where(eq(studentProfiles.tenantId, actor.tenantId!));

      const byEmail = new Map(roster.map((r) => [r.email.toLowerCase(), r]));
      const byRoll = new Map(roster.map((r) => [r.profile.rollNumber.toUpperCase(), r]));

      let matched = 0;
      let created = 0;
      let skipped = 0;
      let sawUnmatchedResponse = false;

      for (const resp of responses) {
        if (!resp.response_id) {
          skipped += 1;
          continue;
        }
        const submittedAt = new Date(resp.last_submitted_time);
        const safeSubmittedAt = Number.isNaN(submittedAt.getTime()) ? new Date() : submittedAt;
        const [receipt] = await tx
          .select()
          .from(googleFormResponseReceipts)
          .where(and(
            eq(googleFormResponseReceipts.tenantId, actor.tenantId!),
            eq(googleFormResponseReceipts.formLinkId, link.id),
            eq(googleFormResponseReceipts.responseId, resp.response_id)
          ))
          .limit(1);
        if (
          receipt &&
          (receipt.processingStatus === "processed" || receipt.processingStatus === "skipped") &&
          receipt.lastSubmittedAt.getTime() >= safeSubmittedAt.getTime()
        ) {
          continue;
        }

        const rawKey = link.identityQuestionId
          ? resp.answers_by_question_id[link.identityQuestionId]
          : resp.respondent_email;

        const student =
          link.matchKey === "roll_number"
            ? byRoll.get((rawKey ?? "").trim().toUpperCase())
            : byEmail.get((rawKey ?? resp.respondent_email ?? "").trim().toLowerCase());

        if (!student) {
          skipped += 1;
          sawUnmatchedResponse = true;
          const receiptValues = {
            lastSubmittedAt: safeSubmittedAt,
            applicationId: null,
            processingStatus: "unmatched",
            processedAt: null,
            updatedAt: new Date(),
          };
          if (receipt) {
            await tx.update(googleFormResponseReceipts).set(receiptValues)
              .where(eq(googleFormResponseReceipts.id, receipt.id));
          } else {
            await tx.insert(googleFormResponseReceipts).values({
              tenantId: actor.tenantId!,
              formLinkId: link.id,
              responseId: resp.response_id,
              ...receiptValues,
            });
          }
          continue;
        }
        matched += 1;

        const mappedAnswers: Record<string, string> = {};
        for (const m of link.questionMappings) {
          const v = resp.answers_by_question_id[m.questionId];
          if (v !== undefined) mappedAnswers[m.targetKey] = v;
        }

        const [existingApp] = await tx
          .select()
          .from(applications)
          .where(
            and(
              eq(applications.tenantId, actor.tenantId!),
              eq(applications.driveId, link.driveId),
              eq(applications.studentId, student.profile.id)
            )
          )
          .limit(1);

        let resultingApplicationId: string | null = existingApp?.id ?? null;
        let responseProcessed = false;
        if (existingApp) {
          await tx
            .update(applications)
            .set({
              customAnswers: { ...existingApp.customAnswers, ...mappedAnswers },
              externalConfirmedAt: link.autoConfirmExternal ? new Date() : existingApp.externalConfirmedAt,
            })
            .where(eq(applications.id, existingApp.id));
          responseProcessed = true;
        } else if (driveRow.status === "registration_open") {
          const [ov] = await tx
            .select()
            .from(eligibilityOverrides)
            .where(
              and(
                eq(eligibilityOverrides.tenantId, actor.tenantId!),
                eq(eligibilityOverrides.driveId, link.driveId),
                eq(eligibilityOverrides.studentId, student.profile.id)
              )
            )
            .limit(1);

          const cgpa = Number(student.academics?.currentCgpa ?? 0);
          const backlogs = student.academics?.activeBacklogs ?? 0;
          const evalRes = evaluateStudentEligibility(
            {
              branchId: student.profile.branchId,
              batchId: student.profile.batchId,
              currentCgpa: cgpa,
              activeBacklogs: backlogs,
              academicStatus: student.profile.academicStatus,
              participationStatus: student.profile.participationStatus,
              placementStatus: student.profile.placementStatus,
              hasPrimaryResume: Boolean(student.profile.primaryResumeFileId),
            },
            ruleRow
              ? {
                  minCgpa: Number(ruleRow.minCgpa),
                  maxActiveBacklogs: ruleRow.maxActiveBacklogs,
                  allowedBranchIds: ruleRow.allowedBranchIds ?? null,
                  allowedBatchIds: ruleRow.allowedBatchIds ?? null,
                  placedStudentPolicy: ruleRow.placedStudentPolicy,
                  requireResume: ruleRow.requireResume,
                }
              : null,
            ov
              ? { overrideType: ov.overrideType as "force_eligible" | "force_ineligible", reason: ov.reason }
              : null
          );

          if (!evalRes.isEligible) {
            skipped += 1;
            const receiptValues = {
              lastSubmittedAt: safeSubmittedAt,
              applicationId: null,
              processingStatus: "skipped",
              processedAt: new Date(),
              updatedAt: new Date(),
            };
            if (receipt) {
              await tx.update(googleFormResponseReceipts).set(receiptValues)
                .where(eq(googleFormResponseReceipts.id, receipt.id));
            } else {
              await tx.insert(googleFormResponseReceipts).values({
                tenantId: actor.tenantId!, formLinkId: link.id, responseId: resp.response_id, ...receiptValues,
              });
            }
            continue;
          }

          const [createdApplication] = await tx.insert(applications).values({
            tenantId: actor.tenantId!,
            driveId: link.driveId,
            studentId: student.profile.id,
            resumeFileId: student.profile.primaryResumeFileId,
            status: "submitted",
            currentStageId: firstStage?.id ?? null,
            customAnswers: mappedAnswers,
            externalConfirmedAt: link.autoConfirmExternal ? new Date() : null,
            eligibilitySnapshot: {
              current_cgpa: cgpa,
              active_backlogs: backlogs,
              branch_id: student.profile.branchId,
              batch_id: student.profile.batchId,
              overridden: evalRes.overridden,
              override_reason: evalRes.overrideReason,
              evaluated_at: new Date().toISOString(),
            },
          }).returning({ id: applications.id });
          resultingApplicationId = createdApplication?.id ?? null;
          if (resultingApplicationId && firstStage) {
            await tx.insert(applicationStageHistory).values({
              tenantId: actor.tenantId!,
              applicationId: resultingApplicationId,
              driveStageId: firstStage.id,
              outcome: "pending",
              remarks: "Imported from linked Google Form",
              updatedByUserId: actor.userId,
              updatedByRole: actor.role,
            });
          }
          responseProcessed = Boolean(resultingApplicationId);
          if (responseProcessed) created += 1;
        } else {
          skipped += 1;
        }

        const receiptValues = {
          lastSubmittedAt: safeSubmittedAt,
          applicationId: resultingApplicationId,
          processingStatus: responseProcessed ? "processed" : "skipped",
          processedAt: responseProcessed ? new Date() : null,
          updatedAt: new Date(),
        };
        if (receipt) {
          await tx.update(googleFormResponseReceipts).set(receiptValues)
            .where(eq(googleFormResponseReceipts.id, receipt.id));
        } else {
          await tx.insert(googleFormResponseReceipts).values({
            tenantId: actor.tenantId!,
            formLinkId: link.id,
            responseId: resp.response_id,
            ...receiptValues,
          });
        }
      }

      const now = new Date();
      await tx
        .update(driveGoogleFormLinks)
        .set({
          // Keep the cursor parked while unmatched rows exist so the next manual sync can retry them
          // after the TPO has corrected/imported the student roster. Processed response IDs are deduped.
          lastSyncedAt: sawUnmatchedResponse ? link.lastSyncedAt : now,
          lastSyncError: null,
          updatedAt: now,
        })
        .where(eq(driveGoogleFormLinks.id, link.id));

      await tx.insert(googleSyncLogs).values({
        tenantId: actor.tenantId!,
        driveId: link.driveId,
        operationType: "form_sync",
        sourceRef: link.formId,
        matchedCount: matched,
        createdCount: created,
        skippedCount: skipped,
        actorUserId: actor.userId,
      });

      return { error: null, total_fetched: responses.length, matched, created, skipped };
    });

    if ("error" in stats && stats.error === "not_found") {
      return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Linked Google Form not found.");
    }
    return c.json({ data: stats });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Form sync failed.";
    return jsonError(c, 400, API_ERROR_CODES.VALIDATION_ERROR, msg);
  }
});
