import {
  boolean,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { batches, departments } from "./organization.js";
import { drives } from "./placement.js";
import { tenants, users } from "./platform.js";
import { studentProfiles } from "./students.js";

export interface MockQuestionJson {
  id: string;
  prompt: string;
  options: string[];
  correct_index: number;
  explanation?: string;
}

export const announcements = pgTable(
  "announcements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    category: varchar("category", { length: 30 }).notNull().default("general"),
    audience: varchar("audience", { length: 30 }).notNull().default("all_students"),
    targetDepartmentId: uuid("target_department_id"),
    targetBatchId: uuid("target_batch_id"),
    targetDriveId: uuid("target_drive_id"),
    isPinned: boolean("is_pinned").notNull().default(false),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.targetDepartmentId],
      foreignColumns: [departments.tenantId, departments.id],
      name: "fk_ann_tenant_dept",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.tenantId, t.targetBatchId],
      foreignColumns: [batches.tenantId, batches.id],
      name: "fk_ann_tenant_batch",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.tenantId, t.targetDriveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_ann_tenant_drive",
    }).onDelete("set null"),
    index("idx_ann_tenant_created").on(t.tenantId, t.isPinned, t.createdAt),
  ]
);

export const mockTests = pgTable(
  "mock_tests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    topic: varchar("topic", { length: 40 }).notNull().default("aptitude"),
    durationMinutes: smallint("duration_minutes").notNull().default(30),
    passingScorePct: smallint("passing_score_pct").notNull().default(60),
    targetDepartmentId: uuid("target_department_id"),
    targetBatchId: uuid("target_batch_id"),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    questions: jsonb("questions").$type<MockQuestionJson[]>().notNull().default([]),
    status: varchar("status", { length: 20 }).notNull().default("published"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.targetDepartmentId],
      foreignColumns: [departments.tenantId, departments.id],
      name: "fk_mock_test_tenant_dept",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.tenantId, t.targetBatchId],
      foreignColumns: [batches.tenantId, batches.id],
      name: "fk_mock_test_tenant_batch",
    }).onDelete("set null"),
    unique("uq_mock_test_tenant_id").on(t.tenantId, t.id),
    index("idx_mock_test_tenant_status").on(t.tenantId, t.status, t.createdAt),
  ]
);

export const mockTestAttempts = pgTable(
  "mock_test_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    mockTestId: uuid("mock_test_id").notNull(),
    studentId: uuid("student_id").notNull(),
    answers: jsonb("answers").$type<number[]>().notNull().default([]),
    score: smallint("score").notNull(),
    maxScore: smallint("max_score").notNull(),
    percentage: numeric("percentage", { precision: 5, scale: 2 }).notNull(),
    passed: boolean("passed").notNull().default(false),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.mockTestId],
      foreignColumns: [mockTests.tenantId, mockTests.id],
      name: "fk_mock_attempt_tenant_test",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tenantId, t.studentId],
      foreignColumns: [studentProfiles.tenantId, studentProfiles.id],
      name: "fk_mock_attempt_tenant_student",
    }).onDelete("cascade"),
    index("idx_mock_attempt_tenant_test_stu").on(t.tenantId, t.mockTestId, t.studentId),
  ]
);
