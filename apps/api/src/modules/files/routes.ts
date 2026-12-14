import {
  applications,
  fileAccessLogs,
  fileMetadata,
  recruiterDriveAssignments,
  recruiters,
  studentProfiles,
  users,
  withTenantTx,
} from "@campusbridge/db";
import { ERROR_CODES, FileUploadIntentSchema, hasPermission } from "@campusbridge/shared";
import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { isStudentInCoordinatorScopes } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { enqueueBackgroundJob } from "../jobs/enqueue.js";
import { runJobByIdInBackground } from "../jobs/worker.js";
import { scanUploadedFileById } from "./scanner.js";
import { createStorageFromEnv, matchesExpectedMagicBytes } from "./storage.js";

export const filesRouter = new Hono<AppEnv>();

filesRouter.use("/*", requireAuth);

function getStorage(c: { env: AppEnv["Bindings"] }) {
  return createStorageFromEnv(c.env);
}

filesRouter.post("/upload-url", async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = FileUploadIntentSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Invalid file upload request.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  if (!actor.tenantId) {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Tenant context required for file uploads.");
  }

  const safeName = parsed.data.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const fileId = crypto.randomUUID();
  const objectKey = `tenants/${actor.tenantId}/${parsed.data.category}/${actor.userId}/${fileId}_${safeName}`;

  const db = c.get("db");
  const [meta] = await withTenantTx(db, actor.tenantId, (tx) =>
    tx
      .insert(fileMetadata)
      .values({
        id: fileId,
        tenantId: actor.tenantId!,
        ownerUserId: actor.userId,
        category: parsed.data.category,
        r2ObjectKey: objectKey,
        originalFilename: safeName,
        mimeType: parsed.data.mime_type,
        sizeBytes: parsed.data.size_bytes,
        uploadStatus: "pending",
      })
      .returning()
  );

  const uploadUrl = await getStorage(c).createSignedUploadUrl(objectKey, parsed.data.mime_type, 300);
  return c.json({ data: { file: meta, upload_url: uploadUrl, expires_in_seconds: 300 } }, 201);
});

filesRouter.post("/:id/confirm", async (c) => {
  const actor = c.get("actor")!;
  const fileId = c.req.param("id");
  const db = c.get("db");

  const [meta] = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx
      .select()
      .from(fileMetadata)
      .where(and(eq(fileMetadata.tenantId, actor.tenantId!), eq(fileMetadata.id, fileId)))
      .limit(1)
  );

  if (!meta) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "File metadata not found.");
  }
  if (meta.ownerUserId !== actor.userId && actor.role !== "tpo") {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Only the file owner or TPO can confirm upload.");
  }

  const headerBytes = await getStorage(c).headObjectMagicBytes(meta.r2ObjectKey);
  if (!headerBytes || !matchesExpectedMagicBytes(meta.mimeType, headerBytes)) {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Uploaded object missing or magic bytes do not match declared MIME type.");
  }

  const [updated] = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx
      .update(fileMetadata)
      .set({ uploadStatus: "active", scanStatus: "pending" })
      .where(and(eq(fileMetadata.tenantId, actor.tenantId!), eq(fileMetadata.id, fileId)))
      .returning()
  );

  const jobId = await enqueueBackgroundJob(db, c.env, {
    tenantId: actor.tenantId!,
    jobType: "file.scan",
    idempotencyKey: `file.scan:${actor.tenantId!}:${fileId}:initial`,
    payload: { tenantId: actor.tenantId!, fileId },
  }).catch(() => null);

  if (jobId) {
    try {
      c.executionCtx.waitUntil(
        runJobByIdInBackground(c.env, jobId).catch((err) =>
          console.warn("Async file scan failed", { fileId, err: String(err) })
        )
      );
    } catch {
      // Tests and non-Worker runtimes without ExecutionContext fall back to queue/cron execution.
    }
  }

  return c.json({ data: updated });
});

filesRouter.post("/:id/scan", async (c) => {
  const actor = c.get("actor")!;
  if (!actor.tenantId) {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Tenant context required.");
  }
  const fileId = c.req.param("id");
  const db = c.get("db");

  const [meta] = await withTenantTx(db, actor.tenantId, (tx) =>
    tx
      .select()
      .from(fileMetadata)
      .where(and(eq(fileMetadata.tenantId, actor.tenantId!), eq(fileMetadata.id, fileId)))
      .limit(1)
  );
  if (!meta) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "File metadata not found.");
  }
  if (meta.ownerUserId !== actor.userId && !hasPermission(actor, "students:read_all")) {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Only the file owner or TPO can run a security scan.");
  }

  const outcome = await scanUploadedFileById(db, c.env, actor.tenantId, fileId);
  const [updated] = await withTenantTx(db, actor.tenantId, (tx) =>
    tx
      .select()
      .from(fileMetadata)
      .where(and(eq(fileMetadata.tenantId, actor.tenantId!), eq(fileMetadata.id, fileId)))
      .limit(1)
  );
  return c.json({ data: { file: updated, scan: outcome } });
});

filesRouter.get("/scans", async (c) => {
  const actor = c.get("actor")!;
  if (!actor.tenantId) {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Tenant context required.");
  }
  const canViewAll = hasPermission(actor, "students:read_all");
  const db = c.get("db");

  const rows = await withTenantTx(db, actor.tenantId, (tx) =>
    tx
      .select({
        id: fileMetadata.id,
        original_filename: fileMetadata.originalFilename,
        category: fileMetadata.category,
        mime_type: fileMetadata.mimeType,
        size_bytes: fileMetadata.sizeBytes,
        upload_status: fileMetadata.uploadStatus,
        scan_status: fileMetadata.scanStatus,
        scan_provider: fileMetadata.scanProvider,
        scan_summary: fileMetadata.scanSummary,
        scanned_at: fileMetadata.scannedAt,
        created_at: fileMetadata.createdAt,
        owner_name: users.fullName,
        owner_email: users.email,
      })
      .from(fileMetadata)
      .innerJoin(users, eq(fileMetadata.ownerUserId, users.id))
      .where(
        canViewAll
          ? eq(fileMetadata.tenantId, actor.tenantId!)
          : and(eq(fileMetadata.tenantId, actor.tenantId!), eq(fileMetadata.ownerUserId, actor.userId))
      )
      .orderBy(desc(fileMetadata.createdAt))
      .limit(50)
  );

  return c.json({ data: rows });
});

filesRouter.get("/:id/download-url", async (c) => {
  const actor = c.get("actor")!;
  const fileId = c.req.param("id");
  const db = c.get("db");

  const check = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [meta] = await tx
      .select()
      .from(fileMetadata)
      .where(and(eq(fileMetadata.tenantId, actor.tenantId!), eq(fileMetadata.id, fileId)))
      .limit(1);

    if (!meta || meta.uploadStatus !== "active") {
      return { status: "not_found" as const };
    }

    if (meta.scanStatus === "flagged") {
      return {
        status: "forbidden" as const,
        reason: meta.scanSummary || "File blocked by security malware scan.",
      };
    }

    if (actor.role === "student" && meta.ownerUserId !== actor.userId) {
      return { status: "forbidden" as const, reason: "Students cannot download peer files." };
    }

    if (actor.role === "coordinator") {
      const [stu] = await tx
        .select()
        .from(studentProfiles)
        .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, meta.ownerUserId)))
        .limit(1);
      const scopes = c.get("coordinatorScopes") ?? [];
      if (!stu || !isStudentInCoordinatorScopes(stu, scopes)) {
        return { status: "forbidden" as const, reason: "File is outside your assigned coordinator scope." };
      }
    }

    if (actor.role === "recruiter") {
      const [rec] = await tx
        .select()
        .from(recruiters)
        .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.membershipId, actor.membershipId!)))
        .limit(1);
      if (!rec) return { status: "forbidden" as const, reason: "Recruiter profile not found." };

      // Verify this file belongs to an applicant in a drive assigned to this recruiter (resume or profile photo)
      const matching = await tx
        .select({ appId: applications.id })
        .from(applications)
        .innerJoin(recruiterDriveAssignments, eq(applications.driveId, recruiterDriveAssignments.driveId))
        .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
        .where(
          and(
            eq(applications.tenantId, actor.tenantId!),
            eq(recruiterDriveAssignments.recruiterId, rec.id),
            eq(studentProfiles.userId, meta.ownerUserId)
          )
        )
        .limit(1);

      const isAllowedCategory =
        matching.length > 0 && (meta.category === "resume" || meta.category === "photo");

      if (!isAllowedCategory) {
        return {
          status: "forbidden" as const,
          reason: "Recruiters can only access resumes and photos of applicants on assigned drives.",
        };
      }
    }

    return { status: "ok" as const, meta };
  });

  if (check.status === "not_found") {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Active file not found.");
  }
  if (check.status === "forbidden") {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, check.reason);
  }

  const downloadUrl = await getStorage(c).createSignedDownloadUrl(check.meta.r2ObjectKey, 120);

  await withTenantTx(db, actor.tenantId!, (tx) =>
    tx.insert(fileAccessLogs).values({
      tenantId: actor.tenantId!,
      fileId: check.meta.id,
      actorUserId: actor.userId,
      action: "download_url",
    })
  );

  return c.json({ data: { download_url: downloadUrl, expires_in_seconds: 120 } });
});
