import {
  boolean,
  foreignKey,
  index,
  integer,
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
import { academicYears } from "./organization.js";
import { tenantMemberships, tenants, users } from "./platform.js";
import { studentProfiles } from "./students.js";

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sector: varchar("sector", { length: 60 }),
    tier: varchar("tier", { length: 30 }).notNull().default("Product"),
    website: text("website"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("uq_company_tenant_id").on(t.tenantId, t.id),
    index("idx_company_tenant_name").on(t.tenantId, t.name),
  ]
);

export const recruiters = pgTable(
  "recruiters",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    membershipId: uuid("membership_id").notNull(),
    companyId: uuid("company_id").notNull(),
    designation: text("designation"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
      name: "fk_recruiter_tenant_membership",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tenantId, t.companyId],
      foreignColumns: [companies.tenantId, companies.id],
      name: "fk_recruiter_tenant_company",
    }).onDelete("cascade"),
    unique("uq_recruiter_tenant_id").on(t.tenantId, t.id),
  ]
);

export const drives = pgTable(
  "drives",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    academicYearId: uuid("academic_year_id").notNull(),
    title: text("title").notNull(),
    jobType: varchar("job_type", { length: 30 }).notNull().default("full_time"),
    ctcMin: numeric("ctc_min", { precision: 12, scale: 2 }),
    ctcMax: numeric("ctc_max", { precision: 12, scale: 2 }),
    stipendMonthly: numeric("stipend_monthly", { precision: 10, scale: 2 }),
    workMode: varchar("work_mode", { length: 20 }).notNull().default("onsite"),
    location: text("location"),
    vacancyCount: integer("vacancy_count"),
    jdMarkdown: text("jd_markdown"),
    status: varchar("status", { length: 30 }).notNull().default("draft"),
    registrationStartAt: timestamp("registration_start_at", { withTimezone: true }),
    registrationEndAt: timestamp("registration_end_at", { withTimezone: true }),
    allowWithdrawal: boolean("allow_withdrawal").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.companyId],
      foreignColumns: [companies.tenantId, companies.id],
      name: "fk_drive_tenant_company",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.tenantId, t.academicYearId],
      foreignColumns: [academicYears.tenantId, academicYears.id],
      name: "fk_drive_tenant_acad_year",
    }).onDelete("restrict"),
    unique("uq_drive_tenant_id").on(t.tenantId, t.id),
    index("idx_drive_tenant_status").on(t.tenantId, t.status, t.registrationEndAt),
  ]
);

export const recruiterDriveAssignments = pgTable(
  "recruiter_drive_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    recruiterId: uuid("recruiter_id").notNull(),
    driveId: uuid("drive_id").notNull(),
    canUpdateStages: boolean("can_update_stages").notNull().default(true),
    canScheduleInterviews: boolean("can_schedule_interviews").notNull().default(false),
    canExportApplicants: boolean("can_export_applicants").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.recruiterId],
      foreignColumns: [recruiters.tenantId, recruiters.id],
      name: "fk_rda_tenant_recruiter",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tenantId, t.driveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_rda_tenant_drive",
    }).onDelete("cascade"),
    unique("uq_rda_tenant_recruiter_drive").on(t.tenantId, t.recruiterId, t.driveId),
  ]
);

export const driveEligibilityRules = pgTable(
  "drive_eligibility_rules",
  {
    driveId: uuid("drive_id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    allowedBranchIds: uuid("allowed_branch_ids").array(),
    allowedBatchIds: uuid("allowed_batch_ids").array(),
    minCgpa: numeric("min_cgpa", { precision: 4, scale: 2 }).notNull().default("0.00"),
    maxActiveBacklogs: smallint("max_active_backlogs").notNull().default(0),
    placedStudentPolicy: varchar("placed_student_policy", { length: 30 }).notNull().default("allow_all"),
    requireResume: boolean("require_resume").notNull().default(true),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.driveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_elig_tenant_drive",
    }).onDelete("cascade"),
  ]
);

export const applications = pgTable(
  "applications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    driveId: uuid("drive_id").notNull(),
    studentId: uuid("student_id").notNull(),
    resumeFileId: uuid("resume_file_id"),
    status: varchar("status", { length: 30 }).notNull().default("submitted"),
    eligibilitySnapshot: jsonb("eligibility_snapshot").notNull().default({}),
    appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.driveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_app_tenant_drive",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tenantId, t.studentId],
      foreignColumns: [studentProfiles.tenantId, studentProfiles.id],
      name: "fk_app_tenant_student",
    }).onDelete("cascade"),
    unique("uq_app_tenant_drive_student").on(t.tenantId, t.driveId, t.studentId),
    index("idx_app_tenant_drive_status").on(t.tenantId, t.driveId, t.status),
  ]
);
