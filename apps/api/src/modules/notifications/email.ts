import { emailLogs, type CampusBridgeDatabase } from "@campusbridge/db";
import type { Bindings } from "../../env.js";
import { enqueueBackgroundJob } from "../jobs/enqueue.js";

export interface EmailSendResult {
  status: "sent" | "failed" | "skipped";
  provider: string;
  provider_message_id: string | null;
  error: string | null;
}

type DbOrTx = Pick<CampusBridgeDatabase, "insert">;

function normalizeSenderName(rawName: string | undefined): string {
  const cleaned = (rawName ?? "").replace(/^"|"$/g, "").replace(/[\r\n]+/g, " ").trim();
  if (!cleaned || /^campusbridge$/i.test(cleaned)) {
    return "CampusSphere";
  }
  return cleaned;
}

export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

/**
 * Encodes non-ASCII header text as RFC 2047 UTF-8 Base64 words capped <= 75 chars,
 * working around worker-mailer's unsplit encoded-word bug on Unicode subjects.
 */
export function encodeRfc2047Header(text: string): string {
  const cleaned = sanitizeHeaderValue(text);
  const hasNonAscii = Array.from(cleaned).some((ch) => (ch.codePointAt(0) ?? 0) > 127);
  if (!hasNonAscii) {
    return cleaned;
  }

  const encoder = new TextEncoder();
  const maxChunkBytes = 42; // 42 bytes -> 56 Base64 chars + 12 wrapper chars = 68 <= 75 RFC 2047 limit
  const encodedWords: string[] = [];
  let currentChars = "";
  let currentBytes = 0;

  for (const ch of cleaned) {
    const chBytes = encoder.encode(ch).length;
    if (currentBytes + chBytes > maxChunkBytes && currentChars.length > 0) {
      const b64 = Buffer.from(encoder.encode(currentChars)).toString("base64");
      encodedWords.push(`=?UTF-8?B?${b64}?=`);
      currentChars = ch;
      currentBytes = chBytes;
    } else {
      currentChars += ch;
      currentBytes += chBytes;
    }
  }

  if (currentChars.length > 0) {
    const b64 = Buffer.from(encoder.encode(currentChars)).toString("base64");
    encodedWords.push(`=?UTF-8?B?${b64}?=`);
  }

  return encodedWords.join("\r\n ");
}

export function parseFromAddress(raw: string | undefined, fallbackEmail: string): { name: string; email: string } {
  if (!raw || !raw.trim()) {
    return { name: "CampusSphere", email: fallbackEmail };
  }
  const match = raw.trim().match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    return {
      name: normalizeSenderName(match[1]),
      email: sanitizeHeaderValue(match[2] ?? fallbackEmail),
    };
  }
  return { name: "CampusSphere", email: sanitizeHeaderValue(raw) };
}

export function resolveSmtpClientDomain(env: Pick<Bindings, "WEB_ORIGIN">, fallbackEmail?: string): string {
  const origins = (env.WEB_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.includes("*"));

  for (const candidate of origins) {
    try {
      const hostname = new URL(candidate).hostname.toLowerCase();
      if (hostname && hostname !== "localhost" && hostname !== "127.0.0.1" && hostname.includes(".")) {
        return hostname;
      }
    } catch {
      // Ignore malformed origin candidate
    }
  }

  const senderDomain = fallbackEmail?.split("@")[1]?.trim().toLowerCase();
  if (senderDomain && senderDomain !== "gmail.com" && senderDomain.includes(".")) {
    return senderDomain;
  }

  return "campussphere.pages.dev";
}

export function resolveDistinctReplyTo(raw: string | undefined, fromEmail: string): { name?: string; email: string } | undefined {
  if (!raw || !raw.trim()) {
    return undefined;
  }
  const match = raw.trim().match(/^(.*?)\s*<([^>]+)>$/);
  const email = sanitizeHeaderValue(match ? (match[2] ?? "") : raw);
  if (!email || email.toLowerCase() === fromEmail.trim().toLowerCase()) {
    return undefined;
  }
  const name = match?.[1] ? normalizeSenderName(match[1]) : undefined;
  return name ? { name, email } : { email };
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
  const replyTo = resolveDistinctReplyTo(env.EMAIL_REPLY_TO, from.email);
  const clientDomain = resolveSmtpClientDomain(env, from.email);

  const { WorkerMailer } = await import("worker-mailer");
  await WorkerMailer.send(
    {
      host,
      port,
      secure,
      startTls: !secure,
      name: clientDomain,
      credentials: {
        username: user,
        password: pass,
      },
      authType: ["plain", "login"],
    },
    {
      from,
      to: msg.to,
      ...(replyTo ? { reply: replyTo } : {}),
      subject: sanitizeHeaderValue(msg.subject),
      headers: {
        Subject: encodeRfc2047Header(msg.subject),
        "Auto-Submitted": "auto-generated",
        "X-Auto-Response-Suppress": "All",
      },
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
  const parsedFrom = parseFromAddress(env.EMAIL_FROM, "onboarding@resend.dev");
  const from = `${parsedFrom.name} <${parsedFrom.email}>`;
  const replyTo = resolveDistinctReplyTo(env.EMAIL_REPLY_TO, parsedFrom.email);

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [msg.to],
      ...(replyTo ? { reply_to: replyTo.email } : {}),
      subject: sanitizeHeaderValue(msg.subject),
      headers: {
        "Auto-Submitted": "auto-generated",
        "X-Auto-Response-Suppress": "All",
      },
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
    disableRetryEnqueue?: boolean;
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

    if (!params.disableRetryEnqueue) {
      await enqueueBackgroundJob(db, env, {
        tenantId: params.tenantId ?? null,
        jobType: "email.retry",
        payload: {
          tenantId: params.tenantId ?? null,
          to: params.to,
          templateKey: params.templateKey,
          subject: params.subject,
          html: params.html,
          text: params.text,
        },
        runAfter: new Date(Date.now() + 5 * 60 * 1000),
      }).catch(() => undefined);
    }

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
