import {
  batches,
  fileMetadata,
  sessions,
  studentProfiles,
  tenantSettings,
  users,
  type CampusBridgeDatabase,
} from "@campusbridge/db";
import type { ActorContext } from "@campusbridge/shared";
import { and, eq, inArray, lte, ne } from "drizzle-orm";
import { recordTenantAudit } from "../audit/service.js";

export interface RetentionPolicyConfig {
  graduate_retention_years: 3 | 5;
  auto_anonymize: boolean;
  last_executed_at: string | null;
}

export interface RetentionPreviewSummary {
  policy: RetentionPolicyConfig;
  cutoff_graduation_year: number;
  eligible_batches: Array<{
    batch_id: string;
    label: string;
    graduation_year: number;
    student_count: number;
  }>;
  total_eligible_students: number;
  already_archived_students: number;
}

export function normalizeRetentionPolicy(raw: unknown): RetentionPolicyConfig {
  const obj = (raw ?? {}) as Partial<RetentionPolicyConfig>;
  return {
    graduate_retention_years: obj.graduate_retention_years === 3 ? 3 : 5,
    auto_anonymize: Boolean(obj.auto_anonymize),
    last_executed_at: typeof obj.last_executed_at === "string" ? obj.last_executed_at : null,
  };
}

export async function previewTenantRetentionPolicy(
  tx: CampusBridgeDatabase,
  tenantId: string
): Promise<RetentionPreviewSummary> {
  const [settingsRow] = await tx
    .select({ retentionPolicy: tenantSettings.retentionPolicy })
    .from(tenantSettings)
    .where(eq(tenantSettings.tenantId, tenantId))
    .limit(1);

  const policy = normalizeRetentionPolicy(settingsRow?.retentionPolicy);
  const cutoffYear = new Date().getUTCFullYear() - policy.graduate_retention_years;

  const oldBatches = await tx
    .select({
      id: batches.id,
      label: batches.label,
      graduationYear: batches.graduationYear,
    })
    .from(batches)
    .where(and(eq(batches.tenantId, tenantId), lte(batches.graduationYear, cutoffYear)));

  const allOldStudents =
    oldBatches.length === 0
      ? []
      : await tx
          .select({
            id: studentProfiles.id,
            batchId: studentProfiles.batchId,
            academicStatus: studentProfiles.academicStatus,
          })
          .from(studentProfiles)
          .where(
            and(
              eq(studentProfiles.tenantId, tenantId),
              inArray(
                studentProfiles.batchId,
                oldBatches.map((b) => b.id)
              )
            )
          );

  const alreadyArchived = allOldStudents.filter((s) => s.academicStatus === "archived").length;
  const activeToArchive = allOldStudents.filter((s) => s.academicStatus !== "archived");

  const batchSummary = oldBatches.map((b) => ({
    batch_id: b.id,
    label: b.label,
    graduation_year: b.graduationYear,
    student_count: activeToArchive.filter((s) => s.batchId === b.id).length,
  }));

  return {
    policy,
    cutoff_graduation_year: cutoffYear,
    eligible_batches: batchSummary,
    total_eligible_students: activeToArchive.length,
    already_archived_students: alreadyArchived,
  };
}

export async function executeTenantRetentionPolicy(
  tx: CampusBridgeDatabase,
  params: {
    tenantId: string;
    actor: ActorContext | null;
    reason: string;
    dryRun: boolean;
    requestId?: string;
  }
) {
  const preview = await previewTenantRetentionPolicy(tx, params.tenantId);
  if (params.dryRun || preview.total_eligible_students === 0) {
    return {
      executed: false,
      dry_run: params.dryRun,
      anonymized_count: 0,
      purged_files_count: 0,
      preview,
    };
  }

  const batchIds = preview.eligible_batches.map((b) => b.batch_id);
  const targets = await tx
    .select({
      profileId: studentProfiles.id,
      userId: studentProfiles.userId,
      rollNumber: studentProfiles.rollNumber,
    })
    .from(studentProfiles)
    .where(
      and(
        eq(studentProfiles.tenantId, params.tenantId),
        inArray(studentProfiles.batchId, batchIds),
        ne(studentProfiles.academicStatus, "archived")
      )
    );

  const now = new Date();
  let anonymizedCount = 0;
  let purgedFilesCount = 0;

  for (const stu of targets) {
    await tx
      .update(studentProfiles)
      .set({
        academicStatus: "archived",
        archivedAt: now,
        linkedinUrl: null,
        githubUrl: null,
        portfolioUrl: null,
        primaryResumeFileId: null,
        customAttributes: {},
        updatedAt: now,
      })
      .where(and(eq(studentProfiles.tenantId, params.tenantId), eq(studentProfiles.id, stu.profileId)));

    const updatedFiles = await tx
      .update(fileMetadata)
      .set({
        uploadStatus: "purged_retention",
        scanSummary: "Marked purged under graduate data retention policy.",
      })
      .where(and(eq(fileMetadata.tenantId, params.tenantId), eq(fileMetadata.ownerUserId, stu.userId)))
      .returning({ id: fileMetadata.id });
    purgedFilesCount += updatedFiles.length;

    await tx
      .update(users)
      .set({
        fullName: `Archived Graduate (${stu.rollNumber})`,
        email: `archived+${stu.profileId}@anonymized.local`,
        phone: null,
        passwordHash: null,
        status: "archived",
        updatedAt: now,
      })
      .where(eq(users.id, stu.userId));

    await tx.update(sessions).set({ revokedAt: now }).where(eq(sessions.userId, stu.userId));
    anonymizedCount++;
  }

  const nextPolicy: RetentionPolicyConfig = {
    ...preview.policy,
    last_executed_at: now.toISOString(),
  };

  await tx
    .update(tenantSettings)
    .set({
      retentionPolicy: nextPolicy,
      updatedAt: now,
    })
    .where(eq(tenantSettings.tenantId, params.tenantId));

  await recordTenantAudit(tx, {
    tenantId: params.tenantId,
    actor: params.actor,
    action: "retention.graduates_anonymized",
    resourceType: "tenant_settings",
    resourceId: params.tenantId,
    newState: {
      cutoff_graduation_year: preview.cutoff_graduation_year,
      graduate_retention_years: preview.policy.graduate_retention_years,
      anonymized_count: anonymizedCount,
      purged_files_count: purgedFilesCount,
    },
    reason: params.reason,
    requestId: params.requestId,
  });

  return {
    executed: true,
    dry_run: false,
    anonymized_count: anonymizedCount,
    purged_files_count: purgedFilesCount,
    preview: {
      ...preview,
      policy: nextPolicy,
    },
  };
}
