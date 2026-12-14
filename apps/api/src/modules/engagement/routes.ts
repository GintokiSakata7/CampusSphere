import {
  announcementReceipts,
  announcements,
  applications,
  batches,
  departments,
  drives,
  mockTestAttempts,
  mockTests,
  studentProfiles,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  AnnouncementCreateSchema,
  MockTestAttemptSubmitSchema,
  MockTestCreateSchema,
  hasPermission,
} from "@campusbridge/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { isStudentInCoordinatorScopes } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";

export const announcementsRouter = new Hono<AppEnv>();
export const mockTestsRouter = new Hono<AppEnv>();

announcementsRouter.use("/*", requireAuth);
mockTestsRouter.use("/*", requireAuth);

announcementsRouter.get("/", async (c) => {
  const actor = c.get("actor")!;
  if (actor.role === "recruiter") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Internal campus announcements are restricted to college staff and students.");
  }

  const db = c.get("db");
  const rows = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const all = await tx
      .select({
        announcement: announcements,
        authorName: users.fullName,
        departmentName: departments.name,
        batchLabel: batches.label,
        driveTitle: drives.title,
      })
      .from(announcements)
      .innerJoin(users, eq(announcements.createdBy, users.id))
      .leftJoin(departments, eq(announcements.targetDepartmentId, departments.id))
      .leftJoin(batches, eq(announcements.targetBatchId, batches.id))
      .leftJoin(drives, eq(announcements.targetDriveId, drives.id))
      .where(eq(announcements.tenantId, actor.tenantId!))
      .orderBy(desc(announcements.isPinned), desc(announcements.createdAt))
      .limit(50);

    if (actor.role === "student") {
      const [stu] = await tx
        .select()
        .from(studentProfiles)
        .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
        .limit(1);
      if (!stu) return [];

      const myApps = await tx
        .select({ driveId: applications.driveId })
        .from(applications)
        .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.studentId, stu.id)));
      const appliedDriveIds = new Set(myApps.map((a) => a.driveId));

      const myReceipts = await tx
        .select({
          announcementId: announcementReceipts.announcementId,
          readAt: announcementReceipts.readAt,
          acknowledgedAt: announcementReceipts.acknowledgedAt,
        })
        .from(announcementReceipts)
        .where(and(eq(announcementReceipts.tenantId, actor.tenantId!), eq(announcementReceipts.userId, actor.userId)));
      const receiptByAnn = new Map(myReceipts.map((r) => [r.announcementId, r]));

      return all
        .filter(({ announcement: a }) => {
          if (a.audience === "staff") return false;
          if (a.audience === "drive_applicants" && a.targetDriveId && !appliedDriveIds.has(a.targetDriveId)) {
            return false;
          }
          if (a.targetDepartmentId && a.targetDepartmentId !== stu.departmentId) return false;
          if (a.targetBatchId && a.targetBatchId !== stu.batchId) return false;
          return true;
        })
        .map((r) => {
          const rec = receiptByAnn.get(r.announcement.id);
          return {
            ...r.announcement,
            authorName: r.authorName,
            departmentName: r.departmentName,
            batchLabel: r.batchLabel,
            driveTitle: r.driveTitle,
            my_read_at: rec?.readAt ?? null,
            my_acknowledged_at: rec?.acknowledgedAt ?? null,
          };
        });
    }

    const receiptRows = await tx
      .select({
        announcementId: announcementReceipts.announcementId,
        userId: announcementReceipts.userId,
        acknowledgedAt: announcementReceipts.acknowledgedAt,
        departmentId: studentProfiles.departmentId,
        branchId: studentProfiles.branchId,
        batchId: studentProfiles.batchId,
        classSection: studentProfiles.classSection,
      })
      .from(announcementReceipts)
      .leftJoin(
        studentProfiles,
        and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, announcementReceipts.userId))
      )
      .where(eq(announcementReceipts.tenantId, actor.tenantId!));

    const scopes = c.get("coordinatorScopes") ?? [];
    const telemetryByAnn = new Map<string, { read_count: number; acknowledged_count: number }>();
    for (const r of receiptRows) {
      if (actor.role === "coordinator") {
        if (
          !r.departmentId ||
          !r.branchId ||
          !r.batchId ||
          !isStudentInCoordinatorScopes(
            {
              departmentId: r.departmentId,
              branchId: r.branchId,
              batchId: r.batchId,
              classSection: r.classSection,
            },
            scopes
          )
        ) {
          continue;
        }
      }
      const cur = telemetryByAnn.get(r.announcementId) ?? { read_count: 0, acknowledged_count: 0 };
      cur.read_count += 1;
      if (r.acknowledgedAt) cur.acknowledged_count += 1;
      telemetryByAnn.set(r.announcementId, cur);
    }

    return all.map((r) => ({
      ...r.announcement,
      authorName: r.authorName,
      departmentName: r.departmentName,
      batchLabel: r.batchLabel,
      driveTitle: r.driveTitle,
      telemetry: telemetryByAnn.get(r.announcement.id) ?? { read_count: 0, acknowledged_count: 0 },
    }));
  });

  return c.json({ data: rows });
});

announcementsRouter.post("/", async (c) => {
  const actor = c.get("actor")!;
  const canSendAll = hasPermission(actor, "announcements:send_all");
  const canSendScoped = hasPermission(actor, "announcements:send_scoped");
  if (!canSendAll && !canSendScoped) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to publish announcements.");
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = AnnouncementCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid announcement payload.", parsed.error.flatten());
  }

  const input = parsed.data;
  if (!canSendAll) {
    if (input.audience === "all_students" || input.audience === "staff") {
      return jsonError(c, 403, API_ERROR_CODES.OUT_OF_SCOPE, "Coordinators can only send department or batch scoped announcements.");
    }
    const scopes = c.get("coordinatorScopes") ?? [];
    const allowedDept = input.target_department_id
      ? scopes.some((s) => s.departmentId === input.target_department_id)
      : false;
    const allowedBatch = input.target_batch_id ? scopes.some((s) => s.batchId === input.target_batch_id) : false;
    if (!allowedDept && !allowedBatch) {
      return jsonError(c, 403, API_ERROR_CODES.OUT_OF_SCOPE, "Selected target cohort is outside your coordinator scope.");
    }
  }

  const db = c.get("db");
  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    if (input.target_department_id) {
      const [d] = await tx
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.tenantId, actor.tenantId!), eq(departments.id, input.target_department_id)))
        .limit(1);
      if (!d) return { error: "invalid_target" as const };
    }
    if (input.target_batch_id) {
      const [b] = await tx
        .select({ id: batches.id })
        .from(batches)
        .where(and(eq(batches.tenantId, actor.tenantId!), eq(batches.id, input.target_batch_id)))
        .limit(1);
      if (!b) return { error: "invalid_target" as const };
    }
    if (input.target_drive_id) {
      const [dr] = await tx
        .select({ id: drives.id })
        .from(drives)
        .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, input.target_drive_id)))
        .limit(1);
      if (!dr) return { error: "invalid_target" as const };
    }

    const [row] = await tx
      .insert(announcements)
      .values({
        tenantId: actor.tenantId!,
        title: input.title,
        body: input.body,
        category: input.category,
        audience: input.audience,
        targetDepartmentId: input.target_department_id ?? null,
        targetBatchId: input.target_batch_id ?? null,
        targetDriveId: input.target_drive_id ?? null,
        isPinned: canSendAll ? input.is_pinned : false,
        createdBy: actor.userId,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "announcement.created",
      resourceType: "announcement",
      resourceId: row!.id,
      newState: { title: input.title, category: input.category, audience: input.audience },
      requestId: c.get("requestId"),
    });

    return { error: null, row: row! };
  });

  if (created.error === "invalid_target") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Target department, batch, or drive not found in this institution.");
  }

  return c.json({ data: created.row }, 201);
});

announcementsRouter.delete("/:id", async (c) => {
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "announcements:send_all")) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Only TPO can delete announcements.");
  }

  const announcementId = c.req.param("id");
  const db = c.get("db");
  const [deleted] = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx
      .delete(announcements)
      .where(and(eq(announcements.tenantId, actor.tenantId!), eq(announcements.id, announcementId)))
      .returning({ id: announcements.id })
  );

  if (!deleted) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Announcement not found.");
  }

  return c.json({ data: { deleted: true } });
});

async function recordAnnouncementInteraction(
  db: NonNullable<AppEnv["Variables"]["db"]>,
  actor: NonNullable<AppEnv["Variables"]["actor"]>,
  announcementId: string,
  acknowledge: boolean,
  requestId?: string
) {
  return withTenantTx(db, actor.tenantId!, async (tx) => {
    const [ann] = await tx
      .select()
      .from(announcements)
      .where(and(eq(announcements.tenantId, actor.tenantId!), eq(announcements.id, announcementId)))
      .limit(1);
    if (!ann) return { error: "not_found" as const };

    if (actor.role === "student") {
      if (ann.audience === "staff") return { error: "forbidden" as const };
      const [stu] = await tx
        .select()
        .from(studentProfiles)
        .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
        .limit(1);
      if (!stu) return { error: "forbidden" as const };
      if (ann.targetDepartmentId && ann.targetDepartmentId !== stu.departmentId) return { error: "forbidden" as const };
      if (ann.targetBatchId && ann.targetBatchId !== stu.batchId) return { error: "forbidden" as const };
      if (ann.audience === "drive_applicants" && ann.targetDriveId) {
        const [appRow] = await tx
          .select({ id: applications.id })
          .from(applications)
          .where(
            and(
              eq(applications.tenantId, actor.tenantId!),
              eq(applications.driveId, ann.targetDriveId),
              eq(applications.studentId, stu.id)
            )
          )
          .limit(1);
        if (!appRow) return { error: "forbidden" as const };
      }
    }

    const now = new Date();
    const [receipt] = await tx
      .insert(announcementReceipts)
      .values({
        tenantId: actor.tenantId!,
        announcementId,
        userId: actor.userId,
        readAt: now,
        acknowledgedAt: acknowledge ? now : null,
      })
      .onConflictDoUpdate({
        target: [announcementReceipts.tenantId, announcementReceipts.announcementId, announcementReceipts.userId],
        set: acknowledge
          ? {
              readAt: sql`COALESCE(${announcementReceipts.readAt}, NOW())`,
              acknowledgedAt: sql`COALESCE(${announcementReceipts.acknowledgedAt}, NOW())`,
            }
          : { readAt: sql`COALESCE(${announcementReceipts.readAt}, NOW())` },
      })
      .returning();

    if (acknowledge) {
      await recordTenantAudit(tx, {
        tenantId: actor.tenantId!,
        actor,
        action: "announcement.acknowledged",
        resourceType: "announcement",
        resourceId: announcementId,
        requestId,
      });
    }

    return { error: null, receipt: receipt! };
  });
}

announcementsRouter.post("/:id/read", async (c) => {
  const actor = c.get("actor")!;
  if (actor.role === "recruiter") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Recruiters cannot access campus announcements.");
  }
  const outcome = await recordAnnouncementInteraction(c.get("db"), actor, c.req.param("id"), false, c.get("requestId"));
  if (outcome.error === "not_found") return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Announcement not found.");
  if (outcome.error === "forbidden") return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Announcement is outside your audience.");
  return c.json({ data: outcome.receipt });
});

announcementsRouter.post("/:id/acknowledge", async (c) => {
  const actor = c.get("actor")!;
  if (actor.role === "recruiter") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Recruiters cannot access campus announcements.");
  }
  const outcome = await recordAnnouncementInteraction(c.get("db"), actor, c.req.param("id"), true, c.get("requestId"));
  if (outcome.error === "not_found") return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Announcement not found.");
  if (outcome.error === "forbidden") return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Announcement is outside your audience.");
  return c.json({ data: outcome.receipt });
});

announcementsRouter.get("/:id/telemetry", async (c) => {
  const actor = c.get("actor")!;
  const canAll = hasPermission(actor, "announcements:send_all");
  const canScoped = hasPermission(actor, "announcements:send_scoped");
  if (!canAll && !canScoped) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to inspect announcement telemetry.");
  }

  const announcementId = c.req.param("id");
  const db = c.get("db");
  const scopes = c.get("coordinatorScopes") ?? [];

  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [ann] = await tx
      .select({ id: announcements.id, title: announcements.title })
      .from(announcements)
      .where(and(eq(announcements.tenantId, actor.tenantId!), eq(announcements.id, announcementId)))
      .limit(1);
    if (!ann) return null;

    const rows = await tx
      .select({
        user_id: announcementReceipts.userId,
        read_at: announcementReceipts.readAt,
        acknowledged_at: announcementReceipts.acknowledgedAt,
        full_name: users.fullName,
        email: users.email,
        roll_number: studentProfiles.rollNumber,
        departmentId: studentProfiles.departmentId,
        branchId: studentProfiles.branchId,
        batchId: studentProfiles.batchId,
        classSection: studentProfiles.classSection,
      })
      .from(announcementReceipts)
      .innerJoin(users, eq(announcementReceipts.userId, users.id))
      .leftJoin(
        studentProfiles,
        and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, announcementReceipts.userId))
      )
      .where(and(eq(announcementReceipts.tenantId, actor.tenantId!), eq(announcementReceipts.announcementId, announcementId)))
      .orderBy(desc(announcementReceipts.acknowledgedAt), desc(announcementReceipts.readAt));

    const visible = canAll
      ? rows
      : rows.filter(
          (r) =>
            r.departmentId &&
            r.branchId &&
            r.batchId &&
            isStudentInCoordinatorScopes(
              {
                departmentId: r.departmentId,
                branchId: r.branchId,
                batchId: r.batchId,
                classSection: r.classSection,
              },
              scopes
            )
        );

    return {
      announcement_id: ann.id,
      title: ann.title,
      read_count: visible.length,
      acknowledged_count: visible.filter((r) => r.acknowledged_at !== null).length,
      readers: visible.map((r) => ({
        user_id: r.user_id,
        full_name: r.full_name,
        email: r.email,
        roll_number: r.roll_number,
        read_at: r.read_at,
        acknowledged_at: r.acknowledged_at,
      })),
    };
  });

  if (!result) return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Announcement not found.");
  return c.json({ data: result });
});

mockTestsRouter.get("/", async (c) => {
  const actor = c.get("actor")!;
  if (actor.role === "recruiter") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Practice mock tests are managed internally by college staff and students.");
  }

  const db = c.get("db");
  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const tests = await tx
      .select({
        test: mockTests,
        departmentName: departments.name,
        batchLabel: batches.label,
      })
      .from(mockTests)
      .leftJoin(departments, eq(mockTests.targetDepartmentId, departments.id))
      .leftJoin(batches, eq(mockTests.targetBatchId, batches.id))
      .where(eq(mockTests.tenantId, actor.tenantId!))
      .orderBy(desc(mockTests.createdAt));

    if (actor.role === "student") {
      const [stu] = await tx
        .select()
        .from(studentProfiles)
        .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
        .limit(1);
      if (!stu) return [];

      const attempts = await tx
        .select()
        .from(mockTestAttempts)
        .where(and(eq(mockTestAttempts.tenantId, actor.tenantId!), eq(mockTestAttempts.studentId, stu.id)))
        .orderBy(desc(mockTestAttempts.submittedAt));

      const attemptByTest = new Map<string, typeof attempts>();
      for (const a of attempts) {
        const arr = attemptByTest.get(a.mockTestId) ?? [];
        arr.push(a);
        attemptByTest.set(a.mockTestId, arr);
      }

      return tests
        .filter(({ test: t }) => {
          if (t.status !== "published") return false;
          if (t.targetDepartmentId && t.targetDepartmentId !== stu.departmentId) return false;
          if (t.targetBatchId && t.targetBatchId !== stu.batchId) return false;
          return true;
        })
        .map(({ test: t, departmentName, batchLabel }) => {
          const myAttempts = attemptByTest.get(t.id) ?? [];
          const hasAttempt = myAttempts.length > 0;
          return {
            id: t.id,
            title: t.title,
            description: t.description,
            topic: t.topic,
            durationMinutes: t.durationMinutes,
            passingScorePct: t.passingScorePct,
            scheduledFor: t.scheduledFor,
            status: t.status,
            departmentName,
            batchLabel,
            questionCount: t.questions.length,
            questions: t.questions.map((q) => ({
              id: q.id,
              prompt: q.prompt,
              options: q.options,
              ...(hasAttempt ? { correct_index: q.correct_index, explanation: q.explanation } : {}),
            })),
            my_attempts: myAttempts,
          };
        });
    }

    const attemptsAll = await tx
      .select({
        mockTestId: mockTestAttempts.mockTestId,
        percentage: mockTestAttempts.percentage,
        passed: mockTestAttempts.passed,
        departmentId: studentProfiles.departmentId,
        branchId: studentProfiles.branchId,
        batchId: studentProfiles.batchId,
        classSection: studentProfiles.classSection,
      })
      .from(mockTestAttempts)
      .innerJoin(studentProfiles, eq(mockTestAttempts.studentId, studentProfiles.id))
      .where(eq(mockTestAttempts.tenantId, actor.tenantId!));

    const scopes = c.get("coordinatorScopes") ?? [];
    const scopedAttempts =
      actor.role === "coordinator" ? attemptsAll.filter((a) => isStudentInCoordinatorScopes(a, scopes)) : attemptsAll;

    return tests.map(({ test: t, departmentName, batchLabel }) => {
      const relevant = scopedAttempts.filter((a) => a.mockTestId === t.id);
      const avgPct =
        relevant.length > 0
          ? Number((relevant.reduce((acc, r) => acc + Number(r.percentage), 0) / relevant.length).toFixed(1))
          : 0;
      const passCount = relevant.filter((r) => r.passed).length;

      return {
        ...t,
        departmentName,
        batchLabel,
        questionCount: t.questions.length,
        attempt_count: relevant.length,
        pass_count: passCount,
        avg_percentage: avgPct,
      };
    });
  });

  return c.json({ data: result });
});

mockTestsRouter.post("/", async (c) => {
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "drives:manage")) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Only Placement Officers can create mock tests.");
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = MockTestCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid mock test payload.", parsed.error.flatten());
  }

  const input = parsed.data;
  for (const [idx, q] of input.questions.entries()) {
    if (q.correct_index >= q.options.length) {
      return jsonError(
        c,
        422,
        API_ERROR_CODES.VALIDATION_ERROR,
        `Question ${idx + 1} has an out-of-range correct option index.`
      );
    }
  }

  const db = c.get("db");
  const normalizedQuestions = input.questions.map((q) => ({
    id: q.id || crypto.randomUUID(),
    prompt: q.prompt,
    options: q.options,
    correct_index: q.correct_index,
    explanation: q.explanation,
  }));

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    if (input.target_department_id) {
      const [d] = await tx
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.tenantId, actor.tenantId!), eq(departments.id, input.target_department_id)))
        .limit(1);
      if (!d) return { error: "invalid_target" as const };
    }
    if (input.target_batch_id) {
      const [b] = await tx
        .select({ id: batches.id })
        .from(batches)
        .where(and(eq(batches.tenantId, actor.tenantId!), eq(batches.id, input.target_batch_id)))
        .limit(1);
      if (!b) return { error: "invalid_target" as const };
    }

    const parsedSchedule = input.scheduled_for ? new Date(input.scheduled_for) : null;

    const [row] = await tx
      .insert(mockTests)
      .values({
        tenantId: actor.tenantId!,
        title: input.title,
        description: input.description ?? null,
        topic: input.topic,
        durationMinutes: input.duration_minutes,
        passingScorePct: input.passing_score_pct,
        targetDepartmentId: input.target_department_id ?? null,
        targetBatchId: input.target_batch_id ?? null,
        scheduledFor: parsedSchedule && !Number.isNaN(parsedSchedule.getTime()) ? parsedSchedule : null,
        questions: normalizedQuestions,
        status: input.status,
        createdBy: actor.userId,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "mock_test.created",
      resourceType: "mock_test",
      resourceId: row!.id,
      newState: { title: input.title, topic: input.topic, questionCount: normalizedQuestions.length },
      requestId: c.get("requestId"),
    });

    return { error: null, row: row! };
  });

  if (created.error === "invalid_target") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Target department or batch not found in this institution.");
  }

  return c.json({ data: created.row }, 201);
});

const MockTestStatusSchema = z.object({
  status: z.enum(["draft", "published", "archived"]),
});

mockTestsRouter.patch("/:id/status", async (c) => {
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "drives:manage")) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Only Placement Officers can update mock test status.");
  }

  const testId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = MockTestStatusSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid status.", parsed.error.flatten());
  }

  const db = c.get("db");
  const [updated] = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx
      .update(mockTests)
      .set({ status: parsed.data.status })
      .where(and(eq(mockTests.tenantId, actor.tenantId!), eq(mockTests.id, testId)))
      .returning()
  );

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Mock test not found.");
  }

  return c.json({ data: updated });
});

mockTestsRouter.get("/:id/attempts", async (c) => {
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "drives:manage") && actor.role !== "coordinator") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Only college staff can inspect cohort mock test attempts.");
  }

  const testId = c.req.param("id");
  const db = c.get("db");

  const rows = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const all = await tx
      .select({
        attempt: mockTestAttempts,
        rollNumber: studentProfiles.rollNumber,
        departmentId: studentProfiles.departmentId,
        branchId: studentProfiles.branchId,
        batchId: studentProfiles.batchId,
        classSection: studentProfiles.classSection,
        fullName: users.fullName,
        email: users.email,
      })
      .from(mockTestAttempts)
      .innerJoin(studentProfiles, eq(mockTestAttempts.studentId, studentProfiles.id))
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .where(and(eq(mockTestAttempts.tenantId, actor.tenantId!), eq(mockTestAttempts.mockTestId, testId)))
      .orderBy(desc(mockTestAttempts.submittedAt));

    const scopes = c.get("coordinatorScopes") ?? [];
    return actor.role === "coordinator" ? all.filter((r) => isStudentInCoordinatorScopes(r, scopes)) : all;
  });

  return c.json({ data: rows });
});

mockTestsRouter.post("/:id/submit", async (c) => {
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "students:passport_own")) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Only students can submit mock test attempts.");
  }

  const testId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = MockTestAttemptSubmitSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid answers payload.", parsed.error.flatten());
  }

  const db = c.get("db");
  const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [stu] = await tx
      .select()
      .from(studentProfiles)
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
      .limit(1);
    if (!stu) return { error: "student_not_found" as const };

    const [test] = await tx
      .select()
      .from(mockTests)
      .where(and(eq(mockTests.tenantId, actor.tenantId!), eq(mockTests.id, testId)))
      .limit(1);

    if (!test || test.status !== "published") return { error: "test_not_found" as const };
    if (test.targetDepartmentId && test.targetDepartmentId !== stu.departmentId) {
      return { error: "forbidden_cohort" as const };
    }
    if (test.targetBatchId && test.targetBatchId !== stu.batchId) {
      return { error: "forbidden_cohort" as const };
    }

    const total = test.questions.length;
    if (total === 0) return { error: "test_not_found" as const };

    let score = 0;
    for (let i = 0; i < total; i++) {
      const q = test.questions[i]!;
      const picked = parsed.data.answers[i] ?? -1;
      if (picked === q.correct_index) score++;
    }

    const percentageNum = Number(((score / total) * 100).toFixed(2));
    const passed = percentageNum >= test.passingScorePct;

    const [attempt] = await tx
      .insert(mockTestAttempts)
      .values({
        tenantId: actor.tenantId!,
        mockTestId: test.id,
        studentId: stu.id,
        answers: parsed.data.answers.slice(0, total),
        score,
        maxScore: total,
        percentage: percentageNum.toFixed(2),
        passed,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "mock_test.submitted",
      resourceType: "mock_test_attempt",
      resourceId: attempt!.id,
      newState: { mockTestId: test.id, score, maxScore: total, passed },
      requestId: c.get("requestId"),
    });

    return { error: null, attempt: attempt!, test };
  });

  if (outcome.error === "student_not_found" || outcome.error === "test_not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Published mock test or student profile not found.");
  }
  if (outcome.error === "forbidden_cohort") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "This mock test is assigned to a different cohort.");
  }

  return c.json(
    {
      data: {
        attempt: outcome.attempt,
        questions_review: outcome.test.questions.map((q, idx) => ({
          id: q.id,
          prompt: q.prompt,
          options: q.options,
          selected_index: parsed.data.answers[idx] ?? -1,
          correct_index: q.correct_index,
          explanation: q.explanation ?? null,
        })),
      },
    },
    201
  );
});
