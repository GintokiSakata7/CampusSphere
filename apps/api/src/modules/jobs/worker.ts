import {
  applications,
  backgroundJobs,
  companies,
  createDatabase,
  driveNudges,
  driveStudentEligibility,
  drives,
  studentProfiles,
  tenantSettings,
  tenants,
  users,
  withTenantTx,
  type CampusBridgeDatabase,
} from "@campusbridge/db";
import { and, asc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import type { Bindings } from "../../env.js";
import { scanUploadedFileById } from "../files/scanner.js";
import { buildPublicAppUrl, sendTrackedEmail } from "../notifications/email.js";
import { buildDriveDeadlineReminderEmail } from "../notifications/templates.js";
import { executeTenantRetentionPolicy, normalizeRetentionPolicy } from "../org/retention.js";
import { enqueueBackgroundJob } from "./enqueue.js";

export interface JobQueueMessage {
  jobId: string;
  jobType?: string;
  tenantId?: string | null;
}

export async function processSingleBackgroundJob(
  db: CampusBridgeDatabase,
  env: Bindings,
  jobId: string
): Promise<{ status: "completed" | "failed" | "dead_letter" | "not_found" }> {
  const [job] = await db.select().from(backgroundJobs).where(eq(backgroundJobs.id, jobId)).limit(1);
  if (!job || job.status === "completed" || job.status === "dead_letter") {
    return { status: job?.status === "completed" ? "completed" : job?.status === "dead_letter" ? "dead_letter" : "not_found" };
  }

  const nextAttempt = job.attempts + 1;
  const now = new Date();
  await db
    .update(backgroundJobs)
    .set({ status: "processing", attempts: nextAttempt, lockedAt: now, updatedAt: now })
    .where(eq(backgroundJobs.id, job.id));

  try {
    const payload = job.payloadJson ?? {};
    if (job.jobType === "file.scan") {
      const tenantId = String(payload.tenantId ?? job.tenantId ?? "");
      const fileId = String(payload.fileId ?? "");
      if (!tenantId || !fileId) {
        throw new Error("Missing tenantId or fileId for file.scan job.");
      }
      await scanUploadedFileById(db, env, tenantId, fileId);
    } else if (job.jobType === "email.retry") {
      const to = String(payload.to ?? "");
      const templateKey = String(payload.templateKey ?? "notification.retry");
      const subject = String(payload.subject ?? "");
      const html = String(payload.html ?? "");
      const text = String(payload.text ?? "");
      const tenantId = typeof payload.tenantId === "string" ? payload.tenantId : job.tenantId ?? null;
      if (!to || !subject) {
        throw new Error("Incomplete email payload in email.retry job.");
      }
      const res = await sendTrackedEmail(db, env, {
        tenantId,
        to,
        templateKey,
        subject,
        html,
        text,
        disableRetryEnqueue: true,
      });
      if (res.status === "failed") {
        throw new Error(res.error ?? "Email retry delivery failed.");
      }
    } else if (job.jobType === "retention.anonymize_graduated") {
      const tenantId = String(payload.tenantId ?? job.tenantId ?? "");
      if (!tenantId) {
        throw new Error("Missing tenantId for retention job.");
      }
      await withTenantTx(db, tenantId, (tx) =>
        executeTenantRetentionPolicy(tx, {
          tenantId,
          actor: null,
          reason: "Scheduled PD-05 graduate data retention archival",
          dryRun: false,
        })
      );
    } else if (job.jobType === "drive.deadline_reminders") {
      const tenantId = String(payload.tenantId ?? job.tenantId ?? "");
      const to = String(payload.to ?? "");
      const collegeName = String(payload.collegeName ?? "CampusSphere");
      const studentName = String(payload.studentName ?? "Student");
      const studentId = String(payload.studentId ?? "");
      const recipientUserId = String(payload.userId ?? "");
      const companyName = String(payload.companyName ?? "");
      const driveTitle = String(payload.driveTitle ?? "");
      const hoursRemaining = Number(payload.hoursRemaining ?? 24);
      const matchedWindow = Number(payload.matchedWindow ?? hoursRemaining);
      const deadlineText = String(payload.deadlineText ?? "");
      const driveId = String(payload.driveId ?? "");

      let skippedByCap = false;
      if (tenantId && studentId && recipientUserId) {
        skippedByCap = await withTenantTx(db, tenantId, async (tx) => {
          const [settingsRow] = await tx
            .select({ reminderPolicy: tenantSettings.reminderPolicy })
            .from(tenantSettings)
            .where(eq(tenantSettings.tenantId, tenantId))
            .limit(1);
          const pol = (settingsRow?.reminderPolicy ?? {}) as { max_daily_nudges_per_user?: unknown };
          const dailyCap = Math.min(10, Math.max(1, Number(pol.max_daily_nudges_per_user ?? 3) || 3));
          const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
          const usedToday = await tx
            .select({ id: driveNudges.id })
            .from(driveNudges)
            .where(
              and(
                eq(driveNudges.tenantId, tenantId),
                eq(driveNudges.recipientUserId, recipientUserId),
                gte(driveNudges.createdAt, since24h)
              )
            );
          return usedToday.length >= dailyCap;
        });
      }

      if (!skippedByCap) {
        const mail = buildDriveDeadlineReminderEmail({
          collegeName,
          studentName,
          companyName,
          driveTitle,
          hoursRemaining,
          deadlineText,
          portalUrl: buildPublicAppUrl(env, `/apply/${driveId}`),
        });
        const res = await sendTrackedEmail(db, env, {
          tenantId: tenantId || null,
          to,
          templateKey: "drive.deadline_reminder",
          ...mail,
          disableRetryEnqueue: true,
        });
        if (res.status === "failed") {
          throw new Error(res.error ?? "Deadline reminder email failed.");
        }
        if (tenantId && studentId && recipientUserId && driveId) {
          const nudgeKind =
            matchedWindow <= 2 ? "deadline_t2" : matchedWindow <= 12 ? "deadline_t12" : "deadline_t48";
          await withTenantTx(db, tenantId, (tx) =>
            tx.insert(driveNudges).values({
              tenantId,
              driveId,
              studentId,
              recipientUserId,
              sentByUserId: null,
              channel: "email",
              nudgeKind,
              emailStatus: res.status === "sent" ? "sent" : "skipped",
            })
          );
        }
      }
    }

    const doneAt = new Date();
    await db
      .update(backgroundJobs)
      .set({
        status: "completed",
        completedAt: doneAt,
        lastError: null,
        updatedAt: doneAt,
      })
      .where(eq(backgroundJobs.id, job.id));

    return { status: "completed" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Background job failed.";
    const exhausted = nextAttempt >= job.maxAttempts;
    const backoffMs = Math.min(60, Math.pow(2, nextAttempt) * 5) * 60 * 1000;
    const updatedAt = new Date();

    await db
      .update(backgroundJobs)
      .set({
        status: exhausted ? "dead_letter" : "failed",
        lastError: message,
        runAfter: new Date(Date.now() + backoffMs),
        updatedAt,
      })
      .where(eq(backgroundJobs.id, job.id));

    return { status: exhausted ? "dead_letter" : "failed" };
  }
}

export async function processDueBackgroundJobs(
  db: CampusBridgeDatabase,
  env: Bindings,
  limit = 25
): Promise<{ processed: number; completed: number; failed: number; dead_letter: number }> {
  const now = new Date();
  const due = await db
    .select({ id: backgroundJobs.id })
    .from(backgroundJobs)
    .where(and(inArray(backgroundJobs.status, ["pending", "failed"]), lte(backgroundJobs.runAfter, now)))
    .orderBy(asc(backgroundJobs.runAfter), asc(backgroundJobs.createdAt))
    .limit(limit);

  let completed = 0;
  let failed = 0;
  let deadLetter = 0;

  for (const row of due) {
    const outcome = await processSingleBackgroundJob(db, env, row.id);
    if (outcome.status === "completed") completed++;
    else if (outcome.status === "dead_letter") deadLetter++;
    else if (outcome.status === "failed") failed++;
  }

  return {
    processed: due.length,
    completed,
    failed,
    dead_letter: deadLetter,
  };
}

/**
 * Enqueues idempotent T-48h/T-12h/T-2h deadline reminder jobs for eligible
 * students who have not yet applied to open drives closing soon.
 */
export async function enqueueDriveDeadlineReminders(db: CampusBridgeDatabase, env: Bindings): Promise<number> {
  const now = new Date();
  const horizon = new Date(now.getTime() + 49 * 60 * 60 * 1000);

  const activeTenants = await db
    .select({
      id: tenants.id,
      name: tenants.name,
      reminderPolicy: tenantSettings.reminderPolicy,
    })
    .from(tenants)
    .innerJoin(tenantSettings, eq(tenants.id, tenantSettings.tenantId))
    .where(eq(tenants.status, "active"));

  let enqueued = 0;

  for (const tenant of activeTenants) {
    const rawPolicy = (tenant.reminderPolicy ?? {}) as { hours_before_deadline?: unknown };
    const windows = Array.isArray(rawPolicy.hours_before_deadline)
      ? rawPolicy.hours_before_deadline.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
      : [48, 12, 2];

    if (windows.length === 0) continue;

    await withTenantTx(db, tenant.id, async (tx) => {
      const openDrives = await tx
        .select({
          id: drives.id,
          title: drives.title,
          registrationEndAt: drives.registrationEndAt,
          companyName: companies.name,
        })
        .from(drives)
        .innerJoin(companies, eq(drives.companyId, companies.id))
        .where(
          and(
            eq(drives.tenantId, tenant.id),
            eq(drives.status, "registration_open"),
            isNotNull(drives.registrationEndAt),
            gte(drives.registrationEndAt, now),
            lte(drives.registrationEndAt, horizon)
          )
        );

      for (const drive of openDrives) {
        if (!drive.registrationEndAt) continue;
        const hoursLeft = Math.ceil((drive.registrationEndAt.getTime() - now.getTime()) / (60 * 60 * 1000));
        const matchedWindow = windows
          .slice()
          .sort((a, b) => a - b)
          .find((w) => hoursLeft <= w);

        if (!matchedWindow) continue;

        const appliedRows = await tx
          .select({ studentId: applications.studentId })
          .from(applications)
          .where(and(eq(applications.tenantId, tenant.id), eq(applications.driveId, drive.id)));
        const appliedSet = new Set(appliedRows.map((a) => a.studentId));

        const eligibleRows = await tx
          .select({
            studentId: studentProfiles.id,
            userId: studentProfiles.userId,
            email: users.email,
            fullName: users.fullName,
          })
          .from(driveStudentEligibility)
          .innerJoin(studentProfiles, eq(driveStudentEligibility.studentId, studentProfiles.id))
          .innerJoin(users, eq(studentProfiles.userId, users.id))
          .where(
            and(
              eq(driveStudentEligibility.tenantId, tenant.id),
              eq(driveStudentEligibility.driveId, drive.id),
              eq(driveStudentEligibility.isEligible, true),
              eq(users.status, "active")
            )
          );

        for (const stu of eligibleRows) {
          if (appliedSet.has(stu.studentId)) continue;
          const jobId = await enqueueBackgroundJob(db, env, {
            tenantId: tenant.id,
            jobType: "drive.deadline_reminders",
            idempotencyKey: `reminder:${drive.id}:T-${matchedWindow}h:${stu.studentId}`,
            payload: {
              tenantId: tenant.id,
              driveId: drive.id,
              studentId: stu.studentId,
              userId: stu.userId,
              collegeName: tenant.name,
              studentName: stu.fullName,
              to: stu.email,
              companyName: drive.companyName,
              driveTitle: drive.title,
              hoursRemaining: hoursLeft,
              matchedWindow,
              deadlineText: drive.registrationEndAt.toISOString(),
            },
          });
          if (jobId) enqueued++;
        }
      }
    });
  }

  return enqueued;
}

export async function enqueueAutoRetentionJobs(db: CampusBridgeDatabase, env: Bindings): Promise<number> {
  const rows = await db
    .select({
      tenantId: tenantSettings.tenantId,
      retentionPolicy: tenantSettings.retentionPolicy,
    })
    .from(tenantSettings)
    .innerJoin(tenants, eq(tenantSettings.tenantId, tenants.id))
    .where(eq(tenants.status, "active"));

  const todayKey = new Date().toISOString().slice(0, 10);
  let enqueued = 0;

  for (const row of rows) {
    const policy = normalizeRetentionPolicy(row.retentionPolicy);
    if (!policy.auto_anonymize) continue;

    const jobId = await enqueueBackgroundJob(db, env, {
      tenantId: row.tenantId,
      jobType: "retention.anonymize_graduated",
      idempotencyKey: `retention:${row.tenantId}:${todayKey}`,
      payload: { tenantId: row.tenantId },
    });
    if (jobId) enqueued++;
  }

  return enqueued;
}

export async function runScheduledCronTick(db: CampusBridgeDatabase, env: Bindings) {
  const remindersEnqueued = await enqueueDriveDeadlineReminders(db, env);
  const retentionEnqueued = await enqueueAutoRetentionJobs(db, env);
  const processed = await processDueBackgroundJobs(db, env, 30);
  return {
    reminders_enqueued: remindersEnqueued,
    retention_enqueued: retentionEnqueued,
    ...processed,
  };
}

export async function handleWorkerQueueBatch(batch: MessageBatch<JobQueueMessage>, env: Bindings): Promise<void> {
  const connStr = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  if (!connStr) return;

  const { client, db } = createDatabase(connStr);
  try {
    for (const msg of batch.messages) {
      const jobId = msg.body?.jobId;
      if (!jobId) {
        msg.ack();
        continue;
      }
      const res = await processSingleBackgroundJob(db, env, jobId);
      if (res.status === "failed") {
        msg.retry();
      } else {
        msg.ack();
      }
    }
  } finally {
    await client.end({ timeout: 2 }).catch(() => undefined);
  }
}

export async function handleWorkerScheduledEvent(env: Bindings): Promise<void> {
  const connStr = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  if (!connStr) return;

  const { client, db } = createDatabase(connStr);
  try {
    await db.execute(sql`SELECT 1`);
    await runScheduledCronTick(db, env);
  } finally {
    await client.end({ timeout: 2 }).catch(() => undefined);
  }
}

export async function runJobByIdInBackground(env: Bindings, jobId: string): Promise<void> {
  const connStr = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  if (!connStr) return;

  const { client, db } = createDatabase(connStr);
  try {
    await processSingleBackgroundJob(db, env, jobId);
  } finally {
    await client.end({ timeout: 2 }).catch(() => undefined);
  }
}
