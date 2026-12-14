import { describe, expect, it } from "vitest";
import {
  AnnouncementCreateSchema,
  ApplicationUpdateSchema,
  AssignRecruiterDriveSchema,
  AtsAnalyzeRequestSchema,
  CompanyUpdateSchema,
  ConfirmOffersSchema,
  CsvStudentImportSchema,
  DriveCreateSchema,
  DriveNudgeSchema,
  DriveScheduleCreateSchema,
  DriveScheduleUpdateSchema,
  DriveUpdateSchema,
  EligibilityOverrideSchema,
  FileUploadIntentSchema,
  InviteRecruiterSchema,
  InviteStaffSchema,
  LoginSchema,
  MfaCodeSchema,
  MfaDisableSchema,
  MfaVerifyLoginSchema,
  MockTestCreateSchema,
  OwnershipTransferAcceptSchema,
  OwnershipTransferInitiateSchema,
  ReminderPolicyUpdateSchema,
  RetentionExecuteSchema,
  RetentionPolicyUpdateSchema,
  StudentContactUpdateSchema,
  StudentCreateSchema,
  StudentOtpRequestSchema,
  StudentOtpVerifyPasswordSchema,
  StudentSelfProfileUpdateSchema,
  UpdateStudentAcademicsSchema,
  hasPermission,
  type ActorContext,
} from "@campusbridge/shared";
import { app } from "./app.js";
import { generateInitialPassword, generateNumericOtp, hashPassword, verifyPassword } from "./lib/crypto.js";
import { getPostgresErrorCode, isValidUuid } from "./lib/http.js";
import {
  buildOtpAuthUri,
  generateMfaBackupCodes,
  generateTotpCode,
  generateTotpSecret,
  normalizeAndHashBackupCode,
  verifyTotpCode,
} from "./lib/totp.js";
import { isStudentInCoordinatorScopes } from "./middleware/rbac.js";
import { inspectObjectBytesSafety } from "./modules/files/scanner.js";
import { matchesExpectedMagicBytes } from "./modules/files/storage.js";
import { buildDriveOutcomePdf, buildInstitutionalSummaryPdf } from "./modules/reports/pdf.js";
import {
  buildDrivePublishedEmail,
  buildDriveTargetedNudgeEmail,
  buildOfferReleasedEmail,
  buildPrimaryTpoAcceptedEmail,
  buildRecruiterInviteEmail,
  buildStaffInviteEmail,
  buildStudentInviteEmail,
  buildStudentPasswordOtpEmail,
} from "./modules/notifications/templates.js";
import { extractTextFromPdfBytes } from "./modules/students/pdf-text.js";
import {
  encodeRfc2047Header,
  parseFromAddress,
  resolveDistinctReplyTo,
  resolveSmtpClientDomain,
} from "./modules/notifications/email.js";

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
    expect(stuMail.html).toContain('<html lang="en">');
    expect(Array.from(stuMail.subject).some((ch) => (ch.codePointAt(0) ?? 0) > 127)).toBe(false);
  });

  it("grants coordinators scoped student creation but never college-wide writes", () => {
    expect(hasPermission(coordinator, "students:write_scoped")).toBe(true);
    expect(hasPermission(coordinator, "students:write_all")).toBe(false);
  });

  it("parses SMTP headers, EHLO domain, distinct Reply-To, and RFC 2047 encoding safely", () => {
    expect(parseFromAddress('CampusSphere <majinstudios03@gmail.com>', "fallback@test.com")).toEqual({
      name: "CampusSphere",
      email: "majinstudios03@gmail.com",
    });
    expect(parseFromAddress('"CampusBridge" <majinstudios03@gmail.com>', "fallback@test.com")).toEqual({
      name: "CampusSphere",
      email: "majinstudios03@gmail.com",
    });
    expect(parseFromAddress(undefined, "fallback@test.com")).toEqual({
      name: "CampusSphere",
      email: "fallback@test.com",
    });

    expect(
      resolveSmtpClientDomain(
        { WEB_ORIGIN: "https://campussphere.pages.dev,https://*.campussphere.pages.dev,http://localhost:5173" },
        "majinstudios03@gmail.com"
      )
    ).toBe("campussphere.pages.dev");
    expect(resolveSmtpClientDomain({ WEB_ORIGIN: "http://localhost:5173" }, "majinstudios03@gmail.com")).toBe(
      "campussphere.pages.dev"
    );

    expect(resolveDistinctReplyTo("majinstudios03@gmail.com", "majinstudios03@gmail.com")).toBeUndefined();
    expect(resolveDistinctReplyTo("Support <support@campussphere.in>", "noreply@campussphere.in")).toEqual({
      name: "Support",
      email: "support@campussphere.in",
    });

    expect(encodeRfc2047Header("Eligible Drive: Acme - SDE Intern")).toBe("Eligible Drive: Acme - SDE Intern");
    const encoded = encodeRfc2047Header(
      "Activate your CampusSphere Account — St. Xavier's Autonomous College of Engineering and Technology"
    );
    for (const part of encoded.split("\r\n ")) {
      expect(part.length).toBeLessThanOrEqual(75);
      expect(part.startsWith("=?UTF-8?B?")).toBe(true);
      expect(part.endsWith("?=")).toBe(true);
    }
  });

  it("enforces M1 boundaries between TPO, Recruiter, and Student for drives and offers", () => {
    const student: ActorContext = {
      userId: "u5",
      email: "stu@college.edu.in",
      role: "student",
      tenantId: "t1",
      membershipId: "m5",
      isPrimaryOwner: false,
    };

    expect(hasPermission(primaryTpo, "companies:manage")).toBe(true);
    expect(hasPermission(primaryTpo, "drives:manage")).toBe(true);
    expect(hasPermission(primaryTpo, "eligibility:override")).toBe(true);
    expect(hasPermission(primaryTpo, "offers:confirm_official")).toBe(true);

    expect(hasPermission(recruiter, "drives:read_assigned")).toBe(true);
    expect(hasPermission(recruiter, "offers:submit_results")).toBe(true);
    expect(hasPermission(recruiter, "offers:confirm_official")).toBe(false);
    expect(hasPermission(recruiter, "drives:manage")).toBe(false);
    expect(hasPermission(recruiter, "eligibility:override")).toBe(false);
    expect(hasPermission(recruiter, "companies:manage")).toBe(false);

    expect(hasPermission(student, "applications:create_own")).toBe(true);
    expect(hasPermission(student, "offers:respond_own")).toBe(true);
    expect(hasPermission(student, "applications:manage")).toBe(false);
    expect(hasPermission(student, "offers:confirm_official")).toBe(false);
  });

  it("requires an explicit audit reason for eligibility overrides and validates M1 schemas", () => {
    const missingReason = EligibilityOverrideSchema.safeParse({
      student_id: "00000000-0000-4000-8000-000000000001",
      override_type: "force_eligible",
      reason: "no",
    });
    expect(missingReason.success).toBe(false);

    const validOverride = EligibilityOverrideSchema.safeParse({
      student_id: "00000000-0000-4000-8000-000000000001",
      override_type: "force_eligible",
      reason: "Approved late grade update from controller of exams",
    });
    expect(validOverride.success).toBe(true);

    expect(
      InviteRecruiterSchema.safeParse({
        company_id: "00000000-0000-4000-8000-000000000002",
        email: "HR@ACME.COM",
        full_name: "Priya HR",
      }).success
    ).toBe(true);

    expect(
      DriveCreateSchema.safeParse({
        company_id: "00000000-0000-4000-8000-000000000002",
        academic_year_id: "00000000-0000-4000-8000-000000000003",
        title: "Software Engineer 2026",
        min_cgpa: 7.5,
      }).success
    ).toBe(true);

    expect(
      ConfirmOffersSchema.safeParse({
        application_ids: ["00000000-0000-4000-8000-000000000004"],
        offer_type: "fte",
        ctc_amount: 1200000,
      }).success
    ).toBe(true);

    expect(
      StudentCreateSchema.safeParse({
        roll_number: "23CS001",
        full_name: "Aarav",
        email: "aarav@college.edu.in",
        department_id: "00000000-0000-4000-8000-000000000005",
        batch_id: "00000000-0000-4000-8000-000000000006",
        current_cgpa: 8.4,
        active_backlogs: 0,
      }).success
    ).toBe(true);

    expect(
      UpdateStudentAcademicsSchema.safeParse({
        current_cgpa: 8.75,
        active_backlogs: 0,
      }).success
    ).toBe(true);
    expect(
      UpdateStudentAcademicsSchema.safeParse({
        current_cgpa: 12.5,
        active_backlogs: 0,
      }).success
    ).toBe(false);

    expect(
      CsvStudentImportSchema.safeParse({
        rows: [
          {
            roll_number: "23CS002",
            full_name: "Diya",
            email: "DIYA@COLLEGE.EDU.IN",
            department_code: "cse",
            graduation_year: "2027",
            current_cgpa: "8.1",
            active_backlogs: "0",
          },
        ],
      }).success
    ).toBe(true);

    expect(
      DriveScheduleCreateSchema.safeParse({
        application_id: "00000000-0000-4000-8000-000000000007",
        slot_type: "interview",
        title: "Technical Round 1",
        scheduled_start: "2026-12-10T09:00:00Z",
        scheduled_end: "2026-12-10T10:00:00Z",
      }).success
    ).toBe(true);
    expect(
      DriveScheduleCreateSchema.safeParse({
        application_id: "00000000-0000-4000-8000-000000000007",
        title: "Invalid Reverse Slot",
        scheduled_start: "2026-12-10T10:00:00Z",
        scheduled_end: "2026-12-10T09:00:00Z",
      }).success
    ).toBe(false);
    expect(
      DriveScheduleUpdateSchema.safeParse({ status: "completed", feedback: "Passed", rating: 5 }).success
    ).toBe(true);
    expect(
      OwnershipTransferInitiateSchema.safeParse({
        target_membership_id: "00000000-0000-4000-8000-000000000008",
        current_password: "Password#123",
      }).success
    ).toBe(true);
    expect(
      OwnershipTransferAcceptSchema.safeParse({
        token: "abcdefghijklmnopqr",
        password: "Password#123",
      }).success
    ).toBe(true);
  });

  it("escapes HTML in M1 recruiter invite, drive publish, and offer release emails", () => {
    const recMail = buildRecruiterInviteEmail({
      collegeName: "NIT <Campus>",
      companyName: "Acme & Co",
      recruiterName: "Riya",
      inviterName: "Dr. Rao",
      activationUrl: "https://app.example.com/activate?token=rec1",
    });
    expect(recMail.html).toContain("NIT &lt;Campus&gt;");
    expect(recMail.html).toContain("Acme &amp; Co");

    const driveMail = buildDrivePublishedEmail({
      collegeName: "NIT",
      studentName: "Aarav",
      companyName: "Acme",
      driveTitle: "SDE <Intern>",
      deadlineText: "20 Dec 2026",
      portalUrl: "https://app.example.com/student",
    });
    expect(driveMail.html).toContain("SDE &lt;Intern&gt;");

    const offerMail = buildOfferReleasedEmail({
      collegeName: "NIT",
      studentName: "Aarav",
      companyName: "Acme & Co",
      driveTitle: "SDE <FTE>",
      offerType: "fte",
      portalUrl: "https://app.example.com/student",
    });
    expect(offerMail.subject).toBe("Official Placement Offer: Acme & Co (SDE <FTE>)");
    expect(offerMail.html).toContain("SDE &lt;FTE&gt;");
  });

  it("validates UUID strings and extracts PostgreSQL error codes reliably", () => {
    expect(isValidUuid("00000000-0000-4000-8000-000000000008")).toBe(true);
    expect(isValidUuid("not-a-uuid")).toBe(false);
    expect(isValidUuid("")).toBe(false);

    expect(getPostgresErrorCode({ code: "23505" })).toBe("23505");
    expect(getPostgresErrorCode({ message: "wrap", cause: { code: "22P02" } })).toBe("22P02");
    expect(getPostgresErrorCode(new Error("plain error"))).toBeNull();
    expect(getPostgresErrorCode(null)).toBeNull();
  });

  it("validates enriched drive variations, skills, announcements, and mock test schemas", () => {
    expect(
      DriveCreateSchema.safeParse({
        company_id: "00000000-0000-4000-8000-000000000001",
        academic_year_id: "00000000-0000-4000-8000-000000000002",
        title: "Full Stack Engineer",
        job_type: "internship_plus_ppo",
        ctc_min: 1000000,
        ctc_max: 1400000,
        stipend_monthly: 45000,
        required_skills: ["React", "TypeScript", "PostgreSQL"],
        compensation_details: "6m intern + PPO conversion",
      }).success
    ).toBe(true);

    expect(
      AnnouncementCreateSchema.safeParse({
        title: "Pre-Placement Talk Schedule",
        body: "Join main auditorium at 10 AM sharp.",
        category: "drive",
        audience: "all_students",
        is_pinned: true,
      }).success
    ).toBe(true);

    expect(
      MockTestCreateSchema.safeParse({
        title: "DSA Mock #1",
        topic: "coding",
        duration_minutes: 45,
        passing_score_pct: 60,
        questions: [
          {
            prompt: "Binary search complexity?",
            options: ["O(1)", "O(log n)", "O(n)"],
            correct_index: 1,
          },
        ],
      }).success
    ).toBe(true);

    expect(
      DriveCreateSchema.safeParse({
        company_name: "Acme Cloud Systems",
        company_tier: "Product",
        title: "SDE Intern",
        recruiter_invite: {
          full_name: "Rohan Kulkarni",
          email: "rohan@acme.com",
          designation: "Campus Lead",
        },
      }).success
    ).toBe(true);

    expect(DriveCreateSchema.safeParse({ title: "Missing Company Drive" }).success).toBe(false);

    expect(
      InviteRecruiterSchema.safeParse({
        company_name: "Zeta Systems",
        full_name: "Ananya",
        email: "ananya@zeta.tech",
      }).success
    ).toBe(true);

    expect(
      AssignRecruiterDriveSchema.safeParse({
        recruiter_invite: { full_name: "Kiran", email: "kiran@zeta.tech" },
      }).success
    ).toBe(true);

    expect(AssignRecruiterDriveSchema.safeParse({ can_update_stages: true }).success).toBe(false);

    expect(
      DriveUpdateSchema.safeParse({
        title: "Senior SDE Intern",
        ctc_max: 1600000,
        min_cgpa: 7.5,
      }).success
    ).toBe(true);

    expect(
      CompanyUpdateSchema.safeParse({
        name: "Acme Cloud Systems",
        tier: "Product",
        website: "",
      }).success
    ).toBe(true);

    expect(
      ApplicationUpdateSchema.safeParse({
        custom_answers: { location: "Bengaluru" },
        external_confirmed: true,
        external_confirmation_ref: "REF-101",
      }).success
    ).toBe(true);
  });

  it("blocks unauthenticated candidate data & drive round edits", async () => {
    const appPatchRes = await app.request(
      "/api/v1/applications/00000000-0000-4000-8000-000000000001",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ external_confirmed: true }),
      },
      { APP_ENV: "test" }
    );
    expect(appPatchRes.status).toBe(401);

    const stagePatchRes = await app.request(
      "/api/v1/drives/00000000-0000-4000-8000-000000000001/stages/00000000-0000-4000-8000-000000000002",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage_name: "System Design" }),
      },
      { APP_ENV: "test" }
    );
    expect(stagePatchRes.status).toBe(401);

    expect(
      FileUploadIntentSchema.safeParse({
        category: "photo",
        filename: "passport.jpg",
        mime_type: "image/jpeg",
        size_bytes: 120_000,
      }).success
    ).toBe(true);
    expect(StudentContactUpdateSchema.safeParse({ phone: "+919876543210" }).success).toBe(true);

    // Direct student provisioning requires only Name + Email (roll_number, dept, batch, initial_password optional)
    expect(
      StudentCreateSchema.safeParse({
        full_name: "Initial Student",
        email: "initial@college.edu.in",
      }).success
    ).toBe(true);

    expect(
      StudentSelfProfileUpdateSchema.safeParse({
        roll_number: "23CSE099",
        phone: "9876543210",
        tenth_pct: 91.5,
        twelfth_pct: 88.2,
        linkedin_url: "https://linkedin.com/in/student",
      }).success
    ).toBe(true);

    expect(StudentOtpRequestSchema.safeParse({ email: "student@college.edu.in" }).success).toBe(true);
    expect(
      StudentOtpVerifyPasswordSchema.safeParse({
        otp: "123456",
        new_password: "NewStrongPassword!1",
      }).success
    ).toBe(true);
    expect(
      StudentOtpVerifyPasswordSchema.safeParse({
        otp: "123",
        new_password: "NewStrongPassword!1",
      }).success
    ).toBe(false);

    const generatedPass = generateInitialPassword();
    expect(generatedPass.length).toBe(10);
    const otpCode = generateNumericOtp(6);
    expect(otpCode).toMatch(/^\d{6}$/);
    const otpMail = buildStudentPasswordOtpEmail({
      collegeName: "Alpha Tech",
      studentName: "Asha Rao",
      otp: otpCode,
    });
    expect(otpMail.text).toContain(otpCode);
  });

  it("validates ATS analysis schemas, PDF text extraction, and student-only passport permission boundaries", () => {
    expect(
      AtsAnalyzeRequestSchema.safeParse({
        source: "pasted_text",
        resume_text: "B.Tech CSE resume with TypeScript, PostgreSQL, and React projects.",
        drive_id: "11111111-1111-4111-8111-111111111111",
      }).success
    ).toBe(true);
    expect(AtsAnalyzeRequestSchema.safeParse({ source: "unknown_source" }).success).toBe(false);

    const samplePdf = `%PDF-1.4\n1 0 obj\n<< /Length 44 >>\nstream\nBT (Education: B.Tech CSE, TypeScript, SQL) Tj ET\nendstream\nendobj\n`;
    const extracted = extractTextFromPdfBytes(new TextEncoder().encode(samplePdf));
    expect(extracted).toContain("Education: B.Tech CSE, TypeScript, SQL");

    expect(
      hasPermission(
        { userId: "s1", email: "s@c.edu", role: "student", tenantId: "t1", membershipId: "m1", isPrimaryOwner: false },
        "students:passport_own"
      )
    ).toBe(true);
    expect(
      hasPermission(
        { userId: "t1", email: "tpo@c.edu", role: "tpo", tenantId: "t1", membershipId: "m2", isPrimaryOwner: true },
        "students:passport_own"
      )
    ).toBe(false);
    expect(
      hasPermission(
        { userId: "r1", email: "hr@co.com", role: "recruiter", tenantId: "t1", membershipId: "m3", isPrimaryOwner: false },
        "students:passport_own"
      )
    ).toBe(false);
  });

  it("enforces malware structural inspection, TOTP MFA verification, PDF report rendering, and retention validation", async () => {
    // 1. Malware scanner (PD-02)
    const cleanPdf = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n");
    expect(inspectObjectBytesSafety("application/pdf", cleanPdf).scan_status).toBe("clean");

    const jsPdf = new TextEncoder().encode("%PDF-1.4\n/JavaScript (app.alert(1))\n%%EOF\n");
    expect(inspectObjectBytesSafety("application/pdf", jsPdf).scan_status).toBe("flagged");

    const mzSpoof = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    expect(inspectObjectBytesSafety("application/pdf", mzSpoof).scan_status).toBe("flagged");

    const cleanPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(inspectObjectBytesSafety("image/png", cleanPng).scan_status).toBe("clean");

    const polyglotPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new TextEncoder().encode("<script>alert(1)</script>"),
    ]);
    expect(inspectObjectBytesSafety("image/png", polyglotPng).scan_status).toBe("flagged");

    // 2. TOTP MFA & backup codes
    const secret = generateTotpSecret();
    expect(secret.length).toBeGreaterThanOrEqual(24);
    expect(buildOtpAuthUri({ accountEmail: "tpo@college.edu.in", secret })).toContain("otpauth://totp/");

    const nowMs = Date.now();
    const totp = await generateTotpCode(secret, nowMs);
    expect(totp).toMatch(/^\d{6}$/);
    expect(await verifyTotpCode(secret, totp, 1, nowMs)).toBe(true);
    expect(await verifyTotpCode(secret, "000000", 0, nowMs + 60_000_000)).toBe(false);

    const backups = await generateMfaBackupCodes(6);
    expect(backups.codes).toHaveLength(6);
    expect(await normalizeAndHashBackupCode(backups.codes[0]!)).toBe(backups.hashes[0]);

    expect(MfaCodeSchema.safeParse({ code: "123456" }).success).toBe(true);
    expect(MfaCodeSchema.safeParse({ code: "123" }).success).toBe(false);
    expect(MfaVerifyLoginSchema.safeParse({ mfa_token: "a".repeat(32), code: "123456" }).success).toBe(true);
    expect(MfaDisableSchema.safeParse({ current_password: "Password#2026", code: backups.codes[0]! }).success).toBe(true);

    // 3. Server-side PDF reports (PD-03)
    const summaryPdf = await buildInstitutionalSummaryPdf({
      institutionName: "Alpha Tech — Campus",
      aisheCode: "AISHE-100",
      officialDomain: "alpha.edu.in",
      generatedAtIso: "2026-12-14T18:00:00Z",
      metrics: {
        students: 120,
        placedStudents: 84,
        departments: 3,
        batches: 2,
        companies: 12,
        drives: 15,
        openDrives: 4,
        applicationsTotal: 420,
        offersReleased: 92,
        offersAccepted: 84,
      },
      departmentBreakdown: [{ code: "CSE", name: "Computer Science", students: 60, placed: 50, offers: 55 }],
      recentDrives: [{ companyName: "Acme", title: "SDE", jobType: "full_time", status: "in_progress", applicants: 40, offers: 8 }],
    });
    expect(new TextDecoder("latin1").decode(summaryPdf.subarray(0, 5))).toBe("%PDF-");

    const drivePdf = await buildDriveOutcomePdf({
      institutionName: "Alpha Tech",
      companyName: "Acme",
      driveTitle: "Backend Engineer",
      status: "registration_open",
      jobType: "full_time",
      workMode: "onsite",
      location: "Bengaluru",
      ctcLabel: "₹12,00,000 — ₹16,00,000",
      minCgpa: "7.50",
      maxActiveBacklogs: 0,
      scopeLabel: "Coordinator Assigned Scope",
      generatedAtIso: "2026-12-14T18:00:00Z",
      stageCounts: [{ stageName: "Application Verified", count: 1 }],
      candidates: [
        {
          rollNumber: "23CS01",
          fullName: "Asha Rao",
          deptCode: "CSE",
          batchLabel: "23-2027",
          cgpa: "9.10",
          stageName: "Application Verified",
          status: "submitted",
          offerStatus: "-",
        },
      ],
    });
    expect(new TextDecoder("latin1").decode(drivePdf.subarray(0, 5))).toBe("%PDF-");

    // 4. Retention policy (PD-05) & protected endpoints
    expect(RetentionPolicyUpdateSchema.safeParse({ graduate_retention_years: 3, auto_anonymize: true }).success).toBe(true);
    expect(RetentionPolicyUpdateSchema.safeParse({ graduate_retention_years: 5, auto_anonymize: false }).success).toBe(true);
    expect(RetentionPolicyUpdateSchema.safeParse({ graduate_retention_years: 2, auto_anonymize: false }).success).toBe(false);
    expect(RetentionExecuteSchema.safeParse({ reason: "ok", dry_run: true }).success).toBe(false);
    expect(RetentionExecuteSchema.safeParse({ reason: "Annual graduate purge", dry_run: true }).success).toBe(true);

    for (const protectedPath of [
      "/api/v1/dashboards/tpo/report.pdf",
      "/api/v1/drives/00000000-0000-4000-8000-000000000001/report.pdf",
      "/api/v1/auth/mfa/status",
      "/api/v1/org/retention",
      "/api/v1/org/reminder-policy",
      "/api/v1/files/scans",
      "/api/v1/platform/operations",
      "/api/v1/announcements/00000000-0000-4000-8000-000000000001/telemetry",
    ]) {
      const r = await app.request(protectedPath, { method: "GET" }, { APP_ENV: "test" });
      expect(r.status).toBe(401);
    }

    // 5. M2 Nudge & Telemetry Contracts
    expect(DriveNudgeSchema.safeParse({ custom_message: "Apply before 5 PM" }).success).toBe(true);
    expect(
      ReminderPolicyUpdateSchema.safeParse({
        hours_before_deadline: [48, 12, 2],
        max_daily_nudges_per_user: 3,
      }).success
    ).toBe(true);
    expect(
      ReminderPolicyUpdateSchema.safeParse({
        hours_before_deadline: [],
        max_daily_nudges_per_user: 25,
      }).success
    ).toBe(false);

    const nudgeMail = buildDriveTargetedNudgeEmail({
      collegeName: "Alpha Tech",
      studentName: "Asha Rao",
      companyName: "Acme",
      driveTitle: "Backend Engineer",
      senderName: "TPO",
      deadlineText: "2026-12-20",
      customMessage: "Complete registration today",
      portalUrl: "https://campussphere.pages.dev/apply/d-1",
    });
    expect(nudgeMail.subject).toContain("Acme");
    expect(nudgeMail.text).toContain("Complete registration today");
  });
});
