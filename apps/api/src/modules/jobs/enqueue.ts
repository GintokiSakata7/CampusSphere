import { backgroundJobs, type CampusBridgeDatabase } from "@campusbridge/db";
import type { Bindings } from "../../env.js";

export type BackgroundJobType =
  | "email.retry"
  | "file.scan"
  | "drive.deadline_reminders"
  | "retention.anonymize_graduated";

type DbInsertOnly = Pick<CampusBridgeDatabase, "insert">;

export async function enqueueBackgroundJob(
  db: DbInsertOnly,
  env: Bindings,
  params: {
    tenantId?: string | null;
    jobType: BackgroundJobType;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
    runAfter?: Date;
    maxAttempts?: number;
  }
): Promise<string | null> {
  const inserted = await db
    .insert(backgroundJobs)
    .values({
      tenantId: params.tenantId ?? null,
      jobType: params.jobType,
      payloadJson: params.payload,
      idempotencyKey: params.idempotencyKey ?? null,
      status: "pending",
      attempts: 0,
      maxAttempts: params.maxAttempts ?? 3,
      runAfter: params.runAfter ?? new Date(),
    })
    .onConflictDoNothing({ target: backgroundJobs.idempotencyKey })
    .returning({ id: backgroundJobs.id });

  const jobId = inserted[0]?.id ?? null;
  if (jobId && env.BACKGROUND_QUEUE) {
    try {
      await env.BACKGROUND_QUEUE.send({
        jobId,
        jobType: params.jobType,
        tenantId: params.tenantId ?? null,
      });
    } catch (err) {
      console.warn("BACKGROUND_QUEUE.send failed; job remains queued in DB", {
        jobId,
        jobType: params.jobType,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return jobId;
}
