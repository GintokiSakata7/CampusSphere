import {
  collegeRegistrationRequests,
  invitations,
  platformUsers,
  tenantMemberships,
  users,
  type CampusBridgeDatabase,
} from "@campusbridge/db";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";

export interface EmailConflictResult {
  reason: "user_exists" | "pending_invite" | "pending_college_request";
  existingRole: string;
  message: string;
}

const ROLE_DISPLAY: Record<string, string> = {
  super_admin: "Platform Super Admin",
  tpo: "TPO",
  coordinator: "Coordinator",
  student: "Student",
  recruiter: "Recruiter",
};

/**
 * Checks whether an email is already bound to any user, active invitation,
 * or submitted college onboarding request across the entire platform.
 */
export async function findGlobalEmailConflict(
  db: CampusBridgeDatabase,
  rawEmail: string,
  options?: {
    ignorePendingInviteFor?: { tenantId: string; roles: readonly string[] };
    ignoreSubmittedRequestId?: string;
  }
): Promise<EmailConflictResult | null> {
  const email = rawEmail.trim().toLowerCase();
  if (!email) return null;

  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existingUser) {
    const [plat] = await db
      .select({ platformRole: platformUsers.platformRole })
      .from(platformUsers)
      .where(eq(platformUsers.userId, existingUser.id))
      .limit(1);

    if (plat) {
      return {
        reason: "user_exists",
        existingRole: "Platform Super Admin",
        message: "Email already exists (registered as Platform Super Admin). Please use a different email address.",
      };
    }

    const [membership] = await db
      .select({ role: tenantMemberships.role })
      .from(tenantMemberships)
      .where(eq(tenantMemberships.userId, existingUser.id))
      .limit(1);

    const roleLabel = membership ? (ROLE_DISPLAY[membership.role] ?? membership.role) : "existing user";
    return {
      reason: "user_exists",
      existingRole: roleLabel,
      message: `Email already exists (registered as ${roleLabel}). Please use a different email address.`,
    };
  }

  const now = new Date();
  const pendingInvites = await db
    .select({
      tenantId: invitations.tenantId,
      role: invitations.role,
    })
    .from(invitations)
    .where(
      and(
        eq(invitations.email, email),
        inArray(invitations.role, ["tpo", "coordinator", "student", "recruiter"]),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, now)
      )
    );

  const blockingInvite = pendingInvites.find((inv) => {
    const ignore = options?.ignorePendingInviteFor;
    if (ignore && inv.tenantId === ignore.tenantId && ignore.roles.includes(inv.role)) {
      return false;
    }
    return true;
  });

  if (blockingInvite) {
    const roleLabel = ROLE_DISPLAY[blockingInvite.role] ?? blockingInvite.role;
    return {
      reason: "pending_invite",
      existingRole: `Pending ${roleLabel} invite`,
      message: `Email already exists with a pending ${roleLabel} invitation. Please use a different email address.`,
    };
  }

  const [pendingReq] = await db
    .select({ id: collegeRegistrationRequests.id })
    .from(collegeRegistrationRequests)
    .where(
      and(
        eq(collegeRegistrationRequests.tpoEmail, email),
        eq(collegeRegistrationRequests.status, "submitted")
      )
    )
    .limit(1);

  if (pendingReq && pendingReq.id !== options?.ignoreSubmittedRequestId) {
    return {
      reason: "pending_college_request",
      existingRole: "Pending Primary TPO request",
      message: "Email already exists on a pending institution onboarding request. Please use a different email address.",
    };
  }

  return null;
}
