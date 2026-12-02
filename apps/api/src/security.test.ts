import { describe, expect, it } from "vitest";
import { InviteStaffSchema, LoginSchema, hasPermission, type ActorContext } from "@campusbridge/shared";
import { hashPassword, verifyPassword } from "./lib/crypto.js";
import { isStudentInCoordinatorScopes } from "./middleware/rbac.js";
import { matchesExpectedMagicBytes } from "./modules/files/storage.js";
import { buildPrimaryTpoAcceptedEmail, buildStaffInviteEmail, buildStudentInviteEmail } from "./modules/notifications/templates.js";
import { parseFromAddress } from "./modules/notifications/email.js";

const primaryTpo: ActorContext = {
  userId: "u1",
  email: "tpo@college.edu.in",
  role: "tpo",
  tenantId: "t1",
  membershipId: "m1",
  isPrimaryOwner: true,
};

const additionalTpo: ActorContext = {
  ...primaryTpo,
  userId: "u2",
  isPrimaryOwner: false,
};

const coordinator: ActorContext = {
  userId: "u3",
  email: "coord@college.edu.in",
  role: "coordinator",
  tenantId: "t1",
  membershipId: "m3",
  isPrimaryOwner: false,
};

const recruiter: ActorContext = {
  userId: "u4",
  email: "hr@company.com",
  role: "recruiter",
  tenantId: "t1",
  membershipId: "m4",
  isPrimaryOwner: false,
};

describe("CampusBridge Permission Matrix, Auth & Scope Isolation", () => {
  it("restricts primary ownership transfer strictly to Primary TPO", () => {
    expect(hasPermission(primaryTpo, "org:ownership:transfer")).toBe(true);
    expect(hasPermission(additionalTpo, "org:ownership:transfer")).toBe(false);
    expect(hasPermission(coordinator, "org:ownership:transfer")).toBe(false);
  });

  it("blocks recruiters from unrestricted student DB reads and official offer confirmation", () => {
    expect(hasPermission(recruiter, "students:read_all")).toBe(false);
    expect(hasPermission(recruiter, "offers:confirm_official")).toBe(false);
    expect(hasPermission(recruiter, "drives:read_assigned")).toBe(true);
    expect(hasPermission(recruiter, "offers:submit_results")).toBe(true);
  });

  it("enforces coordinator scope boundaries across departments and branches", () => {
    const scopes = [
      {
        scopeType: "department",
        departmentId: "dept-cse",
        branchId: null,
        academicYearId: null,
        batchId: null,
        classSection: null,
      },
    ];
    expect(
      isStudentInCoordinatorScopes(
        { departmentId: "dept-cse", branchId: "br-cse", batchId: "b-2027", classSection: "A" },
        scopes
      )
    ).toBe(true);
    expect(
      isStudentInCoordinatorScopes(
        { departmentId: "dept-mech", branchId: "br-mech", batchId: "b-2027", classSection: "A" },
        scopes
      )
    ).toBe(false);
  });

  it("requires at least one assigned scope when inviting a Coordinator", () => {
    const emptyCoord = InviteStaffSchema.safeParse({
      email: "coord@college.edu.in",
      full_name: "Coord One",
      role: "coordinator",
      scopes: [],
    });
    expect(emptyCoord.success).toBe(false);

    const validAdditionalTpo = InviteStaffSchema.safeParse({
      email: "tpo2@college.edu.in",
      full_name: "TPO Two",
      role: "tpo",
      scopes: [],
    });
    expect(validAdditionalTpo.success).toBe(true);
  });

  it("rejects super_admin as a public portal login option", () => {
    const attempt = LoginSchema.safeParse({
      email: "admin@majinstudios.com",
      password: "password123",
      portal: "super_admin",
    });
    expect(attempt.success).toBe(false);
  });

  it("hashes and verifies passwords via WebCrypto PBKDF2", async () => {
    const digest = await hashPassword("CampusBridge#2026");
    expect(digest.startsWith("pbkdf2_sha256$")).toBe(true);
    await expect(verifyPassword("CampusBridge#2026", digest)).resolves.toBe(true);
    await expect(verifyPassword("WrongPassword", digest)).resolves.toBe(false);
  });

  it("rejects spoofed PDF uploads whose magic bytes do not start with %PDF", () => {
    const validPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const spoofedExe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
    expect(matchesExpectedMagicBytes("application/pdf", validPdf)).toBe(true);
    expect(matchesExpectedMagicBytes("application/pdf", spoofedExe)).toBe(false);
  });

  it("escapes HTML and renders activation URLs cleanly in ClickUp-style invitation emails", () => {
    const tpoMail = buildPrimaryTpoAcceptedEmail({
      collegeName: "ABC <Tech>",
      aisheCode: "C-101",
      tpoName: "Dr. Rao",
      activationUrl: "https://app.example.com/activate?token=abc",
    });
    expect(tpoMail.html).toContain("ABC &lt;Tech&gt;");
    expect(tpoMail.html).toContain("https://app.example.com/activate?token=abc");

    const staffMail = buildStaffInviteEmail({
      collegeName: "ABC Tech",
      inviteeName: "Prof. Nair",
      inviterName: "Dr. Rao",
      role: "coordinator",
      scopeSummary: "department",
      activationUrl: "https://app.example.com/activate?token=def",
    });
    expect(staffMail.subject).toContain("Placement Coordinator");
    expect(staffMail.text).toContain("Assigned Scope: department");

    const stuMail = buildStudentInviteEmail({
      collegeName: "ABC Tech",
      studentName: "Diya",
      rollNumber: "23CS01",
      inviterName: "Prof. Nair",
      activationUrl: "https://app.example.com/activate?token=ghi",
    });
    expect(stuMail.html).toContain("23CS01");
  });

  it("grants coordinators scoped student creation but never college-wide writes", () => {
    expect(hasPermission(coordinator, "students:write_scoped")).toBe(true);
    expect(hasPermission(coordinator, "students:write_all")).toBe(false);
  });

  it("parses SMTP From addresses cleanly", () => {
    expect(parseFromAddress('CampusBridge <majinstudios03@gmail.com>', "fallback@test.com")).toEqual({
      name: "CampusBridge",
      email: "majinstudios03@gmail.com",
    });
    expect(parseFromAddress(undefined, "fallback@test.com")).toEqual({
      name: "CampusBridge",
      email: "fallback@test.com",
    });
  });
});
