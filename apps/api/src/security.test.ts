import { describe, expect, it } from "vitest";
import { hasPermission, type ActorContext } from "@campusbridge/shared";
import { isStudentInCoordinatorScopes } from "./middleware/rbac.js";
import { matchesExpectedMagicBytes } from "./modules/files/storage.js";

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

describe("CampusBridge Permission Matrix & Scope Isolation", () => {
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

  it("rejects spoofed PDF uploads whose magic bytes do not start with %PDF", () => {
    const validPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const spoofedExe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
    expect(matchesExpectedMagicBytes("application/pdf", validPdf)).toBe(true);
    expect(matchesExpectedMagicBytes("application/pdf", spoofedExe)).toBe(false);
  });
});
