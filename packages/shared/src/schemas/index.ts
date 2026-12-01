import { z } from "zod";
import { COORDINATOR_SCOPE_TYPES } from "../roles.js";

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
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
  academic_year_id: z.string().uuid(),
  graduation_year: z.number().int().min(2020).max(2040),
  label: z.string().trim().min(2).max(40),
});

export const CoordinatorScopeInputSchema = z.object({
  scope_type: z.enum(COORDINATOR_SCOPE_TYPES),
  department_id: z.string().uuid().nullable().optional(),
  branch_id: z.string().uuid().nullable().optional(),
  academic_year_id: z.string().uuid().nullable().optional(),
  batch_id: z.string().uuid().nullable().optional(),
  class_section: z.string().trim().max(20).nullable().optional(),
});

export const InviteCoordinatorSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  full_name: z.string().trim().min(2).max(120),
  scopes: z.array(CoordinatorScopeInputSchema).min(1, "At least one scope must be assigned"),
});

export const StudentCreateSchema = z.object({
  roll_number: z.string().trim().min(2).max(40),
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().toLowerCase(),
  phone: z.string().trim().min(8).max(20).optional(),
  department_id: z.string().uuid(),
  branch_id: z.string().uuid(),
  batch_id: z.string().uuid(),
  class_section: z.string().trim().max(20).optional(),
  current_cgpa: z.number().min(0).max(10).default(0),
  active_backlogs: z.number().int().min(0).max(50).default(0),
  total_backlogs: z.number().int().min(0).max(100).default(0),
  custom_attributes: z.record(z.unknown()).default({}),
});

export const FileUploadIntentSchema = z.object({
  category: z.enum(["resume", "certificate", "offer_letter", "jd_pdf", "auth_doc", "report_export"]),
  filename: z.string().trim().min(1).max(180),
  mime_type: z.enum(["application/pdf", "image/png", "image/jpeg", "text/csv"]),
  size_bytes: z.number().int().min(1).max(10 * 1024 * 1024),
});
