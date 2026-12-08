const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  return base64ToBytes(padded);
}

async function deriveAesKey(masterKey: string, usage: KeyUsage[]): Promise<CryptoKey> {
  const raw = encoder.encode(masterKey);
  const digest = await crypto.subtle.digest("SHA-256", raw);
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, usage);
}

/**
 * Encrypts sensitive OAuth tokens bound to `tenantId` as AES-GCM Additional
 * Authenticated Data (AAD), so ciphertext cannot be decrypted across tenants.
 */
export async function encryptTenantSecret(plaintext: string, masterKey: string, tenantId: string): Promise<string> {
  const key = await deriveAesKey(masterKey, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = encoder.encode(tenantId);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    key,
    encoder.encode(plaintext)
  );
  return `v1.${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(encrypted))}`;
}

export async function decryptTenantSecret(payload: string, masterKey: string, tenantId: string): Promise<string> {
  const parts = payload.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted token envelope.");
  }
  const iv = base64ToBytes(parts[1]!);
  const cipher = base64ToBytes(parts[2]!);
  const key = await deriveAesKey(masterKey, ["decrypt"]);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: encoder.encode(tenantId) },
    key,
    cipher as BufferSource
  );
  return decoder.decode(decrypted);
}

export interface SignedOAuthState {
  tenant_id: string;
  user_id: string;
  return_origin: string;
  exp: number;
}

async function importHmacKey(secret: string, usage: KeyUsage): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage]
  );
}

export async function signOAuthState(payload: SignedOAuthState, secret: string): Promise<string> {
  const data = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret, "sign");
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
  return `${data}.${toBase64Url(sig)}`;
}

export async function verifyOAuthState(token: string, secret: string): Promise<SignedOAuthState | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts as [string, string];
  const key = await importHmacKey(secret, "verify");
  const sigBytes = fromBase64Url(sig);
  const valid = await crypto.subtle.verify("HMAC", key, sigBytes as BufferSource, encoder.encode(data));
  if (!valid) return null;

  try {
    const parsed = JSON.parse(decoder.decode(fromBase64Url(data))) as SignedOAuthState;
    if (!parsed.tenant_id || !parsed.user_id || typeof parsed.exp !== "number" || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
