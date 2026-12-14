import { academicYears, backgroundJobs, batches, branches, departments, tenantSettings, withTenantTx } from "@campusbridge/db";
import {
  API_ERROR_CODES,
  AcademicYearCreateSchema,
  BatchCreateSchema,
  BranchCreateSchema,
  DepartmentCreateSchema,
  ReminderPolicyUpdateSchema,
  RetentionExecuteSchema,
  RetentionPolicyUpdateSchema,
} from "@campusbridge/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { resolveTenantAcademicYearId } from "../../lib/academic-year.js";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { processSingleBackgroundJob } from "../jobs/worker.js";
import {
  executeTenantRetentionPolicy,
  normalizeRetentionPolicy,
  previewTenantRetentionPolicy,
} from "./retention.js";

export const orgRouter = new Hono<AppEnv>();

orgRouter.use("/*", requireAuth);

orgRouter.get("/academic-years", requirePermission("org:structure:read"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const rows = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx.select().from(academicYears).where(eq(academicYears.tenantId, actor.tenantId!))
  );
  return c.json({ data: rows });
});

orgRouter.post("/academic-years", requirePermission("org:structure:write"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = AcademicYearCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid academic year input.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [row] = await tx
      .insert(academicYears)
      .values({
        tenantId: actor.tenantId!,
        label: parsed.data.label,
        startsOn: parsed.data.starts_on,
        endsOn: parsed.data.ends_on,
        isCurrent: parsed.data.is_current,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "org.academic_year_created",
      resourceType: "academic_year",
      resourceId: row?.id,
      newState: row,
      requestId: c.get("requestId"),
    });
    return row;
  });

  return c.json({ data: created }, 201);
});

orgRouter.get("/departments", requirePermission("org:structure:read"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const rows = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx.select().from(departments).where(eq(departments.tenantId, actor.tenantId!))
  );
  return c.json({ data: rows });
});

orgRouter.post("/departments", requirePermission("org:structure:write"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = DepartmentCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid department input.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [row] = await tx
      .insert(departments)
      .values({
        tenantId: actor.tenantId!,
        code: parsed.data.code,
        name: parsed.data.name,
      })
      .returning();

    if (row) {
      // Engineering colleges treat departments and branches identically; maintain a 1:1 row automatically.
      await tx
        .insert(branches)
        .values({
          tenantId: actor.tenantId!,
          departmentId: row.id,
          code: row.code,
          name: row.name,
          degreeType: "BTech",
        })
        .onConflictDoNothing();
    }

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "org.department_created",
      resourceType: "department",
      resourceId: row?.id,
      newState: row,
      requestId: c.get("requestId"),
    });
    return row;
  });

  return c.json({ data: created }, 201);
});

orgRouter.get("/branches", requirePermission("org:structure:read"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const rows = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx.select().from(branches).where(eq(branches.tenantId, actor.tenantId!))
  );
  return c.json({ data: rows });
});

orgRouter.post("/branches", requirePermission("org:structure:write"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = BranchCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid branch input.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [dept] = await tx
      .select({ id: departments.id })
      .from(departments)
      .where(and(eq(departments.tenantId, actor.tenantId!), eq(departments.id, parsed.data.department_id)))
      .limit(1);

    if (!dept) return null;

    const [row] = await tx
      .insert(branches)
      .values({
        tenantId: actor.tenantId!,
        departmentId: parsed.data.department_id,
        code: parsed.data.code,
        name: parsed.data.name,
        degreeType: parsed.data.degree_type,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "org.branch_created",
      resourceType: "branch",
      resourceId: row?.id,
      newState: row,
      requestId: c.get("requestId"),
    });
    return row;
  });

  if (!created) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Department not found in this institution.");
  }

  return c.json({ data: created }, 201);
});

orgRouter.get("/batches", requirePermission("org:structure:read"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const rows = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx
      .select()
      .from(batches)
      .where(eq(batches.tenantId, actor.tenantId!))
      .orderBy(asc(batches.graduationYear))
  );
  return c.json({ data: rows });
});

orgRouter.post("/batches", requirePermission("org:structure:write"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = BatchCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid batch input.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const resolvedLabel =
    parsed.data.label ?? `${String(parsed.data.graduation_year - 4).slice(-2)}-${parsed.data.graduation_year}`;

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const academicYearId = await resolveTenantAcademicYearId(tx, actor.tenantId!, {
      explicitYearId: parsed.data.academic_year_id,
      graduationYearHint: parsed.data.graduation_year,
    });

    if (!academicYearId) return null;

    const [row] = await tx
      .insert(batches)
      .values({
        tenantId: actor.tenantId!,
        academicYearId,
        graduationYear: parsed.data.graduation_year,
        label: resolvedLabel,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "org.batch_created",
      resourceType: "batch",
      resourceId: row?.id,
      newState: row,
      requestId: c.get("requestId"),
    });
    return row;
  });

  if (!created) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Academic year not found in this institution.");
  }

  return c.json({ data: created }, 201);
});

orgRouter.get("/retention", requirePermission("org:settings:write"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const summary = await withTenantTx(db, actor.tenantId!, (tx) => previewTenantRetentionPolicy(tx, actor.tenantId!));
  return c.json({ data: summary });
});

orgRouter.put("/retention", requirePermission("org:settings:write"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = RetentionPolicyUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid retention policy payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const updated = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [existing] = await tx
      .select({ retentionPolicy: tenantSettings.retentionPolicy })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, actor.tenantId!))
      .limit(1);

    const prev = normalizeRetentionPolicy(existing?.retentionPolicy);
    const next = {
      graduate_retention_years: parsed.data.graduate_retention_years,
      auto_anonymize: parsed.data.auto_anonymize,
      last_executed_at: prev.last_executed_at,
    };

    await tx
      .update(tenantSettings)
      .set({ retentionPolicy: next, updatedAt: new Date() })
      .where(eq(tenantSettings.tenantId, actor.tenantId!));

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "org.retention_policy_updated",
      resourceType: "tenant_settings",
      resourceId: actor.tenantId!,
      prevState: prev,
      newState: next,
      requestId: c.get("requestId"),
    });

    return previewTenantRetentionPolicy(tx, actor.tenantId!);
  });

  return c.json({ data: updated });
});

orgRouter.post("/retention/execute", requirePermission("org:settings:write"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = RetentionExecuteSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid retention execution payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const outcome = await withTenantTx(db, actor.tenantId!, (tx) =>
    executeTenantRetentionPolicy(tx, {
      tenantId: actor.tenantId!,
      actor,
      reason: parsed.data.reason,
      dryRun: parsed.data.dry_run,
      requestId: c.get("requestId"),
    })
  );

  return c.json({ data: outcome });
});

orgRouter.get("/jobs", requirePermission("org:settings:write"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const rows = await db
    .select({
      id: backgroundJobs.id,
      job_type: backgroundJobs.jobType,
      status: backgroundJobs.status,
      attempts: backgroundJobs.attempts,
      max_attempts: backgroundJobs.maxAttempts,
      run_after: backgroundJobs.runAfter,
      completed_at: backgroundJobs.completedAt,
      last_error: backgroundJobs.lastError,
      created_at: backgroundJobs.createdAt,
    })
    .from(backgroundJobs)
    .where(eq(backgroundJobs.tenantId, actor.tenantId!))
    .orderBy(desc(backgroundJobs.createdAt))
    .limit(30);

  return c.json({ data: rows });
});

orgRouter.post("/jobs/run", requirePermission("org:settings:write"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const due = await db
    .select({ id: backgroundJobs.id })
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.tenantId, actor.tenantId!),
        inArray(backgroundJobs.status, ["pending", "failed"])
      )
    )
    .orderBy(asc(backgroundJobs.createdAt))
    .limit(20);

  let completed = 0;
  let failed = 0;
  for (const job of due) {
    const res = await processSingleBackgroundJob(db, c.env, job.id);
    if (res.status === "completed") completed++;
    else if (res.status === "failed" || res.status === "dead_letter") failed++;
  }

  return c.json({ data: { processed: due.length, completed, failed } });
});

orgRouter.get("/reminder-policy", requirePermission("org:settings:write"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const [row] = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx
      .select({ reminderPolicy: tenantSettings.reminderPolicy })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, actor.tenantId!))
      .limit(1)
  );
  const raw = (row?.reminderPolicy ?? {}) as { hours_before_deadline?: unknown; max_daily_nudges_per_user?: unknown };
  const hours = Array.isArray(raw.hours_before_deadline)
    ? raw.hours_before_deadline.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
    : [48, 12, 2];
  const dailyCap = Math.min(10, Math.max(1, Number(raw.max_daily_nudges_per_user ?? 3) || 3));
  return c.json({ data: { hours_before_deadline: hours, max_daily_nudges_per_user: dailyCap } });
});

orgRouter.put("/reminder-policy", requirePermission("org:settings:write"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = ReminderPolicyUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid reminder policy payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const next = {
    hours_before_deadline: Array.from(new Set(parsed.data.hours_before_deadline)).sort((a, b) => b - a),
    max_daily_nudges_per_user: parsed.data.max_daily_nudges_per_user,
  };

  await withTenantTx(db, actor.tenantId!, async (tx) => {
    await tx
      .update(tenantSettings)
      .set({ reminderPolicy: next, updatedAt: new Date() })
      .where(eq(tenantSettings.tenantId, actor.tenantId!));
    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "org.reminder_policy_updated",
      resourceType: "tenant_settings",
      resourceId: actor.tenantId!,
      newState: next,
      requestId: c.get("requestId"),
    });
  });

  return c.json({ data: next });
});
