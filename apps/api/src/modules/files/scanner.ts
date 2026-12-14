import {
  auditLogs,
  fileMetadata,
  withTenantTx,
  type CampusBridgeDatabase,
} from "@campusbridge/db";
import { and, eq } from "drizzle-orm";
import type { Bindings } from "../../env.js";
import { createStorageFromEnv, matchesExpectedMagicBytes } from "./storage.js";

export interface MalwareScanOutcome {
  scan_status: "clean" | "flagged" | "error";
  scan_provider: "virustotal" | "clamav_rest" | "heuristic_worker";
  scan_summary: string;
}

function containsAsciiTokenCaseInsensitive(bytes: Uint8Array, token: string): boolean {
  const hay = new TextDecoder("latin1").decode(bytes);
  return hay.toLowerCase().includes(token.toLowerCase());
}

function hasExecutableSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 2) return false;
  // Windows PE MZ header at byte 0 or embedded shell/ELF signatures
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return true;
  if (bytes[0] === 0x23 && bytes[1] === 0x21) return true; // #!
  return false;
}

/**
 * Performs deterministic structural and magic-byte inspection on uploaded bytes.
 * Detects spoofed headers, embedded executables, active PDF script/launch triggers,
 * and image polyglot script markers.
 */
export function inspectObjectBytesSafety(mimeType: string, bytes: Uint8Array): MalwareScanOutcome {
  if (bytes.byteLength === 0) {
    return {
      scan_status: "flagged",
      scan_provider: "heuristic_worker",
      scan_summary: "Empty 0-byte upload rejected by security scanner.",
    };
  }

  if (hasExecutableSignature(bytes)) {
    return {
      scan_status: "flagged",
      scan_provider: "heuristic_worker",
      scan_summary: "Executable binary signature detected inside uploaded file.",
    };
  }

  if (!matchesExpectedMagicBytes(mimeType, bytes)) {
    return {
      scan_status: "flagged",
      scan_provider: "heuristic_worker",
      scan_summary: `File header bytes do not match declared MIME type (${mimeType}).`,
    };
  }

  if (mimeType === "application/pdf") {
    const sample = bytes.byteLength > 512_000 ? bytes.subarray(0, 512_000) : bytes;
    const text = new TextDecoder("latin1").decode(sample);
    const activeMarkers = ["/JavaScript", "/JS ", "/JS\n", "/JS\r", "/Launch", "/RichMedia"];
    const hit = activeMarkers.find((marker) => text.includes(marker));
    if (hit) {
      return {
        scan_status: "flagged",
        scan_provider: "heuristic_worker",
        scan_summary: `Potentially unsafe active PDF action (${hit}) detected.`,
      };
    }

    const tail = new TextDecoder("latin1").decode(bytes.subarray(Math.max(0, bytes.byteLength - 2048)));
    if (!tail.includes("%%EOF")) {
      return {
        scan_status: "flagged",
        scan_provider: "heuristic_worker",
        scan_summary: "PDF file is truncated or missing valid %%EOF trailer.",
      };
    }

    return {
      scan_status: "clean",
      scan_provider: "heuristic_worker",
      scan_summary: `Verified clean PDF structure (${bytes.byteLength} bytes, 0 active script triggers).`,
    };
  }

  if (mimeType === "image/png" || mimeType === "image/jpeg") {
    const checkSlice = bytes.byteLength > 256_000 ? bytes.subarray(0, 256_000) : bytes;
    if (containsAsciiTokenCaseInsensitive(checkSlice, "<script") || containsAsciiTokenCaseInsensitive(checkSlice, "<?php")) {
      return {
        scan_status: "flagged",
        scan_provider: "heuristic_worker",
        scan_summary: "Polyglot HTML/PHP script payload detected inside image file.",
      };
    }
    return {
      scan_status: "clean",
      scan_provider: "heuristic_worker",
      scan_summary: `Verified clean ${mimeType} image (${bytes.byteLength} bytes).`,
    };
  }

  if (mimeType === "text/csv") {
    const hasNul = bytes.some((b) => b === 0);
    if (hasNul) {
      return {
        scan_status: "flagged",
        scan_provider: "heuristic_worker",
        scan_summary: "Binary NUL bytes detected inside CSV upload.",
      };
    }
    return {
      scan_status: "clean",
      scan_provider: "heuristic_worker",
      scan_summary: `Verified clean UTF-8 CSV (${bytes.byteLength} bytes).`,
    };
  }

  return {
    scan_status: "flagged",
    scan_provider: "heuristic_worker",
    scan_summary: `Unsupported MIME type for scan: ${mimeType}.`,
  };
}

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function queryExternalMalwareScanner(
  env: Bindings,
  mimeType: string,
  filename: string,
  bytes: Uint8Array
): Promise<MalwareScanOutcome | null> {
  if (env.CLAMAV_SCAN_URL?.trim()) {
    try {
      const form = new FormData();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      form.append("file", new Blob([copy.buffer], { type: mimeType }), filename);
      const res = await fetch(env.CLAMAV_SCAN_URL.trim(), {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { clean?: boolean; viruses?: string[]; status?: string };
        const infected = body.clean === false || (Array.isArray(body.viruses) && body.viruses.length > 0);
        return {
          scan_status: infected ? "flagged" : "clean",
          scan_provider: "clamav_rest",
          scan_summary: infected
            ? `ClamAV detected threat: ${(body.viruses ?? []).join(", ") || "malware"}.`
            : "ClamAV REST scan passed clean.",
        };
      }
    } catch (err) {
      console.warn("ClamAV REST scan unavailable; falling back to structural inspection", {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (env.VIRUSTOTAL_API_KEY?.trim()) {
    try {
      const sha256 = await sha256HexBytes(bytes);
      const res = await fetch(`https://www.virustotal.com/api/v3/files/${sha256}`, {
        method: "GET",
        headers: { "x-apikey": env.VIRUSTOTAL_API_KEY.trim() },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const payload = (await res.json().catch(() => ({}))) as {
          data?: { attributes?: { last_analysis_stats?: { malicious?: number; suspicious?: number } } };
        };
        const stats = payload.data?.attributes?.last_analysis_stats;
        if (stats) {
          const malicious = Number(stats.malicious ?? 0);
          const suspicious = Number(stats.suspicious ?? 0);
          if (malicious > 0 || suspicious > 0) {
            return {
              scan_status: "flagged",
              scan_provider: "virustotal",
              scan_summary: `VirusTotal flagged hash (${malicious} malicious, ${suspicious} suspicious engines).`,
            };
          }
          return {
            scan_status: "clean",
            scan_provider: "virustotal",
            scan_summary: "VirusTotal hash reputation clean (0 detections) + structural inspection passed.",
          };
        }
      }
    } catch (err) {
      console.warn("VirusTotal lookup failed; falling back to structural inspection", {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return null;
}

/**
 * Downloads stored bytes, runs structural + optional external malware checks,
 * persists `scanStatus` on `file_metadata`, and appends a tenant audit record.
 */
export async function scanUploadedFileById(
  db: CampusBridgeDatabase,
  env: Bindings,
  tenantId: string,
  fileId: string
): Promise<MalwareScanOutcome> {
  const [meta] = await withTenantTx(db, tenantId, (tx) =>
    tx
      .select()
      .from(fileMetadata)
      .where(and(eq(fileMetadata.tenantId, tenantId), eq(fileMetadata.id, fileId)))
      .limit(1)
  );

  if (!meta) {
    return {
      scan_status: "error",
      scan_provider: "heuristic_worker",
      scan_summary: "File metadata record not found during scan.",
    };
  }

  let outcome: MalwareScanOutcome;
  try {
    const bytes = await createStorageFromEnv(env).getObjectBytes(meta.r2ObjectKey);
    if (!bytes) {
      outcome = {
        scan_status: "error",
        scan_provider: "heuristic_worker",
        scan_summary: "Uploaded object could not be retrieved from object storage.",
      };
    } else {
      const localCheck = inspectObjectBytesSafety(meta.mimeType, bytes);
      if (localCheck.scan_status === "flagged") {
        outcome = localCheck;
      } else {
        const externalCheck = await queryExternalMalwareScanner(env, meta.mimeType, meta.originalFilename, bytes);
        outcome = externalCheck ?? localCheck;
      }
    }
  } catch (err) {
    outcome = {
      scan_status: "error",
      scan_provider: "heuristic_worker",
      scan_summary: err instanceof Error ? err.message : "File scan failed unexpectedly.",
    };
  }

  const scannedAt = new Date();
  await withTenantTx(db, tenantId, async (tx) => {
    await tx
      .update(fileMetadata)
      .set({
        scanStatus: outcome.scan_status,
        scanProvider: outcome.scan_provider,
        scanSummary: outcome.scan_summary,
        scannedAt,
      })
      .where(and(eq(fileMetadata.tenantId, tenantId), eq(fileMetadata.id, fileId)));

    await tx.insert(auditLogs).values({
      tenantId,
      actorUserId: meta.ownerUserId,
      actorRole: "system",
      action: outcome.scan_status === "flagged" ? "file.malware_flagged" : "file.scan_completed",
      resourceType: "file",
      resourceId: fileId,
      newState: {
        scan_status: outcome.scan_status,
        scan_provider: outcome.scan_provider,
        scan_summary: outcome.scan_summary,
      },
    });
  });

  return outcome;
}
