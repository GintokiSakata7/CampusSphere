/** Canonical roles from CampusBridge Blueprint v1.0. Recruiter is restricted external access. */
export const INTERNAL_ROLES = ["super_admin", "tpo", "coordinator", "student"] as const;
export const EXTERNAL_ACCESS_TYPES = ["recruiter"] as const;
export const ROLES = [...INTERNAL_ROLES, ...EXTERNAL_ACCESS_TYPES] as const;
export const SYSTEM_ROLES = ROLES;

export type InternalRole = (typeof INTERNAL_ROLES)[number];
export type ExternalAccessType = (typeof EXTERNAL_ACCESS_TYPES)[number];
export type Role = (typeof ROLES)[number];
export type SystemRole = Role;

export const roleLabels: Record<Role, string> = {
  super_admin: "Platform Super Admin",
  tpo: "Training & Placement Officer",
  coordinator: "Coordinator",
  student: "Student",
  recruiter: "Restricted Recruiter",
};

export const COORDINATOR_SCOPE_TYPES = [
  "department",
  "branch",
  "academic_year",
  "batch",
  "class",
] as const;

export type CoordinatorScopeType = (typeof COORDINATOR_SCOPE_TYPES)[number];

export interface ActorContext {
  userId: string;
  email: string;
  role: Role;
  tenantId: string | null;
  membershipId: string | null;
  isPrimaryOwner: boolean;
}
