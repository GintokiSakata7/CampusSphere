import {
  boolean,
  date,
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

export interface DriveFormField {
  id: string;
  key: string;
  label: string;
  type: "text" | "textarea" | "number" | "url" | "date" | "radio" | "select" | "checkbox" | "file";
  required: boolean;
  options?: string[];
  placeholder?: string;
}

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
    requiredSkills: jsonb("required_skills").$type<string[]>().notNull().default([]),
    compensationDetails: text("compensation_details"),
    formSchema: jsonb("form_schema").$type<DriveFormField[]>().notNull().default([]),
    externalFormUrl: text("external_form_url"),
    requiresExternalConfirmation: boolean("requires_external_confirmation").notNull().default(false),
    driveDate: timestamp("drive_date", { withTimezone: true }),
    status: varchar("status", { length: 30 }).notNull().default("draft"),
    registrationStartAt: timestamp("registration_start_at", { withTimezone: true }),
    registrationEndAt: timestamp("registration_end_at", { withTimezone: true }),
    allowWithdrawal: boolean("allow_withdrawal").notNull().default(true),
    resultsSubmittedAt: timestamp("results_submitted_at", { withTimezone: true }),
    resultsConfirmedAt: timestamp("results_confirmed_at", { withTimezone: true }),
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

export const eligibilityOverrides = pgTable(
  "eligibility_overrides",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    driveId: uuid("drive_id").notNull(),
    studentId: uuid("student_id").notNull(),
    overrideType: varchar("override_type", { length: 24 }).notNull(),
    reason: text("reason").notNull(),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.driveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_override_tenant_drive",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tenantId, t.studentId],
      foreignColumns: [studentProfiles.tenantId, studentProfiles.id],
      name: "fk_override_tenant_student",
    }).onDelete("cascade"),
    unique("uq_override_tenant_drive_student").on(t.tenantId, t.driveId, t.studentId),
  ]
);

export const driveStudentEligibility = pgTable(
  "drive_student_eligibility",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    driveId: uuid("drive_id").notNull(),
    studentId: uuid("student_id").notNull(),
    isEligible: boolean("is_eligible").notNull(),
    unmetReasons: jsonb("unmet_reasons").notNull().default([]),
    overrideId: uuid("override_id"),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.driveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_dse_tenant_drive",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tenantId, t.studentId],
      foreignColumns: [studentProfiles.tenantId, studentProfiles.id],
      name: "fk_dse_tenant_student",
    }).onDelete("cascade"),
    unique("uq_dse_tenant_drive_student").on(t.tenantId, t.driveId, t.studentId),
    index("idx_dse_tenant_student_elig").on(t.tenantId, t.studentId, t.isEligible),
  ]
);

export const driveStages = pgTable(
  "drive_stages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    driveId: uuid("drive_id").notNull(),
    sequenceOrder: smallint("sequence_order").notNull(),
    stageName: text("stage_name").notNull(),
    stageCategory: varchar("stage_category", { length: 40 }).notNull(),
    isMandatory: boolean("is_mandatory").notNull().default(true),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.driveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_stage_tenant_drive",
    }).onDelete("cascade"),
    unique("uq_stage_tenant_drive_order").on(t.tenantId, t.driveId, t.sequenceOrder),
    unique("uq_stage_tenant_id").on(t.tenantId, t.id),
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
    currentStageId: uuid("current_stage_id"),
    eligibilitySnapshot: jsonb("eligibility_snapshot").notNull().default({}),
    customAnswers: jsonb("custom_answers").$type<Record<string, string | number | boolean>>().notNull().default({}),
    externalConfirmedAt: timestamp("external_confirmed_at", { withTimezone: true }),
    externalConfirmationRef: varchar("external_confirmation_ref", { length: 160 }),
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
    unique("uq_app_tenant_id").on(t.tenantId, t.id),
    index("idx_app_tenant_drive_status").on(t.tenantId, t.driveId, t.status),
  ]
);

export const applicationStageHistory = pgTable(
  "application_stage_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    applicationId: uuid("application_id").notNull(),
    driveStageId: uuid("drive_stage_id").notNull(),
    outcome: varchar("outcome", { length: 20 }).notNull().default("pending"),
    remarks: text("remarks"),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    updatedByRole: varchar("updated_by_role", { length: 20 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.applicationId],
      foreignColumns: [applications.tenantId, applications.id],
      name: "fk_ash_tenant_app",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tenantId, t.driveStageId],
      foreignColumns: [driveStages.tenantId, driveStages.id],
      name: "fk_ash_tenant_stage",
    }).onDelete("cascade"),
    index("idx_ash_tenant_app_created").on(t.tenantId, t.applicationId, t.createdAt),
  ]
);

export const offers = pgTable(
  "offers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    driveId: uuid("drive_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    studentId: uuid("student_id").notNull(),
    companyId: uuid("company_id").notNull(),
    offerType: varchar("offer_type", { length: 30 }).notNull().default("fte"),
    ctcAmount: numeric("ctc_amount", { precision: 12, scale: 2 }),
    stipendAmount: numeric("stipend_amount", { precision: 10, scale: 2 }),
    joiningDate: date("joining_date"),
    offerLetterFileId: uuid("offer_letter_file_id"),
    status: varchar("status", { length: 30 }).notNull().default("released_to_student"),
    tpoConfirmedBy: uuid("tpo_confirmed_by")
      .notNull()
      .references(() => users.id),
    tpoConfirmedAt: timestamp("tpo_confirmed_at", { withTimezone: true }).notNull().defaultNow(),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.driveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_offer_tenant_drive",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.tenantId, t.applicationId],
      foreignColumns: [applications.tenantId, applications.id],
      name: "fk_offer_tenant_app",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.tenantId, t.studentId],
      foreignColumns: [studentProfiles.tenantId, studentProfiles.id],
      name: "fk_offer_tenant_student",
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.tenantId, t.companyId],
      foreignColumns: [companies.tenantId, companies.id],
      name: "fk_offer_tenant_company",
    }).onDelete("restrict"),
    unique("uq_offer_tenant_app").on(t.tenantId, t.applicationId),
    unique("uq_offer_tenant_id").on(t.tenantId, t.id),
    index("idx_offer_tenant_student_status").on(t.tenantId, t.studentId, t.status),
  ]
);

export const offerStatusHistory = pgTable(
  "offer_status_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    offerId: uuid("offer_id").notNull(),
    previousStatus: varchar("previous_status", { length: 30 }),
    newStatus: varchar("new_status", { length: 30 }).notNull(),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.offerId],
      foreignColumns: [offers.tenantId, offers.id],
      name: "fk_osh_tenant_offer",
    }).onDelete("cascade"),
    index("idx_osh_tenant_offer_created").on(t.tenantId, t.offerId, t.createdAt),
  ]
);

export const driveSchedules = pgTable(
  "drive_schedules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    driveId: uuid("drive_id").notNull(),
    driveStageId: uuid("drive_stage_id"),
    applicationId: uuid("application_id").notNull(),
    slotType: varchar("slot_type", { length: 30 }).notNull().default("interview"),
    title: text("title").notNull(),
    scheduledStart: timestamp("scheduled_start", { withTimezone: true }).notNull(),
    scheduledEnd: timestamp("scheduled_end", { withTimezone: true }).notNull(),
    mode: varchar("mode", { length: 20 }).notNull().default("in_person"),
    locationOrLink: text("location_or_link"),
    interviewerName: text("interviewer_name"),
    status: varchar("status", { length: 20 }).notNull().default("scheduled"),
    feedback: text("feedback"),
    rating: smallint("rating"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.driveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_ds_tenant_drive",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tenantId, t.driveStageId],
      foreignColumns: [driveStages.tenantId, driveStages.id],
      name: "fk_ds_tenant_stage",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.tenantId, t.applicationId],
      foreignColumns: [applications.tenantId, applications.id],
      name: "fk_ds_tenant_app",
    }).onDelete("cascade"),
    unique("uq_ds_tenant_id").on(t.tenantId, t.id),
    index("idx_ds_tenant_drive_start").on(t.tenantId, t.driveId, t.scheduledStart),
    index("idx_ds_tenant_app").on(t.tenantId, t.applicationId),
  ]
);
