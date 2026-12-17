import type { driveGoogleFormLinks } from "@campusbridge/db";
import type { Bindings } from "../../env.js";
import { inspectObjectBytesSafety, type MalwareScanOutcome } from "../files/scanner.js";
import { createStorageFromEnv, isStorageConfigured, matchesExpectedMagicBytes } from "../files/storage.js";
import type { ParsedGoogleFormResponse } from "./google-client.js";

export const MAX_DRIVE_INGEST_BYTES = 5 * 1024 * 1024; // 5 MB

export type IngestedFileCategory = "resume" | "photo" | "certificate";

export interface IngestedFormFileRecord {
  fileId: string;
  ownerUserId: string;
  category: IngestedFileCategory;
  r2ObjectKey: string;
  originalFilename: string;
  mimeType: "application/pdf" | "image/png" | "image/jpeg";
  sizeBytes: number;
  scanOutcome: MalwareScanOutcome;
  sourceUrl: string;
  driveFileId: string;
}

export interface DriveIngestRosterEntry {
  profile: {
    id: string;
    userId: string;
    rollNumber: string;
    primaryResumeFileId: string | null;
  };
  email: string;
}

export interface ExistingAppFileSnapshot {
  resumeFileId: string | null;
  customAnswers: Record<string, string | number | boolean> | null;
}

const STANDARD_NON_FILE_KEYS = new Set([
  "full_name",
  "roll_number",
  "student_email",
  "phone",
  "department",
  "current_cgpa",
]);

/**
 * Extracts a Google Drive file ID from native fileUploadAnswers URLs or student-pasted Drive links.
 */
export function extractGoogleDriveFileId(rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  const segments = trimmed.split(/[\s,]+/).filter(Boolean);
  for (const part of segments) {
    const filePathMatch = part.match(/https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]{6,128})/i);
    if (filePathMatch?.[1]) return filePathMatch[1];

    const queryIdMatch = part.match(
      /https?:\/\/(?:drive\.google\.com\/(?:open|uc|thumbnail)|drive\.usercontent\.google\.com\/download)\?[^\s#]*?\bid=([a-zA-Z0-9_-]{6,128})/i
    );
    if (queryIdMatch?.[1]) return queryIdMatch[1];
  }
  return null;
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^_+|_+$/g, "");
  return (cleaned || "drive_upload").slice(0, 180);
}

function parseFilenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const utfMatch = header.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1].trim().replace(/^"|"$/g, ""));
    } catch {
      return utfMatch[1].trim().replace(/^"|"$/g, "");
    }
  }
  const plainMatch = header.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
  return plainMatch?.[1]?.trim() || null;
}

function detectAllowedMimeType(
  bytes: Uint8Array,
  category: IngestedFileCategory
): "application/pdf" | "image/png" | "image/jpeg" | null {
  if (category === "resume") {
    return matchesExpectedMagicBytes("application/pdf", bytes) ? "application/pdf" : null;
  }
  if (category === "photo") {
    if (matchesExpectedMagicBytes("image/png", bytes)) return "image/png";
    if (matchesExpectedMagicBytes("image/jpeg", bytes)) return "image/jpeg";
    return null;
  }
  if (matchesExpectedMagicBytes("application/pdf", bytes)) return "application/pdf";
  if (matchesExpectedMagicBytes("image/png", bytes)) return "image/png";
  if (matchesExpectedMagicBytes("image/jpeg", bytes)) return "image/jpeg";
  return null;
}

function defaultExtensionForMime(mimeType: "application/pdf" | "image/png" | "image/jpeg"): string {
  if (mimeType === "application/pdf") return ".pdf";
  if (mimeType === "image/png") return ".png";
  return ".jpg";
}

async function readBoundedBytes(res: Response): Promise<{ bytes: Uint8Array; filenameHint: string | null } | null> {
  const lenHeader = res.headers.get("content-length");
  if (lenHeader) {
    const parsedLen = Number(lenHeader);
    if (Number.isFinite(parsedLen) && parsedLen > MAX_DRIVE_INGEST_BYTES) {
      return null;
    }
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength === 0 || buf.byteLength > MAX_DRIVE_INGEST_BYTES) {
    return null;
  }
  return {
    bytes: new Uint8Array(buf),
    filenameHint: parseFilenameFromDisposition(res.headers.get("content-disposition")),
  };
}

async function downloadGoogleDriveFileBytes(
  driveFileId: string,
  accessToken: string | null
): Promise<{ bytes: Uint8Array; filenameHint: string | null } | null> {
  if (accessToken) {
    try {
      const apiUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media&supportsAllDrives=true`;
      const res = await fetch(apiUrl, {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const result = await readBoundedBytes(res);
        if (result) return result;
      }
    } catch {
      // Fall through to public export/download link below
    }
  }

  try {
    const publicUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveFileId)}`;
    const res = await fetch(publicUrl, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    return await readBoundedBytes(res);
  } catch {
    return null;
  }
}

function resolveCategoryForTargetKey(targetKey: string, driveFileFieldKeys?: Set<string>): IngestedFileCategory | null {
  if (targetKey === "resume_url") return "resume";
  if (targetKey === "photo_url") return "photo";
  if (STANDARD_NON_FILE_KEYS.has(targetKey)) return null;
  if (!driveFileFieldKeys || driveFileFieldKeys.has(targetKey)) return "certificate";
  return "certificate";
}

/**
 * Downloads Google Drive files referenced by Google Form submissions (either via native
 * `fileUploadAnswers` or pasted `drive.google.com` links), verifies magic bytes and safety,
 * and uploads them directly into CampusSphere's configured S3/R2 object storage bucket.
 *
 * Non-blocking: unreachable/private Drive files or invalid payloads are skipped safely
 * so the surrounding form application sync always completes cleanly.
 */
export async function ingestGoogleDriveFilesToBucket(params: {
  env: Bindings;
  tenantId: string;
  link: typeof driveGoogleFormLinks.$inferSelect;
  responses: ParsedGoogleFormResponse[];
  accessToken: string | null;
  roster: DriveIngestRosterEntry[];
  alreadyProcessedResponseIds?: Set<string>;
  existingAppsByStudentId?: Map<string, ExistingAppFileSnapshot>;
  driveFileFieldKeys?: Set<string>;
}): Promise<Map<string, Map<string, IngestedFormFileRecord>>> {
  const ingestedByResponse = new Map<string, Map<string, IngestedFormFileRecord>>();
  if (!isStorageConfigured(params.env) || params.responses.length === 0) {
    return ingestedByResponse;
  }

  let storage;
  try {
    storage = createStorageFromEnv(params.env);
  } catch {
    return ingestedByResponse;
  }

  const byEmail = new Map(params.roster.map((r) => [r.email.toLowerCase(), r]));
  const byRoll = new Map(params.roster.map((r) => [r.profile.rollNumber.toUpperCase(), r]));
  const downloadCache = new Map<string, Promise<{ bytes: Uint8Array; filenameHint: string | null } | null>>();

  const getBytesCached = (driveFileId: string) => {
    let pending = downloadCache.get(driveFileId);
    if (!pending) {
      pending = downloadGoogleDriveFileBytes(driveFileId, params.accessToken);
      downloadCache.set(driveFileId, pending);
    }
    return pending;
  };

  for (const resp of params.responses) {
    if (!resp.response_id || params.alreadyProcessedResponseIds?.has(resp.response_id)) {
      continue;
    }

    const rawIdentity = params.link.identityQuestionId
      ? resp.answers_by_question_id[params.link.identityQuestionId]
      : resp.respondent_email;

    const student =
      params.link.matchKey === "roll_number"
        ? byRoll.get((rawIdentity ?? "").trim().toUpperCase())
        : byEmail.get((rawIdentity ?? resp.respondent_email ?? "").trim().toLowerCase());

    if (!student) continue;

    const existingApp = params.existingAppsByStudentId?.get(student.profile.id);
    const responseIngested = new Map<string, IngestedFormFileRecord>();

    for (const mapping of params.link.questionMappings) {
      const rawAnswer = resp.answers_by_question_id[mapping.questionId];
      if (!rawAnswer) continue;

      const driveFileId = extractGoogleDriveFileId(rawAnswer);
      if (!driveFileId) continue;

      const category = resolveCategoryForTargetKey(mapping.targetKey, params.driveFileFieldKeys);
      if (!category) continue;

      // Avoid duplicate uploads when the exact same Drive link was already ingested for this application.
      if (existingApp) {
        const prevCustom = existingApp.customAnswers ?? {};
        if (
          category === "resume" &&
          prevCustom.resume_url === rawAnswer &&
          existingApp.resumeFileId
        ) {
          continue;
        }
        if (
          category === "photo" &&
          prevCustom.photo_url === rawAnswer &&
          typeof prevCustom.photo_file_id === "string" &&
          prevCustom.photo_file_id.length > 0
        ) {
          continue;
        }
        if (
          category === "certificate" &&
          typeof prevCustom[mapping.targetKey] === "string" &&
          String(prevCustom[mapping.targetKey]).startsWith("file:") &&
          prevCustom[`${mapping.targetKey}_source_url`] === rawAnswer
        ) {
          continue;
        }
      }

      const downloaded = await getBytesCached(driveFileId);
      if (!downloaded) continue;

      const detectedMime = detectAllowedMimeType(downloaded.bytes, category);
      if (!detectedMime) {
        console.warn("Skipped Drive file ingestion: magic bytes do not match allowed MIME", {
          tenantId: params.tenantId,
          driveFileId,
          category,
        });
        continue;
      }

      const scanOutcome = inspectObjectBytesSafety(detectedMime, downloaded.bytes);
      if (scanOutcome.scan_status !== "clean") {
        console.warn("Skipped Drive file ingestion due to safety verdict", {
          tenantId: params.tenantId,
          driveFileId,
          category,
          scanStatus: scanOutcome.scan_status,
        });
        continue;
      }

      const fileId = crypto.randomUUID();
      const baseFallbackName =
        category === "resume"
          ? `resume_${student.profile.rollNumber}${defaultExtensionForMime(detectedMime)}`
          : category === "photo"
            ? `photo_${student.profile.rollNumber}${defaultExtensionForMime(detectedMime)}`
            : `${mapping.targetKey}_${student.profile.rollNumber}${defaultExtensionForMime(detectedMime)}`;
      const safeName = sanitizeFilename(downloaded.filenameHint ?? baseFallbackName);
      const objectKey = `tenants/${params.tenantId}/${category}/${student.profile.userId}/${fileId}_${safeName}`;

      try {
        await storage.putObjectBytes(objectKey, detectedMime, downloaded.bytes);
        responseIngested.set(mapping.targetKey, {
          fileId,
          ownerUserId: student.profile.userId,
          category,
          r2ObjectKey: objectKey,
          originalFilename: safeName,
          mimeType: detectedMime,
          sizeBytes: downloaded.bytes.byteLength,
          scanOutcome,
          sourceUrl: rawAnswer,
          driveFileId,
        });
      } catch (err) {
        console.warn("Drive-to-bucket upload failed; keeping raw Drive URL", {
          tenantId: params.tenantId,
          driveFileId,
          category,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (responseIngested.size > 0) {
      ingestedByResponse.set(resp.response_id, responseIngested);
    }
  }

  return ingestedByResponse;
}
