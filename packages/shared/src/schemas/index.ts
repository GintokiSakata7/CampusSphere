import { z } from "zod";
import { COORDINATOR_SCOPE_TYPES } from "../roles.js";

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const LoginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
  portal: z.enum(["student", "staff", "recruiter"]),
  tenant_slug: z.string().trim().toLowerCase().optional(),
});

export const PlatformLoginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
});

export const AcceptInvitationSchema = z.object({
  token: z.string().trim().min(16).max(256),
  full_name: z.string().trim().min(2).max(120).optional(),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  phone: z.string().trim().min(8).max(20).optional(),
});

export const CollegeRegistrationRequestSchema = z.object({
  college_name: z.string().trim().min(3).max(200),
  aishe_code: z.string().trim().min(2).max(50),
  official_domain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Invalid institutional domain"),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  tpo_name: z.string().trim().min(2).max(120),
  tpo_email: z.string().trim().email().toLowerCase(),
  tpo_phone: z.string().trim().min(8).max(20),
});

export const RejectCollegeRequestSchema = z.object({
  reason: z.string().trim().min(5).max(1000),
});

export const AcademicYearCreateSchema = z.object({
  label: z.string().trim().min(4).max(24),
  starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  is_current: z.boolean().default(true),
});

export const DepartmentCreateSchema = z.object({
  code: z.string().trim().min(1).max(20).toUpperCase(),
  name: z.string().trim().min(2).max(150),
});

export const BranchCreateSchema = z.object({
  department_id: z.string().uuid(),
  code: z.string().trim().min(1).max(20).toUpperCase(),
  name: z.string().trim().min(2).max(150),
  degree_type: z.enum(["BTech", "BE", "MTech", "MCA", "MBA", "Diploma", "Other"]).default("BTech"),
});

export const BatchCreateSchema = z.object({
  academic_year_id: z.string().uuid().optional(),
  graduation_year: z.number().int().min(2020).max(2040),
  label: z.string().trim().min(2).max(40).optional(),
});

export const CoordinatorScopeInputSchema = z.object({
  scope_type: z.enum(COORDINATOR_SCOPE_TYPES),
  department_id: z.string().uuid().nullable().optional(),
  branch_id: z.string().uuid().nullable().optional(),
  academic_year_id: z.string().uuid().nullable().optional(),
  batch_id: z.string().uuid().nullable().optional(),
  class_section: z.string().trim().max(20).nullable().optional(),
});

export const InviteStaffSchema = z
  .object({
    email: z.string().trim().email().toLowerCase(),
    full_name: z.string().trim().min(2).max(120),
    role: z.enum(["tpo", "coordinator"]),
    scopes: z.array(CoordinatorScopeInputSchema).default([]),
  })
  .refine((v) => v.role === "tpo" || v.scopes.length >= 1, {
    message: "Coordinator invitations require at least one assigned scope.",
    path: ["scopes"],
  });

export const InviteCoordinatorSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  full_name: z.string().trim().min(2).max(120),
  scopes: z.array(CoordinatorScopeInputSchema).min(1, "At least one scope must be assigned"),
});

export const StudentCreateSchema = z.object({
  roll_number: z.string().trim().min(2).max(40).optional().or(z.literal("")),
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().toLowerCase(),
  initial_password: z.string().min(8).max(128).optional().or(z.literal("")),
  phone: z.string().trim().min(8).max(20).optional(),
  department_id: z.string().uuid().optional().or(z.literal("")),
  branch_id: z.string().uuid().optional(),
  batch_id: z.string().uuid().optional().or(z.literal("")),
  class_section: z.string().trim().max(20).optional(),
  current_cgpa: z.number().min(0).max(10).default(0),
  active_backlogs: z.number().int().min(0).max(50).default(0),
  total_backlogs: z.number().int().min(0).max(100).default(0),
  custom_attributes: z.record(z.unknown()).default({}),
});

export const StudentSelfProfileUpdateSchema = z.object({
  full_name: z.string().trim().min(2).max(120).optional(),
  roll_number: z.string().trim().min(2).max(40).optional(),
  phone: z.string().trim().min(8).max(20).optional().or(z.literal("")),
  department_id: z.string().uuid().optional(),
  batch_id: z.string().uuid().optional(),
  class_section: z.string().trim().max(20).optional().or(z.literal("")),
  tenth_pct: z.number().min(0).max(100).nullable().optional(),
  twelfth_pct: z.number().min(0).max(100).nullable().optional(),
  diploma_pct: z.number().min(0).max(100).nullable().optional(),
  linkedin_url: z.string().trim().url().optional().or(z.literal("")),
  github_url: z.string().trim().url().optional().or(z.literal("")),
  portfolio_url: z.string().trim().url().optional().or(z.literal("")),
});

export const StudentOtpRequestSchema = z.object({
  email: z.string().trim().email().toLowerCase().optional(),
});

export const StudentOtpVerifyPasswordSchema = z.object({
  email: z.string().trim().email().toLowerCase().optional(),
  otp: z.string().trim().regex(/^\d{6}$/, "OTP must be a 6-digit code."),
  new_password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export const UpdateStudentAcademicsSchema = z.object({
  current_cgpa: z.number().min(0).max(10),
  active_backlogs: z.number().int().min(0).max(50),
  total_backlogs: z.number().int().min(0).max(100).optional(),
});

export const CsvStudentRowSchema = z.object({
  roll_number: z.string().trim().min(2).max(40),
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().toLowerCase(),
  department_code: z.string().trim().min(1).max(20).toUpperCase(),
  graduation_year: z.coerce.number().int().min(2020).max(2040),
  current_cgpa: z.coerce.number().min(0).max(10).default(0),
  active_backlogs: z.coerce.number().int().min(0).max(50).default(0),
  initial_password: z.string().trim().min(8).max(128).optional().or(z.literal("")),
});

export const CsvStudentImportSchema = z.object({
  rows: z.array(CsvStudentRowSchema).min(1).max(100),
});

export const CompanyCreateSchema = z.object({
  name: z.string().trim().min(2).max(160),
  sector: z.string().trim().max(60).optional(),
  tier: z.enum(["Core", "IT Services", "Product", "Startup", "PSU", "Analytics"]).default("Product"),
  website: z.string().trim().url().optional().or(z.literal("")),
  notes: z.string().trim().max(2000).optional(),
});

export const CompanyUpdateSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  sector: z.string().trim().max(60).optional().or(z.literal("")),
  tier: z.enum(["Core", "IT Services", "Product", "Startup", "PSU", "Analytics"]).optional(),
  website: z.string().trim().url().optional().or(z.literal("")),
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
});

export const InlineRecruiterInviteSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().toLowerCase(),
  designation: z.string().trim().max(120).optional(),
});

export const InviteRecruiterSchema = z
  .object({
    company_id: z.string().uuid().optional(),
    company_name: z.string().trim().min(2).max(160).optional(),
    company_sector: z.string().trim().max(60).optional(),
    company_tier: z.string().trim().min(1).max(30).default("Product"),
    email: z.string().trim().email().toLowerCase(),
    full_name: z.string().trim().min(2).max(120),
    designation: z.string().trim().max(120).optional(),
    invite_date: z.string().optional(),
    auto_assign_drive_ids: z.array(z.string().uuid()).default([]),
  })
  .refine((d) => Boolean(d.company_id || d.company_name), {
    message: "Select an existing company or enter a new company name.",
    path: ["company_name"],
  });

export const AssignRecruiterDriveSchema = z
  .object({
    recruiter_id: z.string().uuid().optional(),
    recruiter_invite: InlineRecruiterInviteSchema.optional(),
    can_update_stages: z.boolean().default(true),
    can_schedule_interviews: z.boolean().default(false),
    can_export_applicants: z.boolean().default(false),
  })
  .refine((d) => Boolean(d.recruiter_id || d.recruiter_invite), {
    message: "Select an existing recruiter or enter a new recruiter to invite.",
    path: ["recruiter_id"],
  });

export const STAGE_CATEGORIES = [
  "registered",
  "pre_placement_talk",
  "aptitude_assessment",
  "coding_assessment",
  "group_discussion",
  "technical_interview",
  "hr_interview",
  "final_interview",
  "selected",
  "rejected",
] as const;

export const DriveStageInputSchema = z.object({
  stage_name: z.string().trim().min(2).max(80),
  stage_category: z.enum(STAGE_CATEGORIES),
  is_mandatory: z.boolean().default(true),
});

export const JOB_TYPES = [
  "full_time",
  "internship",
  "internship_plus_ppo",
  "ppo",
  "trainee",
  "contract_to_hire",
  "part_time",
] as const;

export const DRIVE_FORM_FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "url",
  "date",
  "radio",
  "select",
  "checkbox",
  "file",
] as const;

export const DriveFormFieldSchema = z.object({
  id: z.string().trim().min(1).max(60),
  key: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(160),
  type: z.enum(DRIVE_FORM_FIELD_TYPES).default("text"),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  placeholder: z.string().trim().max(160).optional(),
});

export const DriveFormConfigUpdateSchema = z.object({
  form_schema: z.array(DriveFormFieldSchema).max(30).default([]),
  external_form_url: z.string().trim().url().optional().or(z.literal("")),
  requires_external_confirmation: z.boolean().default(false),
});

export const DriveCreateSchema = z
  .object({
    company_id: z.string().uuid().optional(),
    company_name: z.string().trim().min(2).max(160).optional(),
    company_sector: z.string().trim().max(60).optional(),
    company_tier: z.string().trim().min(1).max(30).default("Product"),
    recruiter_id: z.string().uuid().optional(),
    recruiter_invite: InlineRecruiterInviteSchema.optional(),
    academic_year_id: z.string().uuid().optional(),
    title: z.string().trim().min(2).max(180),
    job_type: z.enum(JOB_TYPES).default("full_time"),
    ctc_min: z.number().min(0).optional(),
    ctc_max: z.number().min(0).optional(),
    stipend_monthly: z.number().min(0).optional(),
    work_mode: z.enum(["onsite", "hybrid", "remote"]).default("onsite"),
    location: z.string().trim().max(120).optional(),
    vacancy_count: z.number().int().min(1).max(10000).optional(),
    jd_markdown: z.string().trim().max(10000).optional(),
    required_skills: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
    compensation_details: z.string().trim().max(2000).optional(),
    form_schema: z.array(DriveFormFieldSchema).max(30).default([]),
    external_form_url: z.string().trim().url().optional().or(z.literal("")),
    requires_external_confirmation: z.boolean().default(false),
    drive_date: z.string().optional(),
    registration_end_at: z.string().optional(),
    allow_withdrawal: z.boolean().default(true),
    allowed_branch_ids: z.array(z.string().uuid()).default([]),
    allowed_batch_ids: z.array(z.string().uuid()).default([]),
    min_cgpa: z.number().min(0).max(10).default(0),
    max_active_backlogs: z.number().int().min(0).max(20).default(0),
    placed_student_policy: z.enum(["allow_all", "unplaced_only"]).default("allow_all"),
    require_resume: z.boolean().default(true),
    stages: z.array(DriveStageInputSchema).optional(),
  })
  .refine((d) => Boolean(d.company_id || d.company_name), {
    message: "Select an existing company or enter a new company name.",
    path: ["company_name"],
  });

export const DriveUpdateSchema = z.object({
  title: z.string().trim().min(2).max(180).optional(),
  job_type: z.enum(JOB_TYPES).optional(),
  ctc_min: z.number().min(0).nullable().optional(),
  ctc_max: z.number().min(0).nullable().optional(),
  stipend_monthly: z.number().min(0).nullable().optional(),
  work_mode: z.enum(["onsite", "hybrid", "remote"]).optional(),
  location: z.string().trim().max(120).nullable().optional(),
  vacancy_count: z.number().int().min(1).max(10000).nullable().optional(),
  jd_markdown: z.string().trim().max(10000).nullable().optional(),
  required_skills: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  compensation_details: z.string().trim().max(2000).nullable().optional(),
  drive_date: z.string().nullable().optional(),
  registration_end_at: z.string().nullable().optional(),
  allow_withdrawal: z.boolean().optional(),
  allowed_branch_ids: z.array(z.string().uuid()).optional(),
  allowed_batch_ids: z.array(z.string().uuid()).optional(),
  min_cgpa: z.number().min(0).max(10).optional(),
  max_active_backlogs: z.number().int().min(0).max(20).optional(),
  placed_student_policy: z.enum(["allow_all", "unplaced_only"]).optional(),
  require_resume: z.boolean().optional(),
});

export const DriveStageReorderSchema = z.object({
  stage_ids: z.array(z.string().uuid()).min(1).max(30),
});

export const EligibilityOverrideSchema = z.object({
  student_id: z.string().uuid(),
  override_type: z.enum(["force_eligible", "force_ineligible"]),
  reason: z.string().trim().min(5, "Audit reason must be at least 5 characters").max(1000),
});

export const ApplicationUpdateSchema = z.object({
  custom_answers: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
  external_confirmed: z.boolean().optional(),
  external_confirmation_ref: z.string().trim().max(120).nullable().optional(),
});

export const StageAdvanceSchema = z.object({
  application_ids: z.array(z.string().uuid()).min(1).max(500),
  target_stage_id: z.string().uuid(),
  outcome: z.enum(["pending", "passed", "failed", "absent", "on_hold"]),
  remarks: z.string().trim().max(500).optional(),
});

export const SubmitRecruiterResultsSchema = z.object({
  selected_application_ids: z.array(z.string().uuid()).min(1).max(500),
  notes: z.string().trim().max(1000).optional(),
});

export const ConfirmOffersSchema = z.object({
  application_ids: z.array(z.string().uuid()).min(1).max(500),
  offer_type: z.enum(["fte", "internship", "internship_plus_ppo"]).default("fte"),
  ctc_amount: z.number().min(0).optional(),
  stipend_amount: z.number().min(0).optional(),
  joining_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const RespondOfferSchema = z.object({
  decision: z.enum(["accepted", "declined"]),
  reason: z.string().trim().max(500).optional(),
});

export const DriveScheduleCreateSchema = z
  .object({
    application_id: z.string().uuid(),
    drive_stage_id: z.string().uuid().optional(),
    slot_type: z.enum(["assessment", "interview"]).default("interview"),
    title: z.string().trim().min(2).max(160),
    scheduled_start: z.string(),
    scheduled_end: z.string(),
    mode: z.enum(["in_person", "online"]).default("in_person"),
    location_or_link: z.string().trim().max(500).optional(),
    interviewer_name: z.string().trim().max(160).optional(),
  })
  .refine((v) => !Number.isNaN(Date.parse(v.scheduled_start)) && !Number.isNaN(Date.parse(v.scheduled_end)), {
    message: "Invalid schedule timestamp.",
  })
  .refine((v) => Date.parse(v.scheduled_end) > Date.parse(v.scheduled_start), {
    message: "End time must be after start time.",
    path: ["scheduled_end"],
  });

export const DriveScheduleUpdateSchema = z.object({
  status: z.enum(["scheduled", "completed", "cancelled", "no_show"]).optional(),
  feedback: z.string().trim().max(2000).optional(),
  rating: z.number().int().min(1).max(5).optional(),
});

export const OwnershipTransferInitiateSchema = z.object({
  target_membership_id: z.string().uuid(),
  current_password: z.string().min(8).max(128),
});

export const OwnershipTransferAcceptSchema = z.object({
  token: z.string().trim().min(16).max(256),
  password: z.string().min(8).max(128),
});

export const FileUploadIntentSchema = z.object({
  category: z.enum(["resume", "photo", "certificate", "offer_letter", "jd_pdf", "auth_doc", "report_export"]),
  filename: z.string().trim().min(1).max(180),
  mime_type: z.enum(["application/pdf", "image/png", "image/jpeg", "text/csv"]),
  size_bytes: z.number().int().min(1).max(10 * 1024 * 1024),
});

export const StudentContactUpdateSchema = z.object({
  phone: z.string().trim().min(8).max(20).optional().or(z.literal("")),
});

export const ANNOUNCEMENT_CATEGORIES = ["general", "drive", "mock_test", "deadline", "result"] as const;
export const ANNOUNCEMENT_AUDIENCES = ["all_students", "department", "batch", "drive_applicants", "staff"] as const;

export const AnnouncementCreateSchema = z.object({
  title: z.string().trim().min(3).max(200),
  body: z.string().trim().min(5).max(5000),
  category: z.enum(ANNOUNCEMENT_CATEGORIES).default("general"),
  audience: z.enum(ANNOUNCEMENT_AUDIENCES).default("all_students"),
  target_department_id: z.string().uuid().optional(),
  target_batch_id: z.string().uuid().optional(),
  target_drive_id: z.string().uuid().optional(),
  is_pinned: z.boolean().default(false),
});

export const MOCK_TEST_TOPICS = ["aptitude", "coding", "technical", "verbal", "company_specific"] as const;

export const MockQuestionSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  prompt: z.string().trim().min(3).max(1500),
  options: z.array(z.string().trim().min(1).max(500)).min(2).max(6),
  correct_index: z.number().int().min(0).max(5),
  explanation: z.string().trim().max(1000).optional(),
});

export const MockTestCreateSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).optional(),
  topic: z.enum(MOCK_TEST_TOPICS).default("aptitude"),
  duration_minutes: z.number().int().min(5).max(180).default(30),
  passing_score_pct: z.number().int().min(1).max(100).default(60),
  target_department_id: z.string().uuid().optional(),
  target_batch_id: z.string().uuid().optional(),
  scheduled_for: z.string().optional(),
  status: z.enum(["draft", "published"]).default("published"),
  questions: z.array(MockQuestionSchema).min(1).max(100),
});

export const MockTestAttemptSubmitSchema = z.object({
  answers: z.array(z.number().int().min(-1).max(5)).min(1).max(100),
});

export const ApplyToDriveSchema = z.object({
  phone: z.string().trim().min(8).max(20).optional(),
  custom_answers: z
    .record(z.union([z.string().max(1000), z.number(), z.boolean()]))
    .default({}),
  external_confirmed: z.boolean().optional(),
  external_confirmation_ref: z.string().trim().max(160).optional(),
});

export const ConfirmExternalFormSchema = z.object({
  confirmation_ref: z.string().trim().max(160).optional(),
});

export const SheetCombineRequestSchema = z.object({
  left_label: z.string().trim().min(1).max(80).default("Sheet A"),
  right_label: z.string().trim().min(1).max(80).default("Sheet B"),
  left_rows: z.array(z.record(z.string())).max(2000).optional(),
  right_rows: z.array(z.record(z.string())).max(2000).optional(),
  left_google_sheet: z
    .object({ spreadsheet_id: z.string().trim().min(5).max(200), range: z.string().trim().min(1).max(120) })
    .optional(),
  right_google_sheet: z
    .object({ spreadsheet_id: z.string().trim().min(5).max(200), range: z.string().trim().min(1).max(120) })
    .optional(),
  match_on: z.enum(["email", "roll_number"]).default("email"),
  left_key_column: z.string().trim().min(1).max(120),
  right_key_column: z.string().trim().min(1).max(120),
  join_type: z.enum(["left", "inner", "outer"]).default("outer"),
  enrich_from_roster: z.boolean().default(true),
  push_to_google_title: z.string().trim().min(1).max(160).optional(),
});

export const GoogleSheetImportPreviewSchema = z.object({
  spreadsheet_id: z.string().trim().min(5).max(200),
  range: z.string().trim().min(1).max(120),
  mapping: z.object({
    roll_number: z.string().trim().min(1),
    full_name: z.string().trim().min(1),
    email: z.string().trim().min(1),
    department_code: z.string().trim().min(1),
    graduation_year: z.string().trim().min(1),
    current_cgpa: z.string().trim().optional(),
    active_backlogs: z.string().trim().optional(),
  }),
});

export const GoogleSheetExportDriveSchema = z.object({
  spreadsheet_id: z.string().trim().min(5).max(200).optional(),
  spreadsheet_title: z.string().trim().min(1).max(180).optional(),
  tab_name: z.string().trim().min(1).max(80).default("Applicants"),
});

export const GoogleFormLinkCreateSchema = z.object({
  drive_id: z.string().uuid(),
  form_id_or_url: z.string().trim().min(5).max(400),
  match_key: z.enum(["email", "roll_number"]).default("email"),
  identity_question_id: z.string().trim().max(128).optional(),
  auto_confirm_external: z.boolean().default(false),
  question_mappings: z
    .array(
      z.object({
        question_id: z.string().trim().min(1).max(128),
        target_key: z.string().trim().min(1).max(60),
        label: z.string().trim().min(1).max(160),
      })
    )
    .max(30)
    .default([]),
});

export const DriveReconcileRequestSchema = z.object({
  drive_scope: z.enum(["applicants", "eligible_and_applicants"]).default("applicants"),
  company_label: z.string().trim().min(1).max(80).default("Company Sheet"),
  company_rows: z.array(z.record(z.string())).max(2000).optional(),
  company_google_sheet: z
    .object({ spreadsheet_id: z.string().trim().min(5).max(200), range: z.string().trim().min(1).max(120) })
    .optional(),
  match_on: z.enum(["email", "roll_number"]).default("email"),
  company_key_column: z.string().trim().min(1).max(120),
  join_type: z.enum(["outer", "inner", "left"]).default("outer"),
  apply_actions: z
    .object({
      confirm_external: z.boolean().default(false),
      external_confirmation_ref: z.string().trim().max(160).optional(),
      advance_stage_id: z.string().uuid().optional(),
      stage_outcome: z.enum(["passed", "failed", "on_hold"]).default("passed"),
      stage_remarks: z.string().trim().max(300).optional(),
    })
    .optional(),
  push_to_google_title: z.string().trim().min(1).max(160).optional(),
});

export const AtsAnalyzeRequestSchema = z.object({
  source: z.enum(["primary_resume", "uploaded_pdf", "pasted_text"]).default("primary_resume"),
  resume_text: z.string().trim().max(60000).optional(),
  pdf_base64: z.string().max(8000000).optional(),
  pdf_filename: z.string().trim().max(255).optional(),
  drive_id: z.string().uuid().optional(),
  target_role: z.string().trim().max(160).optional(),
  job_description: z.string().trim().max(30000).optional(),
  required_skills: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
});

export const MfaCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter a valid 6-digit authenticator code."),
});

export const MfaVerifyLoginSchema = z.object({
  mfa_token: z.string().trim().min(16).max(256),
  code: z.string().trim().min(6).max(20),
});

export const MfaDisableSchema = z.object({
  current_password: z.string().min(8).max(128),
  code: z.string().trim().min(6).max(20),
});

export const RetentionPolicyUpdateSchema = z.object({
  graduate_retention_years: z.union([z.literal(3), z.literal(5)]),
  auto_anonymize: z.boolean(),
});

export const RetentionExecuteSchema = z.object({
  reason: z.string().trim().min(5, "Audit reason must be at least 5 characters.").max(500),
  dry_run: z.boolean().default(false),
});

export const DriveNudgeSchema = z.object({
  student_ids: z.array(z.string().uuid()).max(500).optional(),
  custom_message: z.string().trim().max(500).optional(),
});

export const ReminderPolicyUpdateSchema = z.object({
  hours_before_deadline: z.array(z.number().int().min(1).max(168)).min(1).max(5),
  max_daily_nudges_per_user: z.number().int().min(1).max(10),
});
