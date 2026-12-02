import type { ActorContext, Role } from "./roles.js";

/**
 * Canonical permission vocabulary matching CampusBridge Blueprint v1.0 Permission Matrix.
 * Route-level and scope-level checks must always be enforced server-side.
 */
export const PERMISSIONS = [
  "platform:tenants:manage",
  "platform:audit:read",
  "tenant:read",
  "tenant:update",
  "org:settings:write",
  "org:ownership:transfer",
  "org:structure:write",
  "org:structure:read",
  "organization:manage",
  "coordinators:manage",
  "students:read_all",
  "students:read_scoped",
  "students:write_all",
  "students:write_scoped",
  "students:passport_own",
  "student:read_own",
  "student:read_scoped",
  "student:manage",
  "companies:manage",
  "company:manage",
  "recruiters:authorize",
  "recruiter:invite",
  "drives:manage",
  "drives:read_eligible",
  "drives:read_assigned",
  "drive:create",
  "drive:publish",
  "eligibility:preview",
  "eligibility:override",
  "applications:create_own",
  "applications:manage",
  "application:create_own",
  "application:read_assigned",
  "offers:confirm_official",
  "offers:submit_results",
  "offers:respond_own",
  "recruiter:submit_result",
  "offer:confirm",
  "announcements:send_all",
  "announcements:send_scoped",
  "google:manage",
  "reports:export_all",
  "reports:read_scoped",
  "report:read_scoped",
  "audit:tenant:read",
  "audit:read",
  "files:manage_own",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const TPO_PERMISSIONS: ReadonlySet<Permission> = new Set([
  "tenant:read",
  "tenant:update",
  "org:settings:write",
  "org:structure:write",
  "org:structure:read",
  "organization:manage",
  "coordinators:manage",
  "students:read_all",
  "students:write_all",
  "student:manage",
  "companies:manage",
  "company:manage",
  "recruiters:authorize",
  "recruiter:invite",
  "drives:manage",
  "drive:create",
  "drive:publish",
  "eligibility:preview",
  "eligibility:override",
  "applications:manage",
  "offers:confirm_official",
  "offer:confirm",
  "announcements:send_all",
  "google:manage",
  "reports:export_all",
  "audit:tenant:read",
  "audit:read",
]);

const ROLE_PERMISSION_MATRIX: Record<Role, ReadonlySet<Permission>> = {
  super_admin: new Set(["platform:tenants:manage", "platform:audit:read"]),
  tpo: TPO_PERMISSIONS,
  coordinator: new Set([
    "tenant:read",
    "org:structure:read",
    "students:read_scoped",
    "students:write_scoped",
    "student:read_scoped",
    "announcements:send_scoped",
    "reports:read_scoped",
    "report:read_scoped",
  ]),
  student: new Set([
    "tenant:read",
    "org:structure:read",
    "students:passport_own",
    "student:read_own",
    "drives:read_eligible",
    "applications:create_own",
    "application:create_own",
    "offers:respond_own",
    "files:manage_own",
  ]),
  recruiter: new Set([
    "drives:read_assigned",
    "application:read_assigned",
    "offers:submit_results",
    "recruiter:submit_result",
  ]),
};

/**
 * Evaluates canonical role and Primary TPO ownership permissions.
 */
export function hasPermission(actor: ActorContext, permission: Permission): boolean {
  if (permission === "org:ownership:transfer") {
    return actor.role === "tpo" && actor.isPrimaryOwner;
  }
  return ROLE_PERMISSION_MATRIX[actor.role]?.has(permission) ?? false;
}
