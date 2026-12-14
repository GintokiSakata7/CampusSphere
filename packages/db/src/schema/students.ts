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
import { batches, branches, departments } from "./organization.js";
import { tenants, users } from "./platform.js";

export const studentProfiles = pgTable(
  "student_profiles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    rollNumber: varchar("roll_number", { length: 40 }).notNull(),
    departmentId: uuid("department_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    classSection: varchar("class_section", { length: 20 }),
    academicStatus: varchar("academic_status", { length: 20 }).notNull().default("active"),
    participationStatus: varchar("participation_status", { length: 20 }).notNull().default("opted_in"),
    placementStatus: varchar("placement_status", { length: 30 }).notNull().default("unplaced"),
    primaryResumeFileId: uuid("primary_resume_file_id"),
    linkedinUrl: text("linkedin_url"),
    githubUrl: text("github_url"),
    portfolioUrl: text("portfolio_url"),
    customAttributes: jsonb("custom_attributes").notNull().default({}),
    profileCompletenessPct: smallint("profile_completeness_pct").notNull().default(0),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.departmentId],
      foreignColumns: [departments.tenantId, departments.id],
      name: "fk_student_tenant_dept",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
      name: "fk_student_tenant_branch",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.tenantId, t.batchId],
      foreignColumns: [batches.tenantId, batches.id],
      name: "fk_student_tenant_batch",
    }).onDelete("restrict"),
    unique("uq_student_tenant_roll").on(t.tenantId, t.rollNumber),
    unique("uq_student_tenant_user").on(t.tenantId, t.userId),
    unique("uq_student_tenant_id").on(t.tenantId, t.id),
    index("idx_student_tenant_branch_batch").on(t.tenantId, t.branchId, t.batchId),
  ]
);

export const studentAcademicRecords = pgTable(
  "student_academic_records",
  {
    studentId: uuid("student_id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    currentCgpa: numeric("current_cgpa", { precision: 4, scale: 2 }).notNull().default("0.00"),
    activeBacklogs: smallint("active_backlogs").notNull().default(0),
    totalBacklogs: smallint("total_backlogs").notNull().default(0),
    tenthPct: numeric("tenth_pct", { precision: 5, scale: 2 }),
    twelfthPct: numeric("twelfth_pct", { precision: 5, scale: 2 }),
    diplomaPct: numeric("diploma_pct", { precision: 5, scale: 2 }),
    verifiedBy: uuid("verified_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.studentId],
      foreignColumns: [studentProfiles.tenantId, studentProfiles.id],
      name: "fk_acad_tenant_student",
    }).onDelete("cascade"),
  ]
);

export const semesterRecords = pgTable(
  "semester_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    studentId: uuid("student_id").notNull(),
    semesterNo: smallint("semester_no").notNull(),
    sgpa: numeric("sgpa", { precision: 4, scale: 2 }).notNull(),
    backlogsCount: smallint("backlogs_count").notNull().default(0),
    isVerified: boolean("is_verified").notNull().default(false),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.studentId],
      foreignColumns: [studentProfiles.tenantId, studentProfiles.id],
      name: "fk_sem_tenant_student",
    }).onDelete("cascade"),
    unique("uq_sem_tenant_student_no").on(t.tenantId, t.studentId, t.semesterNo),
  ]
);

export const studentCustomFieldDefinitions = pgTable(
  "student_custom_field_definitions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    fieldKey: varchar("field_key", { length: 60 }).notNull(),
    label: text("label").notNull(),
    dataType: varchar("data_type", { length: 20 }).notNull(),
    enumOptions: jsonb("enum_options"),
    isRequired: boolean("is_required").notNull().default(false),
    studentEditable: boolean("student_editable").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("uq_custom_field_tenant_key").on(t.tenantId, t.fieldKey)]
);
