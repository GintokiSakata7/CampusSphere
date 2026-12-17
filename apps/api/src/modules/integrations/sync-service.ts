import {
  applications,
  applicationStageHistory,
  batches,
  companies,
  createDatabase,
  departments,
  driveEligibilityRules,
  driveGoogleFormLinks,
  driveGoogleSheetDestinations,
  drives,
  driveStages,
  eligibilityOverrides,
  fileMetadata,
  googleFormResponseReceipts,
  googleOauthConnections,
  googleSyncLogs,
  googleWorkspaceWorkbooks,
  studentAcademicRecords,
  studentProfiles,
  users,
  withTenantTx,
  type CampusBridgeDatabase,
} from "@campusbridge/db";
import { evaluateStudentEligibility, type ActorContext } from "@campusbridge/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import type { Context } from "hono";
import type { Bindings } from "../../env.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import {
  ingestGoogleDriveFilesToBucket,
  type IngestedFormFileRecord,
} from "./drive-file-ingest.js";
import {
  addSpreadsheetTab,
  createAndPopulateSpreadsheet,
  fetchGoogleFormResponses,
  fetchSpreadsheetInfo,
  getValidGoogleAccessToken,
  replaceSpreadsheetTab,
  type ParsedGoogleFormResponse,
} from "./google-client.js";

export function safeDriveTabName(companyName: string, driveTitle: string, requestedName?: string): string {
  const raw = requestedName && requestedName !== "Applicants" ? requestedName : `${companyName} - ${driveTitle}`;
  const cleaned = raw.replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").trim();
  return (cleaned || "Drive Applicants").slice(0, 95);
}

export function uniqueDriveTabName(baseName: string, existingNames: string[]): string {
  const names = new Set(existingNames.map((name) => name.toLocaleLowerCase()));
  if (!names.has(baseName.toLocaleLowerCase())) return baseName;
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${baseName.slice(0, 90)} (${suffix})`;
    if (!names.has(candidate.toLocaleLowerCase())) return candidate;
  }
  throw new Error("Unable to allocate a unique Google Sheet tab name.");
}

export type SyncActor = ActorContext;

export interface FormSyncStats {
  total_fetched: number;
  matched: number;
  created: number;
  updated_existing: number;
  skipped: number;
}

/**
 * Reconciles fetched Google Form responses for a single linked form into the canonical
 * `applications`, `application_stage_history`, and `google_form_response_receipts` tables.
 * Enforces the exact same eligibility rules (`evaluateStudentEligibility`) as in-app Apply.
 */
export async function syncFetchedGoogleFormResponsesTx(params: {
  tx: CampusBridgeDatabase;
  tenantId: string;
  link: typeof driveGoogleFormLinks.$inferSelect;
  responses: ParsedGoogleFormResponse[];
  actor: SyncActor;
  ingestedFiles?: Map<string, Map<string, IngestedFormFileRecord>>;
}): Promise<FormSyncStats> {
  const { tx, tenantId, link, responses, actor, ingestedFiles } = params;

  const [driveRow] = await tx
    .select()
    .from(drives)
    .where(and(eq(drives.tenantId, tenantId), eq(drives.id, link.driveId)))
    .limit(1);
  if (!driveRow) {
    return { total_fetched: 0, matched: 0, created: 0, updated_existing: 0, skipped: 0 };
  }

  const [ruleRow] = await tx
    .select()
    .from(driveEligibilityRules)
    .where(and(eq(driveEligibilityRules.tenantId, tenantId), eq(driveEligibilityRules.driveId, link.driveId)))
    .limit(1);

  const [firstStage] = await tx
    .select()
    .from(driveStages)
    .where(and(eq(driveStages.tenantId, tenantId), eq(driveStages.driveId, link.driveId)))
    .orderBy(asc(driveStages.sequenceOrder))
    .limit(1);

  const roster = await tx
    .select({
      profile: studentProfiles,
      academics: studentAcademicRecords,
      email: users.email,
    })
    .from(studentProfiles)
    .innerJoin(users, eq(studentProfiles.userId, users.id))
    .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
    .where(eq(studentProfiles.tenantId, tenantId));

  const byEmail = new Map(roster.map((r) => [r.email.toLowerCase(), r]));
  const byRoll = new Map(roster.map((r) => [r.profile.rollNumber.toUpperCase(), r]));

  let matched = 0;
  let created = 0;
  let updatedExisting = 0;
  let skipped = 0;
  let sawUnmatchedResponse = false;

  for (const resp of responses) {
    if (!resp.response_id) {
      skipped += 1;
      continue;
    }
    const submittedAt = new Date(resp.last_submitted_time);
    const safeSubmittedAt = Number.isNaN(submittedAt.getTime()) ? new Date() : submittedAt;

    const [receipt] = await tx
      .select()
      .from(googleFormResponseReceipts)
      .where(
        and(
          eq(googleFormResponseReceipts.tenantId, tenantId),
          eq(googleFormResponseReceipts.formLinkId, link.id),
          eq(googleFormResponseReceipts.responseId, resp.response_id)
        )
      )
      .limit(1);

    if (
      receipt &&
      (receipt.processingStatus === "processed" || receipt.processingStatus === "skipped") &&
      receipt.lastSubmittedAt.getTime() >= safeSubmittedAt.getTime()
    ) {
      continue;
    }

    const rawKey = link.identityQuestionId
      ? resp.answers_by_question_id[link.identityQuestionId]
      : resp.respondent_email;

    const student =
      link.matchKey === "roll_number"
        ? byRoll.get((rawKey ?? "").trim().toUpperCase())
        : byEmail.get((rawKey ?? resp.respondent_email ?? "").trim().toLowerCase());

    if (!student) {
      skipped += 1;
      sawUnmatchedResponse = true;
      const receiptValues = {
        lastSubmittedAt: safeSubmittedAt,
        applicationId: null,
        processingStatus: "unmatched",
        processedAt: null,
        updatedAt: new Date(),
      };
      if (receipt) {
        await tx
          .update(googleFormResponseReceipts)
          .set(receiptValues)
          .where(eq(googleFormResponseReceipts.id, receipt.id));
      } else {
        await tx.insert(googleFormResponseReceipts).values({
          tenantId,
          formLinkId: link.id,
          responseId: resp.response_id,
          ...receiptValues,
        });
      }
      continue;
    }

    matched += 1;

    const mappedAnswers: Record<string, string> = {};
    for (const m of link.questionMappings) {
      const v = resp.answers_by_question_id[m.questionId];
      if (v !== undefined) mappedAnswers[m.targetKey] = v;
    }

    const respIngested = ingestedFiles?.get(resp.response_id);
    const ingestedResume = respIngested?.get("resume_url");
    const ingestedPhoto = respIngested?.get("photo_url");
    if (respIngested) {
      for (const [targetKey, rec] of respIngested.entries()) {
        if (targetKey !== "resume_url" && targetKey !== "photo_url") {
          mappedAnswers[targetKey] = `file:${rec.fileId}`;
          mappedAnswers[`${targetKey}_source_url`] = rec.sourceUrl;
        }
      }
      if (ingestedPhoto) {
        mappedAnswers.photo_file_id = ingestedPhoto.fileId;
      }
    }

    const persistIngestedFiles = async () => {
      if (!respIngested || respIngested.size === 0) return;
      for (const rec of respIngested.values()) {
        await tx
          .insert(fileMetadata)
          .values({
            id: rec.fileId,
            tenantId,
            ownerUserId: rec.ownerUserId,
            category: rec.category,
            r2ObjectKey: rec.r2ObjectKey,
            originalFilename: rec.originalFilename,
            mimeType: rec.mimeType,
            sizeBytes: rec.sizeBytes,
            uploadStatus: "active",
            scanStatus: rec.scanOutcome.scan_status,
            scanProvider: rec.scanOutcome.scan_provider,
            scanSummary: rec.scanOutcome.scan_summary,
            scannedAt: new Date(),
          })
          .onConflictDoNothing();
      }
      if (ingestedResume && !student.profile.primaryResumeFileId) {
        await tx
          .update(studentProfiles)
          .set({ primaryResumeFileId: ingestedResume.fileId })
          .where(and(eq(studentProfiles.tenantId, tenantId), eq(studentProfiles.id, student.profile.id)));
        student.profile.primaryResumeFileId = ingestedResume.fileId;
      }
    };

    const [existingApp] = await tx
      .select()
      .from(applications)
      .where(
        and(
          eq(applications.tenantId, tenantId),
          eq(applications.driveId, link.driveId),
          eq(applications.studentId, student.profile.id)
        )
      )
      .limit(1);

    let resultingApplicationId: string | null = existingApp?.id ?? null;
    let responseProcessed = false;

    if (existingApp) {
      await persistIngestedFiles();
      await tx
        .update(applications)
        .set({
          resumeFileId: ingestedResume?.fileId ?? existingApp.resumeFileId,
          customAnswers: { ...existingApp.customAnswers, ...mappedAnswers },
          externalConfirmedAt: link.autoConfirmExternal ? new Date() : existingApp.externalConfirmedAt,
        })
        .where(eq(applications.id, existingApp.id));
      updatedExisting += 1;
      responseProcessed = true;
    } else if (driveRow.status === "registration_open") {
      const [ov] = await tx
        .select()
        .from(eligibilityOverrides)
        .where(
          and(
            eq(eligibilityOverrides.tenantId, tenantId),
            eq(eligibilityOverrides.driveId, link.driveId),
            eq(eligibilityOverrides.studentId, student.profile.id)
          )
        )
        .limit(1);

      const cgpa = Number(student.academics?.currentCgpa ?? 0);
      const backlogs = student.academics?.activeBacklogs ?? 0;
      const evalRes = evaluateStudentEligibility(
        {
          branchId: student.profile.branchId,
          batchId: student.profile.batchId,
          currentCgpa: cgpa,
          activeBacklogs: backlogs,
          academicStatus: student.profile.academicStatus,
          participationStatus: student.profile.participationStatus,
          placementStatus: student.profile.placementStatus,
          hasPrimaryResume: Boolean(student.profile.primaryResumeFileId || ingestedResume),
        },
        ruleRow
          ? {
              minCgpa: Number(ruleRow.minCgpa),
              maxActiveBacklogs: ruleRow.maxActiveBacklogs,
              allowedBranchIds: ruleRow.allowedBranchIds ?? null,
              allowedBatchIds: ruleRow.allowedBatchIds ?? null,
              placedStudentPolicy: ruleRow.placedStudentPolicy,
              requireResume: ruleRow.requireResume,
            }
          : null,
        ov ? { overrideType: ov.overrideType as "force_eligible" | "force_ineligible", reason: ov.reason } : null
      );

      if (!evalRes.isEligible) {
        skipped += 1;
        const receiptValues = {
          lastSubmittedAt: safeSubmittedAt,
          applicationId: null,
          processingStatus: "skipped",
          processedAt: new Date(),
          updatedAt: new Date(),
        };
        if (receipt) {
          await tx
            .update(googleFormResponseReceipts)
            .set(receiptValues)
            .where(eq(googleFormResponseReceipts.id, receipt.id));
        } else {
          await tx.insert(googleFormResponseReceipts).values({
            tenantId,
            formLinkId: link.id,
            responseId: resp.response_id,
            ...receiptValues,
          });
        }
        continue;
      }

      await persistIngestedFiles();
      const [createdApplication] = await tx
        .insert(applications)
        .values({
          tenantId,
          driveId: link.driveId,
          studentId: student.profile.id,
          resumeFileId: ingestedResume?.fileId ?? student.profile.primaryResumeFileId,
          status: "submitted",
          currentStageId: firstStage?.id ?? null,
          customAnswers: mappedAnswers,
          externalConfirmedAt: link.autoConfirmExternal ? new Date() : null,
          eligibilitySnapshot: {
            current_cgpa: cgpa,
            active_backlogs: backlogs,
            branch_id: student.profile.branchId,
            batch_id: student.profile.batchId,
            overridden: evalRes.overridden,
            override_reason: evalRes.overrideReason,
            evaluated_at: new Date().toISOString(),
          },
        })
        .returning({ id: applications.id });

      resultingApplicationId = createdApplication?.id ?? null;
      if (resultingApplicationId && firstStage) {
        await tx.insert(applicationStageHistory).values({
          tenantId,
          applicationId: resultingApplicationId,
          driveStageId: firstStage.id,
          outcome: "pending",
          remarks: "Imported from linked Google Form",
          updatedByUserId: actor.userId,
          updatedByRole: actor.role,
        });
      }
      responseProcessed = Boolean(resultingApplicationId);
      if (responseProcessed) created += 1;
    } else {
      skipped += 1;
    }

    const receiptValues = {
      lastSubmittedAt: safeSubmittedAt,
      applicationId: resultingApplicationId,
      processingStatus: responseProcessed ? "processed" : "skipped",
      processedAt: responseProcessed ? new Date() : null,
      updatedAt: new Date(),
    };
    if (receipt) {
      await tx
        .update(googleFormResponseReceipts)
        .set(receiptValues)
        .where(eq(googleFormResponseReceipts.id, receipt.id));
    } else {
      await tx.insert(googleFormResponseReceipts).values({
        tenantId,
        formLinkId: link.id,
        responseId: resp.response_id,
        ...receiptValues,
      });
    }
  }

  const now = new Date();
  await tx
    .update(driveGoogleFormLinks)
    .set({
      lastSyncedAt: sawUnmatchedResponse ? link.lastSyncedAt : now,
      lastSyncError: null,
      updatedAt: now,
    })
    .where(eq(driveGoogleFormLinks.id, link.id));

  if (responses.length > 0 || created > 0 || matched > 0) {
    await tx.insert(googleSyncLogs).values({
      tenantId,
      driveId: link.driveId,
      operationType: "form_sync",
      sourceRef: link.formId,
      matchedCount: matched,
      createdCount: created,
      skippedCount: skipped,
      actorUserId: actor.userId,
    });
  }

  return {
    total_fetched: responses.length,
    matched,
    created,
    updated_existing: updatedExisting,
    skipped,
  };
}

/**
 * Exports all canonical applications for a drive (both in-app and Google Form-synced)
 * to the college's Google Workspace workbook tab.
 */
export async function exportDriveApplicationsToSheet(params: {
  tx: CampusBridgeDatabase;
  env: Bindings;
  tenantId: string;
  driveId: string;
  actor: SyncActor;
  tabNameOverride?: string;
  spreadsheetTitle?: string;
  requestId?: string;
}) {
  const { tx, env, tenantId, driveId, actor, tabNameOverride, spreadsheetTitle, requestId } = params;
  const { accessToken } = await getValidGoogleAccessToken(tx, env, tenantId);

  const [driveRow] = await tx
    .select({ drive: drives, companyName: companies.name })
    .from(drives)
    .innerJoin(companies, eq(drives.companyId, companies.id))
    .where(and(eq(drives.tenantId, tenantId), eq(drives.id, driveId)))
    .limit(1);

  if (!driveRow) return { error: "not_found" as const };

  const stages = await tx
    .select()
    .from(driveStages)
    .where(and(eq(driveStages.tenantId, tenantId), eq(driveStages.driveId, driveId)))
    .orderBy(asc(driveStages.sequenceOrder));
  const stageMap = new Map(stages.map((stage) => [stage.id, stage.stageName]));

  const apps = await tx
    .select({
      app: applications,
      rollNumber: studentProfiles.rollNumber,
      fullName: users.fullName,
      email: users.email,
      phone: users.phone,
      deptCode: departments.code,
      batchLabel: batches.label,
      cgpa: studentAcademicRecords.currentCgpa,
      backlogs: studentAcademicRecords.activeBacklogs,
    })
    .from(applications)
    .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
    .innerJoin(users, eq(studentProfiles.userId, users.id))
    .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
    .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
    .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
    .where(and(eq(applications.tenantId, tenantId), eq(applications.driveId, driveId)))
    .orderBy(desc(applications.appliedAt));

  const formReceipts = await tx
    .select({ applicationId: googleFormResponseReceipts.applicationId })
    .from(googleFormResponseReceipts)
    .innerJoin(driveGoogleFormLinks, eq(googleFormResponseReceipts.formLinkId, driveGoogleFormLinks.id))
    .where(and(eq(googleFormResponseReceipts.tenantId, tenantId), eq(driveGoogleFormLinks.driveId, driveId)));
  const formImportedAppIds = new Set(
    formReceipts.map((r) => r.applicationId).filter((id): id is string => Boolean(id))
  );

  const formFields = driveRow.drive.formSchema ?? [];
  const headers = [
    "Application ID",
    "Roll Number",
    "Student Name",
    "Email",
    "Phone",
    "Department",
    "Batch",
    "CGPA",
    "Backlogs",
    "Submission Source",
    "Status",
    "Current Stage",
    "External Form Confirmed",
    "External Confirmation Ref",
    "Applied At",
    ...formFields.map((field) => field.label),
  ];

  const rows = apps.map((row) => [
    row.app.id,
    row.rollNumber,
    row.fullName,
    row.email,
    row.phone ?? "",
    row.deptCode ?? "",
    row.batchLabel ?? "",
    row.cgpa ?? "0.00",
    String(row.backlogs ?? 0),
    formImportedAppIds.has(row.app.id) ? "Google Form" : "CampusSphere App",
    row.app.status,
    row.app.currentStageId ? (stageMap.get(row.app.currentStageId) ?? "") : "",
    row.app.externalConfirmedAt ? "Yes" : "No",
    row.app.externalConfirmationRef ?? "",
    row.app.appliedAt.toISOString(),
    ...formFields.map((field) => String(row.app.customAnswers?.[field.key] ?? "")),
  ]);

  const [existingWorkbook] = await tx
    .select()
    .from(googleWorkspaceWorkbooks)
    .where(eq(googleWorkspaceWorkbooks.tenantId, tenantId))
    .limit(1);
  const [existingDestination] = await tx
    .select()
    .from(driveGoogleSheetDestinations)
    .where(
      and(eq(driveGoogleSheetDestinations.tenantId, tenantId), eq(driveGoogleSheetDestinations.driveId, driveId))
    )
    .limit(1);

  let workbook = existingWorkbook;
  let tabName =
    existingDestination?.tabName ?? safeDriveTabName(driveRow.companyName, driveRow.drive.title, tabNameOverride);
  let spreadsheetUrl: string;
  let spreadsheetId: string;

  if (!workbook) {
    const workbookTitle = spreadsheetTitle ?? "CampusSphere - College Placement Workbook";
    const createdSheet = await createAndPopulateSpreadsheet({
      accessToken,
      title: workbookTitle,
      tabName,
      headers,
      rows,
    });
    const [savedWorkbook] = await tx
      .insert(googleWorkspaceWorkbooks)
      .values({
        tenantId,
        spreadsheetId: createdSheet.spreadsheet_id,
        spreadsheetUrl: createdSheet.spreadsheet_url,
        title: workbookTitle,
        createdByUserId: actor.userId,
      })
      .returning();
    workbook = savedWorkbook!;
    spreadsheetId = createdSheet.spreadsheet_id;
    spreadsheetUrl = createdSheet.spreadsheet_url;
  } else {
    spreadsheetId = workbook.spreadsheetId;
    spreadsheetUrl = workbook.spreadsheetUrl;
    const sheetInfo = await fetchSpreadsheetInfo(accessToken, spreadsheetId);
    if (!existingDestination || !sheetInfo.tabs.some((name) => name === tabName)) {
      tabName = uniqueDriveTabName(tabName, sheetInfo.tabs);
      await addSpreadsheetTab(accessToken, spreadsheetId, tabName);
    }
    await replaceSpreadsheetTab({
      accessToken,
      spreadsheetIdOrUrl: spreadsheetId,
      tabName,
      headers,
      rows,
    });
  }

  const now = new Date();
  if (existingDestination) {
    await tx
      .update(driveGoogleSheetDestinations)
      .set({
        tabName,
        lastExportedAt: now,
        lastExportedRowCount: rows.length,
        updatedAt: now,
      })
      .where(eq(driveGoogleSheetDestinations.id, existingDestination.id));
  } else {
    await tx.insert(driveGoogleSheetDestinations).values({
      tenantId,
      driveId,
      workbookId: workbook!.id,
      tabName,
      lastExportedAt: now,
      lastExportedRowCount: rows.length,
    });
  }

  await tx.insert(googleSyncLogs).values({
    tenantId,
    driveId,
    operationType: existingDestination ? "sheet_refresh_drive" : "sheet_export_drive",
    sourceRef: "applications",
    targetRef: spreadsheetUrl,
    createdCount: rows.length,
    actorUserId: actor.userId,
    summary: { tab_name: tabName, workbook_id: workbook!.id },
  });

  await recordTenantAudit(tx, {
    tenantId,
    actor,
    action: "integrations.drive_sheet_exported",
    resourceType: "drive",
    resourceId: driveId,
    newState: { spreadsheet_id: spreadsheetId, tab_name: tabName, exported_rows: rows.length },
    requestId,
  });

  return {
    error: null,
    spreadsheet_id: spreadsheetId,
    spreadsheet_url: spreadsheetUrl,
    tab_name: tabName,
    exported_rows: rows.length,
    updated_existing_destination: Boolean(existingDestination),
  };
}

/**
 * Best-effort non-blocking refresh of a drive's linked Google Sheet tab when
 * Google Workspace is connected and either a drive destination or tenant workbook exists.
 * Never throws or rolls back core database mutations.
 */
export async function refreshLinkedDriveSheetBestEffort(params: {
  env: Bindings;
  tenantId: string;
  driveId: string;
  actor: SyncActor;
  requestId?: string;
}): Promise<void> {
  const connStr = params.env.HYPERDRIVE?.connectionString ?? params.env.DATABASE_URL;
  if (!connStr) return;

  const { client, db } = createDatabase(connStr);
  try {
    await withTenantTx(db, params.tenantId, async (tx) => {
      const [conn] = await tx
        .select({ id: googleOauthConnections.id })
        .from(googleOauthConnections)
        .where(and(eq(googleOauthConnections.tenantId, params.tenantId), eq(googleOauthConnections.status, "active")))
        .limit(1);
      if (!conn) return;

      const [dest] = await tx
        .select({ id: driveGoogleSheetDestinations.id })
        .from(driveGoogleSheetDestinations)
        .where(
          and(
            eq(driveGoogleSheetDestinations.tenantId, params.tenantId),
            eq(driveGoogleSheetDestinations.driveId, params.driveId)
          )
        )
        .limit(1);

      const [workbook] = dest
        ? [dest]
        : await tx
            .select({ id: googleWorkspaceWorkbooks.id })
            .from(googleWorkspaceWorkbooks)
            .where(eq(googleWorkspaceWorkbooks.tenantId, params.tenantId))
            .limit(1);

      if (!workbook) return;

      await exportDriveApplicationsToSheet({
        tx,
        env: params.env,
        tenantId: params.tenantId,
        driveId: params.driveId,
        actor: params.actor,
        requestId: params.requestId,
      });
    });
  } catch (err) {
    console.warn("Non-blocking drive Google Sheet refresh skipped", {
      driveId: params.driveId,
      tenantId: params.tenantId,
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    await client.end({ timeout: 2 }).catch(() => undefined);
  }
}

export function scheduleBackgroundDriveSheetRefresh(c: Context<AppEnv>, driveId: string): void {
  const actor = c.get("actor");
  if (!actor?.tenantId) return;

  const task = refreshLinkedDriveSheetBestEffort({
    env: c.env,
    tenantId: actor.tenantId,
    driveId,
    actor,
    requestId: c.get("requestId"),
  });

  try {
    c.executionCtx.waitUntil(task);
  } catch {
    void task;
  }
}

/**
 * Refreshes active Google Form links for a drive using already-fetched responses or live fetch.
 */
export async function syncSingleGoogleFormLink(params: {
  tx: CampusBridgeDatabase;
  env: Bindings;
  tenantId: string;
  linkId: string;
  actor: SyncActor;
}): Promise<FormSyncStats | { error: "not_found" }> {
  const { tx, env, tenantId, linkId, actor } = params;
  const [link] = await tx
    .select()
    .from(driveGoogleFormLinks)
    .where(and(eq(driveGoogleFormLinks.tenantId, tenantId), eq(driveGoogleFormLinks.id, linkId)))
    .limit(1);
  if (!link) return { error: "not_found" as const };

  const { accessToken } = await getValidGoogleAccessToken(tx, env, tenantId);
  const responses = await fetchGoogleFormResponses(
    accessToken,
    link.formId,
    link.lastSyncedAt ? new Date(link.lastSyncedAt.getTime() - 5 * 60 * 1000).toISOString() : null
  );

  const roster = await tx
    .select({
      profile: studentProfiles,
      email: users.email,
    })
    .from(studentProfiles)
    .innerJoin(users, eq(studentProfiles.userId, users.id))
    .where(eq(studentProfiles.tenantId, tenantId));

  const existingApps = await tx
    .select({
      studentId: applications.studentId,
      resumeFileId: applications.resumeFileId,
      customAnswers: applications.customAnswers,
    })
    .from(applications)
    .where(and(eq(applications.tenantId, tenantId), eq(applications.driveId, link.driveId)));

  const existingReceipts = await tx
    .select({
      responseId: googleFormResponseReceipts.responseId,
      processingStatus: googleFormResponseReceipts.processingStatus,
      lastSubmittedAt: googleFormResponseReceipts.lastSubmittedAt,
    })
    .from(googleFormResponseReceipts)
    .where(and(eq(googleFormResponseReceipts.tenantId, tenantId), eq(googleFormResponseReceipts.formLinkId, link.id)));

  const receiptMap = new Map(existingReceipts.map((r) => [r.responseId, r]));
  const alreadySettledIds = new Set<string>();
  for (const resp of responses) {
    const r = receiptMap.get(resp.response_id);
    const subMs = Date.parse(resp.last_submitted_time);
    if (
      r &&
      (r.processingStatus === "processed" || r.processingStatus === "skipped") &&
      !Number.isNaN(subMs) &&
      r.lastSubmittedAt.getTime() >= subMs
    ) {
      alreadySettledIds.add(resp.response_id);
    }
  }

  const ingestedFiles = await ingestGoogleDriveFilesToBucket({
    env,
    tenantId,
    link,
    responses,
    accessToken,
    roster,
    alreadyProcessedResponseIds: alreadySettledIds,
    existingAppsByStudentId: new Map(
      existingApps.map((a) => [a.studentId, { resumeFileId: a.resumeFileId, customAnswers: a.customAnswers }])
    ),
  });

  return syncFetchedGoogleFormResponsesTx({
    tx,
    tenantId,
    link,
    responses,
    actor,
    ingestedFiles,
  });
}
