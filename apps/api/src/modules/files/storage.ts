import { AwsClient } from "aws4fetch";
import type { Bindings } from "../../env.js";

export interface S3StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/**
 * S3-compatible object storage adapter.
 * Works identically with Neon Object Storage (MVP) and Cloudflare R2 (Scale) via env vars.
 */
export class S3StorageAdapter {
  private client: AwsClient;
  private endpoint: string;
  private bucket: string;

  constructor(cfg: S3StorageConfig) {
    this.endpoint = cfg.endpoint.replace(/\/$/, "");
    this.bucket = cfg.bucket;
    this.client = new AwsClient({
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      region: cfg.region || "us-east-1",
      service: "s3",
    });
  }

  private objectUrl(key: string): string {
    return `${this.endpoint}/${this.bucket}/${key}`;
  }

  async createSignedUploadUrl(key: string, mimeType: string, expiresSeconds = 300): Promise<string> {
    const url = new URL(this.objectUrl(key));
    url.searchParams.set("X-Amz-Expires", String(expiresSeconds));
    const signed = await this.client.sign(url.toString(), {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      aws: { signQuery: true },
    });
    return signed.url;
  }

  async createSignedDownloadUrl(key: string, expiresSeconds = 120): Promise<string> {
    const url = new URL(this.objectUrl(key));
    url.searchParams.set("X-Amz-Expires", String(expiresSeconds));
    const signed = await this.client.sign(url.toString(), {
      method: "GET",
      aws: { signQuery: true },
    });
    return signed.url;
  }

  async headObjectMagicBytes(key: string): Promise<Uint8Array | null> {
    const res = await this.client.fetch(this.objectUrl(key), {
      method: "GET",
      headers: { Range: "bytes=0-7" },
    });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }

  async getObjectBytes(key: string): Promise<Uint8Array | null> {
    const res = await this.client.fetch(this.objectUrl(key), {
      method: "GET",
    });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }

  async putObjectBytes(key: string, mimeType: string, bytes: Uint8Array): Promise<void> {
    const bodyCopy = new Uint8Array(bytes.byteLength);
    bodyCopy.set(bytes);
    const res = await this.client.fetch(this.objectUrl(key), {
      method: "PUT",
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(bodyCopy.byteLength),
      },
      body: new Blob([bodyCopy], { type: mimeType }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Bucket upload failed (${res.status}): ${errText.slice(0, 160)}`);
    }
  }
}

export function isStorageConfigured(env: Bindings): boolean {
  const endpoint = env.S3_ENDPOINT ?? env.AWS_ENDPOINT_URL_S3;
  const accessKeyId = env.S3_ACCESS_KEY_ID ?? env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY ?? env.AWS_SECRET_ACCESS_KEY;
  return Boolean(endpoint && accessKeyId && secretAccessKey);
}

export function createStorageFromEnv(env: Bindings): S3StorageAdapter {
  const endpoint = env.S3_ENDPOINT ?? env.AWS_ENDPOINT_URL_S3;
  const bucket = env.S3_BUCKET ?? "resumes";
  const accessKeyId = env.S3_ACCESS_KEY_ID ?? env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY ?? env.AWS_SECRET_ACCESS_KEY;
  const region = env.S3_REGION ?? env.AWS_REGION ?? "ap-southeast-1";

  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error("S3 object storage bindings (Neon Object Storage / R2) are not configured.");
  }
  return new S3StorageAdapter({
    endpoint,
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
  });
}

export function matchesExpectedMagicBytes(mimeType: string, header: Uint8Array): boolean {
  if (header.length < 4) return false;
  if (mimeType === "application/pdf") {
    // %PDF-
    return header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46;
  }
  if (mimeType === "image/png") {
    return header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47;
  }
  if (mimeType === "image/jpeg") {
    return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  }
  return mimeType === "text/csv";
}
