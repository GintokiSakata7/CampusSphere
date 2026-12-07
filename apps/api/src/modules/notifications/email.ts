import { emailLogs, type CampusBridgeDatabase } from "@campusbridge/db";
import type { Bindings } from "../../env.js";

export interface EmailSendResult {
  status: "sent" | "failed" | "skipped";
  provider: string;
  provider_message_id: string | null;
  error: string | null;
}

type DbOrTx = Pick<CampusBridgeDatabase, "insert">;

export function parseFromAddress(raw: string | undefined, fallbackEmail: string): { name: string; email: string } {
  if (!raw || !raw.trim()) {
    return { name: "CampusSphere", email: fallbackEmail };
  }
  const match = raw.trim().match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    return {
      name: (match[1] ?? "CampusSphere").replace(/^"|"$/g, "").trim() || "CampusSphere",
      email: (match[2] ?? fallbackEmail).trim(),
    };
  }
  return { name: "CampusSphere", email: raw.trim() };
}

async function dispatchViaSmtp(
  env: Bindings,
  msg: { to: string; subject: string; html: string; text: string }
): Promise<{ id: string }> {
  const host = env.SMTP_HOST?.trim();
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS?.trim();
  if (!host || !user || !pass) {
    throw new Error("SMTP credentials incomplete");
  }

  const port = Number.parseInt(env.SMTP_PORT ?? "587", 10) || 587;
  const secure = env.SMTP_SECURE ? env.SMTP_SECURE === "true" : port === 465;
  const from = parseFromAddress(env.EMAIL_FROM, user);

  const { WorkerMailer } = await import("worker-mailer");
  await WorkerMailer.send(
    {
      host,
      port,
      secure,
      startTls: !secure,
      credentials: {
        username: user,
        password: pass,
      },
      authType: ["plain", "login"],
    },
    {
      from,
      to: msg.to,
      ...(env.EMAIL_REPLY_TO ? { reply: env.EMAIL_REPLY_TO } : {}),
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
    }
  );

  return { id: `smtp_${Date.now()}` };
}

async function dispatchViaResend(
  env: Bindings,
  msg: { to: string; subject: string; html: string; text: string }
): Promise<{ id: string }> {
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("RESEND_API_KEY missing");
  }
  const from = env.EMAIL_FROM || "CampusSphere <onboarding@resend.dev>";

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
 * Prioritizes SMTP (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`) via Cloudflare Workers sockets,
 * with Resend REST API as optional provider. Failures never roll back core DB mutations.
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
  const hasSmtp = Boolean(env.SMTP_HOST?.trim() && env.SMTP_USER?.trim() && env.SMTP_PASS?.trim());
  const hasResend = Boolean(env.RESEND_API_KEY?.trim());

  if (!hasSmtp && !hasResend) {
    const reason = "SMTP_HOST/SMTP_USER/SMTP_PASS not configured; email skipped in local mode.";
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

  const provider = hasSmtp ? "smtp" : "resend";

  try {
    const sent = hasSmtp
      ? await dispatchViaSmtp(env, {
          to: params.to,
          subject: params.subject,
          html: params.html,
          text: params.text,
        })
      : await dispatchViaResend(env, {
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
        provider,
        providerMessageId: sent.id,
        status: "sent",
      })
      .catch(() => undefined);
    return { status: "sent", provider, provider_message_id: sent.id, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Email dispatch failed";
    console.error("Email delivery failed", { provider, templateKey: params.templateKey, to: params.to, message });
    await db
      .insert(emailLogs)
      .values({
        tenantId: params.tenantId ?? null,
        recipientEmail: params.to,
        templateKey: params.templateKey,
        subject: params.subject,
        provider,
        status: "failed",
        errorMessage: message,
      })
      .catch(() => undefined);
    return { status: "failed", provider, provider_message_id: null, error: message };
  }
}

export function buildPublicAppUrl(env: Bindings, path: string): string {
  const candidates = (env.WEB_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.includes("*"));
  const base = (candidates[0] ?? "http://localhost:5173").replace(/\/$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}
