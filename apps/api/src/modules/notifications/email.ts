import { emailLogs, type CampusBridgeDatabase } from "@campusbridge/db";
import type { Bindings } from "../../env.js";

export interface EmailSendResult {
  status: "sent" | "failed" | "skipped";
  provider: string;
  provider_message_id: string | null;
  error: string | null;
}

type DbOrTx = Pick<CampusBridgeDatabase, "insert">;

async function dispatchViaResend(
  env: Bindings,
  msg: { to: string; subject: string; html: string; text: string }
): Promise<{ id: string }> {
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("RESEND_API_KEY missing");
  }
  const from = env.EMAIL_FROM || "CampusBridge <onboarding@resend.dev>";

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [msg.to],
      ...(env.EMAIL_REPLY_TO ? { reply_to: env.EMAIL_REPLY_TO } : {}),
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
  if (!res.ok) {
    throw new Error(payload.message || payload.name || `Resend HTTP ${res.status}`);
  }
  return { id: payload.id ?? "resend_ok" };
}

/**
 * Non-blocking transactional email sender with PostgreSQL delivery logging.
 * External provider failures are logged cleanly and never roll back core DB mutations.
 */
export async function sendTrackedEmail(
  db: DbOrTx,
  env: Bindings,
  params: {
    tenantId?: string | null;
    to: string;
    templateKey: string;
    subject: string;
    html: string;
    text: string;
  }
): Promise<EmailSendResult> {
  if (!env.RESEND_API_KEY) {
    const reason = "RESEND_API_KEY is not configured; email skipped in local mode.";
    await db
      .insert(emailLogs)
      .values({
        tenantId: params.tenantId ?? null,
        recipientEmail: params.to,
        templateKey: params.templateKey,
        subject: params.subject,
        provider: "none",
        status: "skipped",
        errorMessage: reason,
      })
      .catch(() => undefined);
    return { status: "skipped", provider: "none", provider_message_id: null, error: reason };
  }

  try {
    const sent = await dispatchViaResend(env, {
      to: params.to,
      subject: params.subject,
      html: params.html,
      text: params.text,
    });
    await db
      .insert(emailLogs)
      .values({
        tenantId: params.tenantId ?? null,
        recipientEmail: params.to,
        templateKey: params.templateKey,
        subject: params.subject,
        provider: "resend",
        providerMessageId: sent.id,
        status: "sent",
      })
      .catch(() => undefined);
    return { status: "sent", provider: "resend", provider_message_id: sent.id, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Email dispatch failed";
    console.error("Email delivery failed", { templateKey: params.templateKey, to: params.to, message });
    await db
      .insert(emailLogs)
      .values({
        tenantId: params.tenantId ?? null,
        recipientEmail: params.to,
        templateKey: params.templateKey,
        subject: params.subject,
        provider: "resend",
        status: "failed",
        errorMessage: message,
      })
      .catch(() => undefined);
    return { status: "failed", provider: "resend", provider_message_id: null, error: message };
  }
}

export function buildPublicAppUrl(env: Bindings, path: string): string {
  const base = (env.WEB_ORIGIN || "http://localhost:5173").replace(/\/$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}
