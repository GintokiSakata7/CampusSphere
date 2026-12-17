import { googleOauthConnections, type CampusBridgeDatabase } from "@campusbridge/db";
import { eq } from "drizzle-orm";
import type { Bindings } from "../../env.js";
import { decryptTenantSecret, encryptTenantSecret } from "./crypto.js";

/**
 * OAuth scopes:
 * - openid/email: displays which TPO Google account is linked
 * - drive.file: creates/updates ONLY spreadsheets & forms created by CampusSphere (never scans unrelated Drive files)
 * - spreadsheets.readonly: reads linked/pasted spreadsheets safely for import/combine
 * - forms.body: creates drive registration Google Forms and reads linked Google Form schemas
 * - forms.responses.readonly: pulls linked Google Form responses
 */
export const GOOGLE_FORM_WRITE_SCOPE = "https://www.googleapis.com/auth/forms.body";

export const GOOGLE_INTEGRATION_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/spreadsheets.readonly",
  GOOGLE_FORM_WRITE_SCOPE,
  "https://www.googleapis.com/auth/forms.responses.readonly",
] as const;

export function parseGoogleSpreadsheetId(idOrUrl: string): string {
  const match = idOrUrl.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match?.[1] ?? idOrUrl.trim();
}

export function parseGoogleFormId(idOrUrl: string): string {
  const match = idOrUrl.match(/\/forms\/d\/(?:e\/)?([a-zA-Z0-9-_]+)/);
  return match?.[1] ?? idOrUrl.trim();
}

export function buildGoogleOAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_INTEGRATION_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", params.state);
  return url.toString();
}

async function googleFetch(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export async function exchangeGoogleAuthCode(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<{
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
  });
  const res = await googleFetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Google OAuth token exchange failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  return res.json();
}

export async function fetchGoogleUserEmail(accessToken: string): Promise<string> {
  const res = await googleFetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch Google user profile (${res.status})`);
  }
  const data = (await res.json()) as { email?: string };
  if (!data.email) {
    throw new Error("Google account profile did not include an email address.");
  }
  return data.email;
}

export function getTokenMasterKey(env: Bindings): string {
  const key = env.TOKEN_ENCRYPTION_KEY || env.AUTH_SECRET;
  if (!key) {
    throw new Error("TOKEN_ENCRYPTION_KEY or AUTH_SECRET must be configured.");
  }
  return key;
}

export async function getValidGoogleAccessToken(
  db: Pick<CampusBridgeDatabase, "select" | "update">,
  env: Bindings,
  tenantId: string
): Promise<{ accessToken: string; connectionId: string; googleEmail: string }> {
  const [conn] = await db
    .select()
    .from(googleOauthConnections)
    .where(eq(googleOauthConnections.tenantId, tenantId))
    .limit(1);

  if (!conn || conn.status === "disconnected") {
    throw new Error("GOOGLE_NOT_CONNECTED");
  }
  if (conn.status === "needs_reauth") {
    throw new Error("GOOGLE_NEEDS_REAUTH");
  }

  const masterKey = getTokenMasterKey(env);
  if (conn.tokenExpiresAt.getTime() > Date.now() + 60_000) {
    const accessToken = await decryptTenantSecret(conn.encryptedAccessToken, masterKey, tenantId);
    return { accessToken, connectionId: conn.id, googleEmail: conn.googleEmail };
  }

  if (!conn.encryptedRefreshToken || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    await db
      .update(googleOauthConnections)
      .set({ status: "needs_reauth", lastError: "Missing refresh token.", updatedAt: new Date() })
      .where(eq(googleOauthConnections.id, conn.id));
    throw new Error("GOOGLE_NEEDS_REAUTH");
  }

  const refreshToken = await decryptTenantSecret(conn.encryptedRefreshToken, masterKey, tenantId);
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await googleFetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!res.ok) {
    await db
      .update(googleOauthConnections)
      .set({ status: "needs_reauth", lastError: `Token refresh failed (${res.status}).`, updatedAt: new Date() })
      .where(eq(googleOauthConnections.id, conn.id));
    throw new Error("GOOGLE_NEEDS_REAUTH");
  }

  const refreshed = (await res.json()) as { access_token: string; expires_in: number };
  const encryptedAccessToken = await encryptTenantSecret(refreshed.access_token, masterKey, tenantId);

  await db
    .update(googleOauthConnections)
    .set({
      encryptedAccessToken,
      tokenExpiresAt: new Date(Date.now() + refreshed.expires_in * 1000),
      status: "active",
      lastError: null,
      updatedAt: new Date(),
    })
    .where(eq(googleOauthConnections.id, conn.id));

  return { accessToken: refreshed.access_token, connectionId: conn.id, googleEmail: conn.googleEmail };
}

export async function fetchSpreadsheetInfo(accessToken: string, spreadsheetIdOrUrl: string) {
  const spreadsheetId = parseGoogleSpreadsheetId(spreadsheetIdOrUrl);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,properties.title,sheets.properties.title`;
  const res = await googleFetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Unable to read Google Sheet (${res.status}). Verify the sheet belongs to your connected Google account.`);
  }
  const data = (await res.json()) as {
    spreadsheetId: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  };
  return {
    spreadsheet_id: data.spreadsheetId,
    title: data.properties?.title ?? "Untitled Spreadsheet",
    tabs: (data.sheets ?? []).map((s) => s.properties?.title ?? "Sheet1"),
  };
}

export async function fetchSpreadsheetRows(
  accessToken: string,
  spreadsheetIdOrUrl: string,
  range: string
): Promise<Array<Record<string, string>>> {
  const spreadsheetId = parseGoogleSpreadsheetId(spreadsheetIdOrUrl);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`;
  const res = await googleFetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Unable to read sheet values (${res.status}).`);
  }
  const data = (await res.json()) as { values?: string[][] };
  const matrix = data.values ?? [];
  if (matrix.length < 2) return [];
  const headers = matrix[0]!.map((h) => h.trim()).filter(Boolean);
  return matrix.slice(1).map((row) => {
    const obj: Record<string, string> = {};
    headers.forEach((header, idx) => {
      obj[header] = String(row[idx] ?? "").trim();
    });
    return obj;
  });
}

export async function createAndPopulateSpreadsheet(params: {
  accessToken: string;
  title: string;
  tabName: string;
  headers: string[];
  rows: string[][];
}): Promise<{ spreadsheet_id: string; spreadsheet_url: string }> {
  const createRes = await googleFetch("https://sheets.googleapis.com/v4/spreadsheets", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      properties: { title: params.title },
      sheets: [{ properties: { title: params.tabName } }],
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Failed to create Google Spreadsheet (${createRes.status}).`);
  }
  const created = (await createRes.json()) as { spreadsheetId: string; spreadsheetUrl: string };
  const values = [params.headers, ...params.rows];

  const writeRes = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(created.spreadsheetId)}/values/${encodeURIComponent(`${params.tabName}!A1`)}?valueInputOption=RAW`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values }),
    }
  );
  if (!writeRes.ok) {
    throw new Error(`Created sheet, but writing rows failed (${writeRes.status}).`);
  }
  return { spreadsheet_id: created.spreadsheetId, spreadsheet_url: created.spreadsheetUrl };
}

/** Create a tab in an app-managed spreadsheet. The spreadsheet must be one the TPO authorized. */
export async function addSpreadsheetTab(
  accessToken: string,
  spreadsheetIdOrUrl: string,
  tabName: string
): Promise<void> {
  const spreadsheetId = parseGoogleSpreadsheetId(spreadsheetIdOrUrl);
  const res = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tabName } } }] }),
    }
  );
  if (!res.ok) throw new Error(`Unable to add Google Sheet tab (${res.status}).`);
}

/** Replace only the designated drive tab; other tabs in the college workbook are untouched. */
export async function replaceSpreadsheetTab(params: {
  accessToken: string;
  spreadsheetIdOrUrl: string;
  tabName: string;
  headers: string[];
  rows: string[][];
}): Promise<void> {
  const spreadsheetId = parseGoogleSpreadsheetId(params.spreadsheetIdOrUrl);
  const quotedTab = `'${params.tabName.replace(/'/g, "''")}'`;
  const clearUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${quotedTab}!A:ZZ`)}:clear`;
  const clearRes = await googleFetch(clearUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${params.accessToken}`, "Content-Type": "application/json" },
    body: "{}",
  });
  if (!clearRes.ok) throw new Error(`Unable to clear the designated Google Sheet tab (${clearRes.status}).`);

  const writeUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${quotedTab}!A1`)}?valueInputOption=RAW`;
  const writeRes = await googleFetch(writeUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${params.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ values: [params.headers, ...params.rows] }),
  });
  if (!writeRes.ok) throw new Error(`Unable to update the designated Google Sheet tab (${writeRes.status}).`);
}

export interface GeneratedGoogleFormResult {
  form_id: string;
  form_title: string;
  responder_uri: string;
  identity_question_id: string | null;
  question_mappings: Array<{ questionId: string; targetKey: string; label: string }>;
}

/**
 * Create a Google Form in the connected TPO Google account containing standard verified-profile
 * fallback fields plus any drive-specific questions, returning its shareable responder URL.
 */
export async function createAndPopulateGoogleForm(params: {
  accessToken: string;
  title: string;
  description: string;
  campusApplyUrl?: string;
  allowedDepartments?: string[];
  requireResume?: boolean;
  customFields?: Array<{
    key: string;
    label: string;
    type: string;
    required: boolean;
    options?: string[];
  }>;
}): Promise<GeneratedGoogleFormResult> {
  const safeTitle = params.title.trim().slice(0, 200) || "CampusSphere Drive Registration";
  const createRes = await googleFetch("https://forms.googleapis.com/v1/forms", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      info: {
        title: safeTitle,
        documentTitle: safeTitle,
      },
    }),
  });
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => "");
    throw new Error(`Unable to create Google Form (${createRes.status}): ${errText.slice(0, 200)}`);
  }

  const created = (await createRes.json()) as {
    formId: string;
    responderUri?: string;
    info?: { title?: string };
  };

  interface FieldSpec {
    targetKey: string;
    title: string;
    description?: string;
    isIdentity?: boolean;
    required: boolean;
    questionPayload: Record<string, unknown>;
  }

  const uniqueDepartments = Array.from(
    new Set((params.allowedDepartments ?? []).map((d) => d.trim()).filter(Boolean))
  );

  const uploadLinkHint = params.campusApplyUrl
    ? `Direct Bucket Upload (recommended): ${params.campusApplyUrl} — OR paste a shared Google Drive link below (synced into CampusSphere bucket). TPO may also toggle this question to File Upload in Google Form Editor.`
    : "Upload files directly on CampusSphere OR paste a shared Google Drive link below (synced into CampusSphere bucket). TPO may also toggle this question to File Upload in Google Form Editor.";

  const fieldSpecs: FieldSpec[] = [
    {
      targetKey: "full_name",
      title: "Full Name",
      required: true,
      questionPayload: { textQuestion: { paragraph: false } },
    },
    {
      targetKey: "roll_number",
      title: "Roll Number",
      required: true,
      questionPayload: { textQuestion: { paragraph: false } },
    },
    {
      targetKey: "student_email",
      title: "Email Address (College / Registered)",
      isIdentity: true,
      required: true,
      questionPayload: { textQuestion: { paragraph: false } },
    },
    {
      targetKey: "phone",
      title: "Phone Number",
      required: true,
      questionPayload: { textQuestion: { paragraph: false } },
    },
    uniqueDepartments.length > 0
      ? {
          targetKey: "department",
          title: "Department / Branch",
          required: true,
          questionPayload: {
            choiceQuestion: {
              type: "DROP_DOWN",
              options: uniqueDepartments.map((value) => ({ value })),
            },
          },
        }
      : {
          targetKey: "department",
          title: "Department / Branch",
          required: true,
          questionPayload: { textQuestion: { paragraph: false } },
        },
    {
      targetKey: "current_cgpa",
      title: "Current CGPA",
      required: true,
      questionPayload: { textQuestion: { paragraph: false } },
    },
    {
      targetKey: "resume_url",
      title:
        params.requireResume === false
          ? "Resume / CV (Optional — Upload via CampusSphere link above or paste Drive PDF link)"
          : "Resume / CV (Upload via CampusSphere link above or paste Drive PDF link)",
      description: uploadLinkHint,
      // Kept optional on Google Form text fallback so students uploading directly to CampusSphere's bucket are not blocked.
      required: false,
      questionPayload: { textQuestion: { paragraph: false } },
    },
    {
      targetKey: "photo_url",
      title: "Passport Photo (Upload via CampusSphere link above or paste Drive Image link)",
      description: uploadLinkHint,
      required: false,
      questionPayload: { textQuestion: { paragraph: false } },
    },
  ];

  const seenKeys = new Set(fieldSpecs.map((s) => s.targetKey));
  for (const field of params.customFields ?? []) {
    const label = field.label.trim();
    if (!label) continue;
    const key = field.key.trim() || label.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 48);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const uniqueOptions = Array.from(
      new Set((field.options ?? []).map((o) => o.trim()).filter(Boolean))
    );
    let itemTitle = label;
    let itemDescription: string | undefined;
    let questionPayload: Record<string, unknown>;
    if (field.type === "textarea") {
      questionPayload = { textQuestion: { paragraph: true } };
    } else if (field.type === "date") {
      questionPayload = { dateQuestion: { includeYear: true } };
    } else if (field.type === "file") {
      itemTitle = `${label} (Upload via CampusSphere link above or paste Drive File link)`;
      itemDescription = uploadLinkHint;
      questionPayload = { textQuestion: { paragraph: false } };
    } else if (field.type === "radio" && uniqueOptions.length > 0) {
      questionPayload = {
        choiceQuestion: {
          type: "RADIO",
          options: uniqueOptions.map((value) => ({ value })),
        },
      };
    } else if (field.type === "select" && uniqueOptions.length > 0) {
      questionPayload = {
        choiceQuestion: {
          type: "DROP_DOWN",
          options: uniqueOptions.map((value) => ({ value })),
        },
      };
    } else if (field.type === "checkbox") {
      const checkboxOptions = uniqueOptions.length > 0 ? uniqueOptions : ["Yes"];
      questionPayload = {
        choiceQuestion: {
          type: "CHECKBOX",
          options: checkboxOptions.map((value) => ({ value })),
        },
      };
    } else {
      questionPayload = { textQuestion: { paragraph: false } };
    }

    fieldSpecs.push({
      targetKey: key,
      title: itemTitle,
      description: itemDescription,
      required: field.type === "file" ? false : Boolean(field.required),
      questionPayload,
    });
  }

  const batchRequests: Array<Record<string, unknown>> = [
    {
      updateFormInfo: {
        info: { description: params.description.slice(0, 4000) },
        updateMask: "description",
      },
    },
    ...fieldSpecs.map((spec, index) => ({
      createItem: {
        item: {
          title: spec.title,
          ...(spec.description ? { description: spec.description } : {}),
          questionItem: {
            question: {
              required: spec.required,
              ...spec.questionPayload,
            },
          },
        },
        location: { index },
      },
    })),
  ];

  const updateRes = await googleFetch(
    `https://forms.googleapis.com/v1/forms/${encodeURIComponent(created.formId)}:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        includeFormInResponse: true,
        requests: batchRequests,
      }),
    }
  );
  if (!updateRes.ok) {
    const errText = await updateRes.text().catch(() => "");
    throw new Error(`Created Google Form but failed to add questions (${updateRes.status}): ${errText.slice(0, 200)}`);
  }

  const updatedData = (await updateRes.json()) as {
    form?: {
      formId?: string;
      responderUri?: string;
      info?: { title?: string };
      items?: Array<{
        title?: string;
        questionItem?: { question?: { questionId?: string } };
      }>;
    };
  };

  const formItems = updatedData.form?.items ?? [];
  let identityQuestionId: string | null = null;
  const questionMappings: Array<{ questionId: string; targetKey: string; label: string }> = [];

  fieldSpecs.forEach((spec, idx) => {
    const questionId = formItems[idx]?.questionItem?.question?.questionId;
    if (!questionId) return;
    if (spec.isIdentity) {
      identityQuestionId = questionId;
    } else {
      questionMappings.push({
        questionId,
        targetKey: spec.targetKey,
        label: spec.title,
      });
    }
  });

  const formId = updatedData.form?.formId ?? created.formId;
  const responderUri =
    updatedData.form?.responderUri ??
    created.responderUri ??
    `https://docs.google.com/forms/d/${encodeURIComponent(formId)}/viewform`;

  return {
    form_id: formId,
    form_title: updatedData.form?.info?.title ?? created.info?.title ?? safeTitle,
    responder_uri: responderUri,
    identity_question_id: identityQuestionId,
    question_mappings: questionMappings,
  };
}

export interface ParsedGoogleFormQuestion {
  question_id: string;
  title: string;
  type: "text" | "choice" | "file_upload" | "other";
  required: boolean;
}

export async function fetchGoogleFormSchema(accessToken: string, formIdOrUrl: string) {
  const formId = parseGoogleFormId(formIdOrUrl);
  const res = await googleFetch(`https://forms.googleapis.com/v1/forms/${encodeURIComponent(formId)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Unable to read Google Form (${res.status}). Check the Form ID/URL and your Google account permissions.`);
  }
  const data = (await res.json()) as {
    formId: string;
    responderUri?: string;
    info?: { title?: string };
    items?: Array<{
      title?: string;
      questionItem?: {
        question?: {
          questionId?: string;
          required?: boolean;
          textQuestion?: unknown;
          choiceQuestion?: unknown;
          fileUploadQuestion?: unknown;
        };
      };
    }>;
  };

  const questions: ParsedGoogleFormQuestion[] = [];
  for (const item of data.items ?? []) {
    const q = item.questionItem?.question;
    if (!q?.questionId) continue;
    questions.push({
      question_id: q.questionId,
      title: item.title ?? "Untitled Question",
      type: q.textQuestion
        ? "text"
        : q.choiceQuestion
          ? "choice"
          : q.fileUploadQuestion
            ? "file_upload"
            : "other",
      required: Boolean(q.required),
    });
  }

  return {
    form_id: data.formId,
    title: data.info?.title ?? "Untitled Form",
    responder_uri: data.responderUri ?? null,
    questions,
  };
}

export interface ParsedGoogleFormResponse {
  response_id: string;
  respondent_email: string | null;
  last_submitted_time: string;
  answers_by_question_id: Record<string, string>;
}

export async function fetchGoogleFormResponses(
  accessToken: string,
  formIdOrUrl: string,
  sinceIso?: string | null
): Promise<ParsedGoogleFormResponse[]> {
  const formId = parseGoogleFormId(formIdOrUrl);
  const responses: ParsedGoogleFormResponse[] = [];
  let pageToken: string | undefined;

  do {
    const pageUrl = new URL(`https://forms.googleapis.com/v1/forms/${encodeURIComponent(formId)}/responses`);
    pageUrl.searchParams.set("pageSize", "500");
    if (sinceIso) pageUrl.searchParams.set("filter", `timestamp >= ${sinceIso}`);
    if (pageToken) pageUrl.searchParams.set("pageToken", pageToken);

    const res = await googleFetch(pageUrl.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw new Error(`Unable to fetch Google Form responses (${res.status}).`);

    const data = (await res.json()) as {
      nextPageToken?: string;
      responses?: Array<{
        responseId?: string;
        respondentEmail?: string;
        lastSubmittedTime?: string;
        answers?: Record<
          string,
          {
            textAnswers?: { answers?: Array<{ value?: string }> };
            fileUploadAnswers?: {
              answers?: Array<{ fileId?: string; fileName?: string; mimeType?: string }>;
            };
          }
        >;
      }>;
    };

    for (const response of data.responses ?? []) {
      const map: Record<string, string> = {};
      for (const [questionId, answer] of Object.entries(response.answers ?? {})) {
        const textValues = (answer.textAnswers?.answers ?? []).map((item) => item.value ?? "").filter(Boolean);
        const fileValues = (answer.fileUploadAnswers?.answers ?? [])
          .map((item) => (item.fileId ? `https://drive.google.com/file/d/${item.fileId}/view` : ""))
          .filter(Boolean);
        const combined = [...textValues, ...fileValues];
        if (combined.length > 0) map[questionId] = combined.join(", ");
      }
      responses.push({
        response_id: response.responseId ?? "",
        respondent_email: response.respondentEmail?.trim().toLowerCase() ?? null,
        last_submitted_time: response.lastSubmittedTime ?? new Date().toISOString(),
        answers_by_question_id: map,
      });
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return responses;
}
