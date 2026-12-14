import { sha256Hex } from "./crypto.js";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function toBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function fromBase32(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

function constantTimeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function generateTotpSecret(byteLength = 20): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return toBase32(bytes);
}

export function buildOtpAuthUri(params: { issuer?: string; accountEmail: string; secret: string }): string {
  const issuer = params.issuer ?? "CampusSphere";
  const label = encodeURIComponent(`${issuer}:${params.accountEmail}`);
  const qIssuer = encodeURIComponent(issuer);
  const qSecret = encodeURIComponent(params.secret);
  return `otpauth://totp/${label}?secret=${qSecret}&issuer=${qIssuer}&algorithm=SHA1&digits=6&period=30`;
}

export async function generateTotpCode(secretBase32: string, nowMs = Date.now(), stepOffset = 0): Promise<string> {
  const keyBytes = fromBase32(secretBase32);
  const keyBuf = new ArrayBuffer(keyBytes.byteLength);
  new Uint8Array(keyBuf).set(keyBytes);

  const counter = Math.floor(nowMs / 1000 / 30) + stepOffset;
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const hmacKey = await crypto.subtle.importKey("raw", keyBuf, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, counterBuf));
  const offset = (sig[sig.length - 1] ?? 0) & 0x0f;
  const binary =
    (((sig[offset] ?? 0) & 0x7f) << 24) |
    (((sig[offset + 1] ?? 0) & 0xff) << 16) |
    (((sig[offset + 2] ?? 0) & 0xff) << 8) |
    ((sig[offset + 3] ?? 0) & 0xff);

  return String(binary % 1_000_000).padStart(6, "0");
}

export async function verifyTotpCode(
  secretBase32: string,
  candidateCode: string,
  windowSteps = 1,
  nowMs = Date.now()
): Promise<boolean> {
  const normalized = candidateCode.replace(/\s+/g, "").trim();
  if (!/^\d{6}$/.test(normalized)) return false;

  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const expected = await generateTotpCode(secretBase32, nowMs, offset);
    if (constantTimeStringEqual(normalized, expected)) {
      return true;
    }
  }
  return false;
}

const BACKUP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export async function generateMfaBackupCodes(count = 6): Promise<{ codes: string[]; hashes: string[] }> {
  const codes: string[] = [];
  const hashes: string[] = [];

  for (let i = 0; i < count; i++) {
    const rnd = crypto.getRandomValues(new Uint8Array(8));
    let raw = "";
    for (let j = 0; j < 8; j++) {
      raw += BACKUP_ALPHABET[rnd[j]! % BACKUP_ALPHABET.length];
    }
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    codes.push(formatted);
    hashes.push(await sha256Hex(`backup:${raw}`));
  }

  return { codes, hashes };
}

export async function normalizeAndHashBackupCode(code: string): Promise<string> {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return sha256Hex(`backup:${clean}`);
}
