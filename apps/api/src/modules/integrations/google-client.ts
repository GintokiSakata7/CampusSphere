import { googleOauthConnections, type CampusBridgeDatabase } from "@campusbridge/db";
import { eq } from "drizzle-orm";
import type { Bindings } from "../../env.js";
import { decryptTenantSecret, encryptTenantSecret } from "./crypto.js";

/**
 * Least-privilege OAuth scopes:
 * - openid/email: displays which TPO Google account is linked
 * - drive.file: creates/updates ONLY spreadsheets created by CampusSphere (never scans unrelated Drive files)
 * - spreadsheets.readonly: reads linked/pasted spreadsheets safely for import/combine
 * - forms.body.readonly + forms.responses.readonly: pulls linked Google Form questions and responses
 */
export const GOOGLE_INTEGRATION_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/spreadsheets.readonly",
  "https://www.googleapis.com/auth/forms.body.readonly",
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

export interface ParsedGoogleFormQuestion {
  question_id: string;
  title: string;
  type: "text" | "choice" | "other";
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
      type: q.textQuestion ? "text" : q.choiceQuestion ? "choice" : "other",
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
  const baseUrl = new URL(`https://forms.googleapis.com/v1/forms/${encodeURIComponent(formId)}/responses`);
  if (sinceIso) {
    baseUrl.searchParams.set("filter", `timestamp >= ${sinceIso}`);
  }
  const res = await googleFetch(baseUrl.toString(), {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch Google Form responses (${res.status}).`);
  }
  const data = (await res.json()) as {
    responses?: Array<{
      responseId?: string;
      respondentEmail?: string;
      lastSubmittedTime?: string;
      answers?: Record<string, { textAnswers?: { answers?: Array<{ value?: string }> } }>;
    }>;
  };

  return (data.responses ?? []).map((r) => {
    const map: Record<string, string> = {};
    for (const [qId, ans] of Object.entries(r.answers ?? {})) {
      const vals = (ans.textAnswers?.answers ?? []).map((a) => a.value ?? "").filter(Boolean);
      if (vals.length > 0) map[qId] = vals.join(", ");
    }
    return {
      response_id: r.responseId ?? "",
      respondent_email: r.respondentEmail?.trim().toLowerCase() ?? null,
      last_submitted_time: r.lastSubmittedTime ?? new Date().toISOString(),
      answers_by_question_id: map,
    };
  });
}
