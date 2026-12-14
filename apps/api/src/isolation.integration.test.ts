import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  academicYears,
  announcements,
  applicationStageHistory,
  applications,
  batches,
  branches,
  collegeRegistrationRequests,
  companies,
  createDatabase,
  departments,
  driveEligibilityRules,
  driveGoogleFormLinks,
  driveSchedules,
  driveStages,
  driveStudentEligibility,
  drives,
  eligibilityOverrides,
  fileMetadata,
  googleOauthConnections,
  googleSyncLogs,
  invitations,
  mockTestAttempts,
  mockTests,
  offerStatusHistory,
  offers,
  platformAuditLogs,
  platformUsers,
  recruiterDriveAssignments,
  recruiters,
  studentAcademicRecords,
  studentProfiles,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import { eq, inArray, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "./app.js";
import type { Bindings } from "./env.js";
import { hashPassword } from "./lib/crypto.js";
import { generateTotpCode } from "./lib/totp.js";

function loadDatabaseUrl(): string | null {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const devVarsPath = path.resolve(currentDir, "../.dev.vars");
  if (!fs.existsSync(devVarsPath)) return null;
  const line = fs
    .readFileSync(devVarsPath, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("DATABASE_URL="));
  if (!line) return null;
  return line.replace(/^DATABASE_URL=/, "").trim().replace(/^"|"$/g, "");
}

const dbUrl = loadDatabaseUrl();
if (!dbUrl) {
  throw new Error("DATABASE_URL is required in environment or apps/api/.dev.vars to run isolation.integration.test.ts");
}

const TEST_RUN_ID = `it-${Date.now()}`;
const PASS = "IntegrationTest#2026";

// Intentionally omit SMTP / Resend keys so external email delivery stays offline (tests TS-15 non-blocking behavior)
const testEnv: Bindings = {
  APP_ENV: "test",
  WEB_ORIGIN: "http://localhost:5173",
  DATABASE_URL: dbUrl,
  AUTH_SECRET: "integration-test-auth-secret-32chars",
};

async function apiJson<T = unknown>(
  urlPath: string,
  init: RequestInit = {},
  token?: string,
  extraHeaders?: Record<string, string>
): Promise<{ status: number; body: T }> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  const res = await app.request(urlPath, { ...init, headers }, testEnv);
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

describe("CampusBridge Blueprint TS-01..TS-11 & TS-15 Isolation and M1 Workflow Integration", () => {
  const createdTenantIds: string[] = [];
  const createdReqAisheCodes: string[] = [];

  let superAdminUserId = "";
  let superAdminToken = "";
  let tpoAToken = "";
  let tpoBToken = "";
  let addlTpoAToken = "";
  let addlTpoAMembershipId = "";
  let coordAToken = "";
  let studentA1Token = "";
  let studentA2Token = "";
  let studentB1Token = "";
  let recruiterAToken = "";

  let tenantAId = "";
  let tenantBId = "";
  let acadYearAId = "";
  let deptCseId = "";
  let deptEceId = "";
  let batchAId = "";
  let studentA1Id = "";
  let studentA2Id = "";
  let companyAId = "";
  let recruiterAId = "";
  let driveAId = "";
  let draftDriveAId = "";
  let driveAStages: Array<{ id: string; stageName: string }> = [];
  let appA1Id = "";
  let fileA1Id = "";
  let scheduleA1Id = "";
  let offerA1Id = "";

  beforeAll(async () => {
    const { client, db } = createDatabase(dbUrl);
    try {
      const adminEmail = `${TEST_RUN_ID}_admin@majinstudios.com`;
      const hash = await hashPassword(PASS);
      const [adminUser] = await db
        .insert(users)
        .values({ email: adminEmail, fullName: "IT Super Admin", passwordHash: hash })
        .returning();
      superAdminUserId = adminUser!.id;
      await db.insert(platformUsers).values({ userId: adminUser!.id, platformRole: "super_admin", isActive: true });
    } finally {
      await client.end({ timeout: 2 });
    }

    const adminLogin = await apiJson<{ data: { token: string } }>("/api/v1/auth/platform/login", {
      method: "POST",
      body: JSON.stringify({ email: `${TEST_RUN_ID}_admin@majinstudios.com`, password: PASS }),
    });
    expect(adminLogin.status).toBe(200);
    superAdminToken = adminLogin.body.data.token;
  });

  afterAll(async () => {
    const { client, db } = createDatabase(dbUrl);
    try {
      for (const tid of createdTenantIds) {
        await withTenantTx(db, tid, async (tx) => {
          await tx.delete(googleSyncLogs).where(eq(googleSyncLogs.tenantId, tid));
          await tx.delete(driveGoogleFormLinks).where(eq(driveGoogleFormLinks.tenantId, tid));
          await tx.delete(googleOauthConnections).where(eq(googleOauthConnections.tenantId, tid));
          await tx.delete(offerStatusHistory).where(eq(offerStatusHistory.tenantId, tid));
          await tx.delete(offers).where(eq(offers.tenantId, tid));
          await tx.delete(announcements).where(eq(announcements.tenantId, tid));
          await tx.delete(mockTestAttempts).where(eq(mockTestAttempts.tenantId, tid));
          await tx.delete(mockTests).where(eq(mockTests.tenantId, tid));
          await tx.delete(driveSchedules).where(eq(driveSchedules.tenantId, tid));
          await tx.delete(applicationStageHistory).where(eq(applicationStageHistory.tenantId, tid));
          await tx.delete(applications).where(eq(applications.tenantId, tid));
          await tx.delete(eligibilityOverrides).where(eq(eligibilityOverrides.tenantId, tid));
          await tx.delete(driveStudentEligibility).where(eq(driveStudentEligibility.tenantId, tid));
          await tx.delete(driveEligibilityRules).where(eq(driveEligibilityRules.tenantId, tid));
          await tx.delete(driveStages).where(eq(driveStages.tenantId, tid));
          await tx.delete(recruiterDriveAssignments).where(eq(recruiterDriveAssignments.tenantId, tid));
          await tx.delete(drives).where(eq(drives.tenantId, tid));
          await tx.delete(recruiters).where(eq(recruiters.tenantId, tid));
          await tx.delete(companies).where(eq(companies.tenantId, tid));
          await tx.delete(studentAcademicRecords).where(eq(studentAcademicRecords.tenantId, tid));
          await tx.delete(studentProfiles).where(eq(studentProfiles.tenantId, tid));
          await tx.delete(fileMetadata).where(eq(fileMetadata.tenantId, tid));
          await tx.delete(batches).where(eq(batches.tenantId, tid));
          await tx.delete(branches).where(eq(branches.tenantId, tid));
          await tx.delete(departments).where(eq(departments.tenantId, tid));
          await tx.delete(academicYears).where(eq(academicYears.tenantId, tid));
          await tx.delete(invitations).where(eq(invitations.tenantId, tid));
        });
        await db.delete(tenants).where(eq(tenants.id, tid));
      }
      if (createdReqAisheCodes.length > 0) {
        await db
          .delete(collegeRegistrationRequests)
          .where(inArray(collegeRegistrationRequests.aisheCode, createdReqAisheCodes));
      }
      if (superAdminUserId) {
        await db.delete(platformAuditLogs).where(eq(platformAuditLogs.actorUserId, superAdminUserId));
      }
      await db.delete(users).where(like(users.email, `${TEST_RUN_ID}%`));
    } finally {
      await client.end({ timeout: 2 });
    }
  });

  it("TS-01: onboard and atomically provision College A & College B, rejecting duplicate AISHE codes", async () => {
    const aisheA = `AISHE-${TEST_RUN_ID}-A`;
    const aisheB = `AISHE-${TEST_RUN_ID}-B`;
    createdReqAisheCodes.push(aisheA, aisheB);

    const reqA = await apiJson<{ data: { id: string } }>("/api/v1/platform/college-requests", {
      method: "POST",
      body: JSON.stringify({
        college_name: `Alpha Engineering ${TEST_RUN_ID}`,
        aishe_code: aisheA,
        official_domain: `${TEST_RUN_ID}-alpha.edu.in`,
        city: "Hyderabad",
        state: "Telangana",
        tpo_name: "Primary TPO Alpha",
        tpo_email: `${TEST_RUN_ID}_tpo_a@alpha.edu.in`,
        tpo_phone: "9876543210",
      }),
    });
    expect(reqA.status).toBe(201);

    const dupAishe = await apiJson("/api/v1/platform/college-requests", {
      method: "POST",
      body: JSON.stringify({
        college_name: "Duplicate College",
        aishe_code: aisheA,
        official_domain: `${TEST_RUN_ID}-dup.edu.in`,
        city: "Pune",
        state: "Maharashtra",
        tpo_name: "Dup TPO",
        tpo_email: `${TEST_RUN_ID}_dup@dup.edu.in`,
        tpo_phone: "9876543211",
      }),
    });
    expect(dupAishe.status).toBe(409);

    const reqB = await apiJson<{ data: { id: string } }>("/api/v1/platform/college-requests", {
      method: "POST",
      body: JSON.stringify({
        college_name: `Beta Tech ${TEST_RUN_ID}`,
        aishe_code: aisheB,
        official_domain: `${TEST_RUN_ID}-beta.edu.in`,
        city: "Bengaluru",
        state: "Karnataka",
        tpo_name: "Primary TPO Beta",
        tpo_email: `${TEST_RUN_ID}_tpo_b@beta.edu.in`,
        tpo_phone: "9876543212",
      }),
    });
    expect(reqB.status).toBe(201);

    const appA = await apiJson<{ data: { tenant: { id: string }; activation_path: string } }>(
      `/api/v1/platform/college-requests/${reqA.body.data.id}/approve`,
      { method: "POST" },
      superAdminToken
    );
    expect(appA.status).toBe(200);
    tenantAId = appA.body.data.tenant.id;
    createdTenantIds.push(tenantAId);
    const tokenA = new URL(`http://x${appA.body.data.activation_path}`).searchParams.get("token")!;

    const appB = await apiJson<{ data: { tenant: { id: string }; activation_path: string } }>(
      `/api/v1/platform/college-requests/${reqB.body.data.id}/approve`,
      { method: "POST" },
      superAdminToken
    );
    expect(appB.status).toBe(200);
    tenantBId = appB.body.data.tenant.id;
    createdTenantIds.push(tenantBId);
    const tokenB = new URL(`http://x${appB.body.data.activation_path}`).searchParams.get("token")!;

    const actA = await apiJson<{ data: { token: string } }>("/api/v1/auth/invitations/accept", {
      method: "POST",
      body: JSON.stringify({ token: tokenA, password: PASS }),
    });
    expect(actA.status).toBe(200);
    tpoAToken = actA.body.data.token;

    const actB = await apiJson<{ data: { token: string } }>("/api/v1/auth/invitations/accept", {
      method: "POST",
      body: JSON.stringify({ token: tokenB, password: PASS }),
    });
    expect(actB.status).toBe(200);
    tpoBToken = actB.body.data.token;
  });

  it("provisions org hierarchy, scoped staff, students, companies, and recruiter in College A & B", async () => {
    const yearA = await apiJson<{ data: { id: string } }>(
      "/api/v1/org/academic-years",
      { method: "POST", body: JSON.stringify({ label: "2026-27", starts_on: "2026-06-01", ends_on: "2027-05-31" }) },
      tpoAToken
    );
    expect(yearA.status).toBe(201);
    acadYearAId = yearA.body.data.id;

    const cseA = await apiJson<{ data: { id: string } }>(
      "/api/v1/org/departments",
      { method: "POST", body: JSON.stringify({ code: "CSE", name: "Computer Science" }) },
      tpoAToken
    );
    expect(cseA.status).toBe(201);
    deptCseId = cseA.body.data.id;

    const eceA = await apiJson<{ data: { id: string } }>(
      "/api/v1/org/departments",
      { method: "POST", body: JSON.stringify({ code: "ECE", name: "Electronics" }) },
      tpoAToken
    );
    expect(eceA.status).toBe(201);
    deptEceId = eceA.body.data.id;

    const batchA = await apiJson<{ data: { id: string } }>(
      "/api/v1/org/batches",
      {
        method: "POST",
        body: JSON.stringify({ academic_year_id: acadYearAId, graduation_year: 2027, label: "Batch 2027" }),
      },
      tpoAToken
    );
    expect(batchA.status).toBe(201);
    batchAId = batchA.body.data.id;

    const invAddl = await apiJson<{ data: { activation_path: string } }>(
      "/api/v1/staff/invite",
      {
        method: "POST",
        body: JSON.stringify({ email: `${TEST_RUN_ID}_tpo2@alpha.edu.in`, full_name: "Addl TPO", role: "tpo" }),
      },
      tpoAToken
    );
    expect(invAddl.status).toBe(201);
    const actAddl = await apiJson<{ data: { token: string; membership: { id: string } } }>("/api/v1/auth/invitations/accept", {
      method: "POST",
      body: JSON.stringify({
        token: new URL(`http://x${invAddl.body.data.activation_path}`).searchParams.get("token"),
        password: PASS,
      }),
    });
    expect(actAddl.status).toBe(200);
    addlTpoAToken = actAddl.body.data.token;
    addlTpoAMembershipId = actAddl.body.data.membership.id;

    const invCoord = await apiJson<{ data: { activation_path: string } }>(
      "/api/v1/staff/invite",
      {
        method: "POST",
        body: JSON.stringify({
          email: `${TEST_RUN_ID}_coord_cse@alpha.edu.in`,
          full_name: "CSE Coord",
          role: "coordinator",
          scopes: [{ scope_type: "department", department_id: deptCseId }],
        }),
      },
      tpoAToken
    );
    expect(invCoord.status).toBe(201);
    const actCoord = await apiJson<{ data: { token: string } }>("/api/v1/auth/invitations/accept", {
      method: "POST",
      body: JSON.stringify({
        token: new URL(`http://x${invCoord.body.data.activation_path}`).searchParams.get("token"),
        password: PASS,
      }),
    });
    expect(actCoord.status).toBe(200);
    coordAToken = actCoord.body.data.token;

    const s1 = await apiJson<{
      data: { profile: { id: string }; initial_credentials: { email: string; initial_password: string } };
    }>(
      "/api/v1/students",
      {
        method: "POST",
        body: JSON.stringify({
          roll_number: "23CS01",
          full_name: "Eligible Alice",
          email: `${TEST_RUN_ID}_s1@alpha.edu.in`,
          initial_password: PASS,
          department_id: deptCseId,
          batch_id: batchAId,
          current_cgpa: 8.75,
          active_backlogs: 0,
        }),
      },
      tpoAToken
    );
    expect(s1.status).toBe(201);
    studentA1Id = s1.body.data.profile.id;
    const actS1 = await apiJson<{ data: { token: string } }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: s1.body.data.initial_credentials.email,
        password: s1.body.data.initial_credentials.initial_password,
        portal: "student",
      }),
    });
    expect(actS1.status).toBe(200);
    studentA1Token = actS1.body.data.token;

    const s2 = await apiJson<{
      data: { profile: { id: string }; initial_credentials: { email: string; initial_password: string } };
    }>(
      "/api/v1/students",
      {
        method: "POST",
        body: JSON.stringify({
          roll_number: "23EC01",
          full_name: "Ineligible Bob",
          email: `${TEST_RUN_ID}_s2@alpha.edu.in`,
          department_id: deptEceId,
          batch_id: batchAId,
          current_cgpa: 6.1,
          active_backlogs: 2,
        }),
      },
      tpoAToken
    );
    expect(s2.status).toBe(201);
    studentA2Id = s2.body.data.profile.id;
    const actS2 = await apiJson<{ data: { token: string } }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: s2.body.data.initial_credentials.email,
        password: s2.body.data.initial_credentials.initial_password,
        portal: "student",
      }),
    });
    expect(actS2.status).toBe(200);
    studentA2Token = actS2.body.data.token;

    // Seed an active resume metadata record directly for Student A1
    const { client, db } = createDatabase(dbUrl);
    try {
      await withTenantTx(db, tenantAId, async (tx) => {
        const [stuRow] = await tx
          .select({ userId: studentProfiles.userId })
          .from(studentProfiles)
          .where(eq(studentProfiles.id, studentA1Id));
        const [meta] = await tx
          .insert(fileMetadata)
          .values({
            tenantId: tenantAId,
            ownerUserId: stuRow!.userId,
            category: "resume",
            r2ObjectKey: `tenants/${tenantAId}/resumes/${TEST_RUN_ID}.pdf`,
            originalFilename: "alice_resume.pdf",
            mimeType: "application/pdf",
            sizeBytes: 1024,
            uploadStatus: "active",
          })
          .returning();
        fileA1Id = meta!.id;
        await tx
          .update(studentProfiles)
          .set({ primaryResumeFileId: fileA1Id })
          .where(eq(studentProfiles.id, studentA1Id));
      });
    } finally {
      await client.end({ timeout: 2 });
    }

    // College B student
    const yB = await apiJson<{ data: { id: string } }>(
      "/api/v1/org/academic-years",
      { method: "POST", body: JSON.stringify({ label: "2026-27", starts_on: "2026-06-01", ends_on: "2027-05-31" }) },
      tpoBToken
    );
    const dB = await apiJson<{ data: { id: string } }>(
      "/api/v1/org/departments",
      { method: "POST", body: JSON.stringify({ code: "CSE", name: "CSE Beta" }) },
      tpoBToken
    );
    const bB = await apiJson<{ data: { id: string } }>(
      "/api/v1/org/batches",
      {
        method: "POST",
        body: JSON.stringify({ academic_year_id: yB.body.data.id, graduation_year: 2027, label: "Beta 2027" }),
      },
      tpoBToken
    );
    const sB = await apiJson<{ data: { initial_credentials: { email: string; initial_password: string } } }>(
      "/api/v1/students",
      {
        method: "POST",
        body: JSON.stringify({
          roll_number: "23B01",
          full_name: "Beta Student",
          email: `${TEST_RUN_ID}_sb@beta.edu.in`,
          department_id: dB.body.data.id,
          batch_id: bB.body.data.id,
          current_cgpa: 8.5,
        }),
      },
      tpoBToken
    );
    const actSB = await apiJson<{ data: { token: string } }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: sB.body.data.initial_credentials.email,
        password: sB.body.data.initial_credentials.initial_password,
        portal: "student",
      }),
    });
    expect(actSB.status).toBe(200);
    studentB1Token = actSB.body.data.token;

    // Company A & Recruiter A
    const comp = await apiJson<{ data: { id: string } }>(
      "/api/v1/companies",
      { method: "POST", body: JSON.stringify({ name: `Acme ${TEST_RUN_ID}`, tier: "Product" }) },
      tpoAToken
    );
    expect(comp.status).toBe(201);
    companyAId = comp.body.data.id;

    const rec = await apiJson<{ data: { invitation: { id: string }; activation_path: string } }>(
      "/api/v1/companies/recruiters/invite",
      {
        method: "POST",
        body: JSON.stringify({
          company_id: companyAId,
          email: `${TEST_RUN_ID}_hr@acme.com`,
          full_name: "HR Acme",
          designation: "Lead",
        }),
      },
      tpoAToken
    );
    expect(rec.status).toBe(201);
    const actRec = await apiJson<{ data: { token: string } }>("/api/v1/auth/invitations/accept", {
      method: "POST",
      body: JSON.stringify({
        token: new URL(`http://x${rec.body.data.activation_path}`).searchParams.get("token"),
        password: PASS,
      }),
    });
    expect(actRec.status).toBe(200);
    recruiterAToken = actRec.body.data.token;

    const recList = await apiJson<{ data: Array<{ recruiterId: string; email: string }> }>(
      "/api/v1/companies/recruiters",
      {},
      tpoAToken
    );
    expect(recList.status).toBe(200);
    recruiterAId = recList.body.data.find((r) => r.email === `${TEST_RUN_ID}_hr@acme.com`)!.recruiterId;
  });

  it("TS-02 & TS-03: blocks cross-tenant lookups, spoofed X-Tenant-ID headers, and peer file access", async () => {
    // Spoofed X-Tenant-ID pointing to College A using College B TPO session
    const spoofed = await apiJson(
      `/api/v1/students/${studentA1Id}`,
      {},
      tpoBToken,
      { "X-Tenant-ID": tenantAId }
    );
    expect(spoofed.status).toBe(403);

    // Direct lookup of College A student from College B TPO
    const crossStudent = await apiJson(`/api/v1/students/${studentA1Id}`, {}, tpoBToken);
    expect(crossStudent.status).toBe(404);

    // Direct PostgreSQL FORCE RLS isolation check using a NOBYPASSRLS role inside a transaction
    const { client, db } = createDatabase(dbUrl);
    try {
      await db.transaction(async (tx) => {
        const rlsFlags = await tx.execute(
          sql`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('student_profiles', 'drives', 'applications', 'offers', 'drive_schedules')`
        );
        for (const r of rlsFlags) {
          expect(r.relrowsecurity).toBe(true);
          expect(r.relforcerowsecurity).toBe(true);
        }

        await tx.execute(sql`DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cb_rls_probe') THEN
            CREATE ROLE cb_rls_probe NOLOGIN NOBYPASSRLS;
          END IF;
          EXECUTE format('GRANT cb_rls_probe TO %I', current_user);
        END $$`);
        await tx.execute(sql`GRANT SELECT ON student_profiles TO cb_rls_probe`);
        await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantBId}, true)`);
        await tx.execute(sql`SET LOCAL ROLE cb_rls_probe`);

        // Unfiltered query without explicit tenant_id predicate must still return 0 rows due to FORCE RLS
        const rows = await tx.select({ id: studentProfiles.id }).from(studentProfiles).where(eq(studentProfiles.id, studentA1Id));
        expect(rows.length).toBe(0);

        await tx.execute(sql`RESET ROLE`);
        await tx.execute(sql`REVOKE ALL ON student_profiles FROM cb_rls_probe`);
        await tx.execute(sql`DO $$ BEGIN
          EXECUTE format('REVOKE cb_rls_probe FROM %I', current_user);
        END $$`);
        await tx.execute(sql`DROP ROLE IF EXISTS cb_rls_probe`);
      });
    } finally {
      await client.end({ timeout: 2 });
    }

    // Cross-tenant & peer file download checks
    const crossFile = await apiJson(`/api/v1/files/${fileA1Id}/download-url`, {}, tpoBToken);
    expect(crossFile.status).toBe(404);

    const peerFile = await apiJson(`/api/v1/files/${fileA1Id}/download-url`, {}, studentA2Token);
    expect(peerFile.status).toBe(403);

    const crossStudentFile = await apiJson(`/api/v1/files/${fileA1Id}/download-url`, {}, studentB1Token);
    expect(crossStudentFile.status).toBe(404);
  });

  it("TS-04: protects Primary TPO ownership and executes atomic re-authenticated ownership transfer", async () => {
    const tpoList = await apiJson<{ data: { members: Array<{ membershipId: string; isPrimaryOwner: boolean }> } }>(
      "/api/v1/staff",
      {},
      tpoAToken
    );
    const primaryMember = tpoList.body.data.members.find((m) => m.isPrimaryOwner)!;

    // Additional TPO cannot suspend Primary TPO
    const suspendPrimary = await apiJson(
      `/api/v1/staff/${primaryMember.membershipId}/status`,
      { method: "PATCH", body: JSON.stringify({ status: "suspended" }) },
      addlTpoAToken
    );
    expect(suspendPrimary.status).toBe(403);

    // Additional TPO cannot initiate transfer
    const unauthTransfer = await apiJson(
      "/api/v1/staff/ownership-transfer/initiate",
      {
        method: "POST",
        body: JSON.stringify({ target_membership_id: addlTpoAMembershipId, current_password: PASS }),
      },
      addlTpoAToken
    );
    expect(unauthTransfer.status).toBe(403);

    // Wrong password rejected
    const badPass = await apiJson(
      "/api/v1/staff/ownership-transfer/initiate",
      {
        method: "POST",
        body: JSON.stringify({ target_membership_id: addlTpoAMembershipId, current_password: "WrongPassword#1" }),
      },
      tpoAToken
    );
    expect(badPass.status).toBe(401);

    // Valid transfer initiated + accepted atomically
    const initTransfer = await apiJson<{ data: { transfer_token: string } }>(
      "/api/v1/staff/ownership-transfer/initiate",
      {
        method: "POST",
        body: JSON.stringify({ target_membership_id: addlTpoAMembershipId, current_password: PASS }),
      },
      tpoAToken
    );
    expect(initTransfer.status).toBe(201);

    const acceptTransfer = await apiJson<{ data: { transferred: boolean; is_primary_owner: boolean } }>(
      "/api/v1/staff/ownership-transfer/accept",
      {
        method: "POST",
        body: JSON.stringify({ token: initTransfer.body.data.transfer_token, password: PASS }),
      },
      addlTpoAToken
    );
    expect(acceptTransfer.status).toBe(200);
    expect(acceptTransfer.body.data.is_primary_owner).toBe(true);

    // Transfer back to original TPO A so subsequent tests treat tpoAToken as Primary TPO
    const revertInit = await apiJson<{ data: { transfer_token: string } }>(
      "/api/v1/staff/ownership-transfer/initiate",
      {
        method: "POST",
        body: JSON.stringify({ target_membership_id: primaryMember.membershipId, current_password: PASS }),
      },
      addlTpoAToken
    );
    expect(revertInit.status).toBe(201);
    const revertAccept = await apiJson(
      "/api/v1/staff/ownership-transfer/accept",
      {
        method: "POST",
        body: JSON.stringify({ token: revertInit.body.data.transfer_token, password: PASS }),
      },
      tpoAToken
    );
    expect(revertAccept.status).toBe(200);
  });

  it("TS-05 & TS-06: enforces Coordinator scope isolation and Student private isolation", async () => {
    const coordStudents = await apiJson<{ data: Array<{ id: string }> }>("/api/v1/students", {}, coordAToken);
    expect(coordStudents.status).toBe(200);
    expect(coordStudents.body.data.some((s) => s.id === studentA1Id)).toBe(true);
    expect(coordStudents.body.data.some((s) => s.id === studentA2Id)).toBe(false);

    // Coordinator A (CSE) cannot inspect ECE Student A2 or add ECE student
    const outOfScopeRead = await apiJson(`/api/v1/students/${studentA2Id}`, {}, coordAToken);
    expect(outOfScopeRead.status).toBe(403);

    const outOfScopeCreate = await apiJson(
      "/api/v1/students",
      {
        method: "POST",
        body: JSON.stringify({
          roll_number: "23EC99",
          full_name: "Out Of Scope",
          email: `${TEST_RUN_ID}_oos@alpha.edu.in`,
          department_id: deptEceId,
          batch_id: batchAId,
          current_cgpa: 8.0,
        }),
      },
      coordAToken
    );
    expect(outOfScopeCreate.status).toBe(403);

    // Student A2 cannot inspect Student A1 profile
    const peerProfile = await apiJson(`/api/v1/students/${studentA1Id}`, {}, studentA2Token);
    expect(peerProfile.status).toBe(403);
  });

  it("TS-07..TS-11 & TS-15: drive lifecycle, eligibility override, apply/duplicate/stage/schedule/offer boundaries", async () => {
    const driveRes = await apiJson<{ data: { drive: { id: string }; stages: Array<{ id: string; stageName: string }> } }>(
      "/api/v1/drives",
      {
        method: "POST",
        body: JSON.stringify({
          company_id: companyAId,
          academic_year_id: acadYearAId,
          title: "SDE 2027",
          min_cgpa: 7.5,
          max_active_backlogs: 0,
          require_resume: true,
        }),
      },
      tpoAToken
    );
    expect(driveRes.status).toBe(201);
    driveAId = driveRes.body.data.drive.id;
    driveAStages = driveRes.body.data.stages;

    const draftRes = await apiJson<{ data: { drive: { id: string } } }>(
      "/api/v1/drives",
      {
        method: "POST",
        body: JSON.stringify({
          company_id: companyAId,
          academic_year_id: acadYearAId,
          title: "Unpublished Draft Drive",
          min_cgpa: 0,
          require_resume: false,
        }),
      },
      tpoAToken
    );
    draftDriveAId = draftRes.body.data.drive.id;

    // TS-08: Applying to draft drive rejected with 409
    const applyDraft = await apiJson(`/api/v1/applications/drives/${draftDriveAId}/apply`, { method: "POST" }, studentA1Token);
    expect(applyDraft.status).toBe(409);

    // TS-15: Publish commits cleanly even with offline SMTP (emails skipped)
    const pub = await apiJson<{ data: { drive: { status: string }; eligible_count: number; emails_sent: number } }>(
      `/api/v1/drives/${driveAId}/publish`,
      { method: "POST" },
      tpoAToken
    );
    expect(pub.status).toBe(200);
    expect(pub.body.data.drive.status).toBe("registration_open");
    expect(pub.body.data.eligible_count).toBe(1);
    expect(pub.body.data.emails_sent).toBe(0);

    // TS-09: Ineligible student A2 gets 422 ELIGIBILITY_FAILED with exact unmet reasons
    const ineligApply = await apiJson<{ error: { code: string; details: { unmet_reasons: string[] } } }>(
      `/api/v1/applications/drives/${driveAId}/apply`,
      { method: "POST" },
      studentA2Token
    );
    expect(ineligApply.status).toBe(422);
    expect(ineligApply.body.error.details.unmet_reasons.some((r) => r.includes("CGPA"))).toBe(true);

    // Blank override reason rejected (422)
    const blankOverride = await apiJson(
      `/api/v1/drives/${driveAId}/eligibility/overrides`,
      { method: "POST", body: JSON.stringify({ student_id: studentA2Id, override_type: "force_eligible", reason: "ok" }) },
      tpoAToken
    );
    expect(blankOverride.status).toBe(422);

    // TPO force_eligible override allows Student A2
    const validOverride = await apiJson(
      `/api/v1/drives/${driveAId}/eligibility/overrides`,
      {
        method: "POST",
        body: JSON.stringify({
          student_id: studentA2Id,
          override_type: "force_eligible",
          reason: "Dean approved backlog revaluation",
        }),
      },
      tpoAToken
    );
    expect(validOverride.status).toBe(201);

    // TS-10: Eligible Student A1 applies once (201); duplicate rejected (409)
    const apply1 = await apiJson<{ data: { id: string } }>(
      `/api/v1/applications/drives/${driveAId}/apply`,
      { method: "POST" },
      studentA1Token
    );
    expect(apply1.status).toBe(201);
    appA1Id = apply1.body.data.id;

    const dupApply = await apiJson(`/api/v1/applications/drives/${driveAId}/apply`, { method: "POST" }, studentA1Token);
    expect(dupApply.status).toBe(409);

    // TS-07 & interview scheduling permission enforcement
    // Unassigned recruiter cannot inspect drive
    const unassignGet = await apiJson(`/api/v1/applications/drives/${driveAId}`, {}, recruiterAToken);
    expect(unassignGet.status).toBe(403);

    // Assign recruiter WITHOUT can_schedule_interviews
    const assign1 = await apiJson(
      `/api/v1/drives/${driveAId}/recruiters`,
      {
        method: "POST",
        body: JSON.stringify({ recruiter_id: recruiterAId, can_update_stages: true, can_schedule_interviews: false }),
      },
      tpoAToken
    );
    expect(assign1.status).toBe(201);

    const forbiddenSched = await apiJson(
      `/api/v1/schedules/drives/${driveAId}`,
      {
        method: "POST",
        body: JSON.stringify({
          application_id: appA1Id,
          slot_type: "interview",
          title: "Unauthorized Round",
          scheduled_start: "2026-12-10T09:00:00Z",
          scheduled_end: "2026-12-10T10:00:00Z",
        }),
      },
      recruiterAToken
    );
    expect(forbiddenSched.status).toBe(403);

    // Grant can_schedule_interviews -> Recruiter schedules Technical Interview
    await apiJson(
      `/api/v1/drives/${driveAId}/recruiters`,
      {
        method: "POST",
        body: JSON.stringify({ recruiter_id: recruiterAId, can_update_stages: true, can_schedule_interviews: true }),
      },
      tpoAToken
    );
    const createdSched = await apiJson<{ data: { id: string } }>(
      `/api/v1/schedules/drives/${driveAId}`,
      {
        method: "POST",
        body: JSON.stringify({
          application_id: appA1Id,
          drive_stage_id: driveAStages[2]?.id,
          slot_type: "interview",
          title: "Technical Round 1",
          scheduled_start: "2026-12-10T09:00:00Z",
          scheduled_end: "2026-12-10T10:00:00Z",
          mode: "online",
          location_or_link: "https://meet.example.com/r1",
        }),
      },
      recruiterAToken
    );
    expect(createdSched.status).toBe(201);
    scheduleA1Id = createdSched.body.data.id;

    // Student A1 sees scheduled slot; Student A2 sees none
    const mySched1 = await apiJson<{ data: Array<{ schedule: { id: string } }> }>("/api/v1/schedules/me", {}, studentA1Token);
    expect(mySched1.status).toBe(200);
    expect(mySched1.body.data.some((s) => s.schedule.id === scheduleA1Id)).toBe(true);

    const mySched2 = await apiJson<{ data: unknown[] }>("/api/v1/schedules/me", {}, studentA2Token);
    expect(mySched2.body.data.length).toBe(0);

    // TS-11: Stage progression preserves append-only stage history
    const stageAdv = await apiJson(
      `/api/v1/applications/drives/${driveAId}/stages/advance`,
      {
        method: "POST",
        body: JSON.stringify({
          application_ids: [appA1Id],
          target_stage_id: driveAStages[2]!.id,
          outcome: "passed",
          remarks: "Strong algorithms",
        }),
      },
      recruiterAToken
    );
    expect(stageAdv.status).toBe(200);

    // Recruiter submits provisional shortlist, CANNOT confirm official offers
    const provSubmit = await apiJson(
      `/api/v1/offers/drives/${driveAId}/submit-results`,
      { method: "POST", body: JSON.stringify({ selected_application_ids: [appA1Id], notes: "Selected" }) },
      recruiterAToken
    );
    expect(provSubmit.status).toBe(200);

    const recConfirmDenied = await apiJson(
      `/api/v1/offers/drives/${driveAId}/confirm`,
      { method: "POST", body: JSON.stringify({ application_ids: [appA1Id], offer_type: "fte" }) },
      recruiterAToken
    );
    expect(recConfirmDenied.status).toBe(403);

    // TPO confirms official offer -> Student A1 sees & accepts offer -> placementStatus & offer_status_history updated
    const tpoConfirm = await apiJson<{ data: { confirmed_count: number } }>(
      `/api/v1/offers/drives/${driveAId}/confirm`,
      {
        method: "POST",
        body: JSON.stringify({ application_ids: [appA1Id], offer_type: "fte", ctc_amount: 1400000 }),
      },
      tpoAToken
    );
    expect(tpoConfirm.status).toBe(201);
    expect(tpoConfirm.body.data.confirmed_count).toBe(1);

    const studentOffers = await apiJson<{ data: Array<{ offer: { id: string; status: string } }> }>(
      "/api/v1/offers/me",
      {},
      studentA1Token
    );
    expect(studentOffers.status).toBe(200);
    offerA1Id = studentOffers.body.data[0]!.offer.id;

    const acceptOffer = await apiJson<{ data: { status: string } }>(
      `/api/v1/offers/${offerA1Id}/respond`,
      { method: "POST", body: JSON.stringify({ decision: "accepted" }) },
      studentA1Token
    );
    expect(acceptOffer.status).toBe(200);
    expect(acceptOffer.body.data.status).toBe("accepted");

    const studentDash = await apiJson<{
      data: {
        profile: { placement_status: string };
        stage_history: Array<{ stageName: string; outcome: string }>;
      };
    }>("/api/v1/dashboards/student", {}, studentA1Token);
    expect(studentDash.status).toBe(200);
    expect(studentDash.body.data.profile.placement_status).toBe("placed_fte");
    expect(studentDash.body.data.stage_history.length).toBeGreaterThanOrEqual(2);
  });

  it("TS-12: enforces login portal isolation, session revocation, invite integrity, constraint 409/400 envelopes, and suspension locks", async () => {
    // 1. super_admin resolves cleanly on GET /api/v1/auth/me (including with X-Portal: platform)
    const adminMeDefault = await apiJson<{ data: { actor: { role: string } } }>("/api/v1/auth/me", {}, superAdminToken);
    expect(adminMeDefault.status).toBe(200);
    expect(adminMeDefault.body.data.actor.role).toBe("super_admin");

    const adminMePinned = await apiJson<{ data: { actor: { role: string } } }>(
      "/api/v1/auth/me",
      {},
      superAdminToken,
      { "X-Portal": "platform" }
    );
    expect(adminMePinned.status).toBe(200);
    expect(adminMePinned.body.data.actor.role).toBe("super_admin");

    // 2. X-Portal mismatch & malformed X-Tenant-ID rejected cleanly
    const wrongPortalMe = await apiJson("/api/v1/auth/me", {}, studentA1Token, { "X-Portal": "staff" });
    expect(wrongPortalMe.status).toBe(403);

    const malformedTenantHeader = await apiJson("/api/v1/auth/me", {}, studentA1Token, { "X-Tenant-ID": "bad-uuid" });
    expect(malformedTenantHeader.status).toBe(400);

    // 3. Cross-portal login rejection across /auth/login and /auth/platform/login
    const stuOnStaffPortal = await apiJson("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: `${TEST_RUN_ID}_s1@alpha.edu.in`, password: PASS, portal: "staff" }),
    });
    expect(stuOnStaffPortal.status).toBe(403);

    const tpoOnStudentPortal = await apiJson("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: `${TEST_RUN_ID}_tpo_a@alpha.edu.in`, password: PASS, portal: "student" }),
    });
    expect(tpoOnStudentPortal.status).toBe(403);

    const tpoOnPlatformPortal = await apiJson("/api/v1/auth/platform/login", {
      method: "POST",
      body: JSON.stringify({ email: `${TEST_RUN_ID}_tpo_a@alpha.edu.in`, password: PASS }),
    });
    expect(tpoOnPlatformPortal.status).toBe(401);

    const adminOnPublicPortal = await apiJson("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: `${TEST_RUN_ID}_admin@majinstudios.com`, password: PASS, portal: "staff" }),
    });
    expect(adminOnPublicPortal.status).toBe(403);

    // 4. ownership_transfer token cannot be previewed or accepted via public /invitations endpoints
    const initBackTransfer = await apiJson<{ data: { transfer_token: string } }>(
      "/api/v1/staff/ownership-transfer/initiate",
      {
        method: "POST",
        body: JSON.stringify({ target_membership_id: addlTpoAMembershipId, current_password: PASS }),
      },
      tpoAToken
    );
    expect(initBackTransfer.status).toBe(201);

    const previewTransferAsInvite = await apiJson(
      `/api/v1/auth/invitations/${encodeURIComponent(initBackTransfer.body.data.transfer_token)}`
    );
    expect(previewTransferAsInvite.status).toBe(404);

    const acceptTransferAsInvite = await apiJson("/api/v1/auth/invitations/accept", {
      method: "POST",
      body: JSON.stringify({
        token: initBackTransfer.body.data.transfer_token,
        password: PASS,
        full_name: "Hijack Attempt",
      }),
    });
    expect(acceptTransferAsInvite.status).toBe(404);

    // 5. Malformed UUID path param & DB constraint conflicts return clean 400/409 envelopes (never 500)
    const badOfferId = await apiJson(
      "/api/v1/offers/not-a-uuid/respond",
      { method: "POST", body: JSON.stringify({ decision: "accepted" }) },
      studentA1Token
    );
    expect(badOfferId.status).toBe(400);

    const dupDept = await apiJson<{ error: { code: string } }>(
      "/api/v1/org/departments",
      { method: "POST", body: JSON.stringify({ code: "CSE", name: "Duplicate CSE" }) },
      addlTpoAToken
    );
    expect(dupDept.status).toBe(409);
    expect(dupDept.body.error.code).toBe("CONFLICT");

    const dupOfferRespond = await apiJson<{ error: { code: string } }>(
      `/api/v1/offers/${offerA1Id}/respond`,
      { method: "POST", body: JSON.stringify({ decision: "declined" }) },
      studentA1Token
    );
    expect(dupOfferRespond.status).toBe(409);

    // 6. Student cannot attach unowned file as primary resume; confirmed own resume works
    const { fileA1Id_peer } = { fileA1Id_peer: "00000000-0000-4000-8000-000000000099" };
    const missingResumeAttach = await apiJson(
      "/api/v1/students/me/primary-resume",
      { method: "POST", body: JSON.stringify({ file_id: fileA1Id_peer }) },
      studentA1Token
    );
    expect(missingResumeAttach.status).toBe(404);

    const peerResumeAttach = await apiJson(
      "/api/v1/students/me/primary-resume",
      { method: "POST", body: JSON.stringify({ file_id: fileA1Id }) },
      studentA2Token
    );
    expect(peerResumeAttach.status).toBe(403);

    const ownResumeAttach = await apiJson(
      "/api/v1/students/me/primary-resume",
      { method: "POST", body: JSON.stringify({ file_id: fileA1Id }) },
      studentA1Token
    );
    expect(ownResumeAttach.status).toBe(200);

    // 7. Tenant suspension immediately blocks logins & API calls; reactivation restores access
    const suspendTenant = await apiJson(
      `/api/v1/platform/tenants/${tenantAId}/suspend`,
      { method: "POST" },
      superAdminToken
    );
    expect(suspendTenant.status).toBe(200);

    const suspendedMe = await apiJson<{ error: { code: string } }>("/api/v1/auth/me", {}, studentA1Token);
    expect(suspendedMe.status).toBe(403);
    expect(suspendedMe.body.error.code).toBe("TENANT_SUSPENDED");

    const suspendedLogin = await apiJson<{ error: { code: string } }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: `${TEST_RUN_ID}_s1@alpha.edu.in`, password: PASS, portal: "student" }),
    });
    expect(suspendedLogin.status).toBe(403);
    expect(suspendedLogin.body.error.code).toBe("TENANT_SUSPENDED");

    const reactivateTenant = await apiJson(
      `/api/v1/platform/tenants/${tenantAId}/reactivate`,
      { method: "POST" },
      superAdminToken
    );
    expect(reactivateTenant.status).toBe(200);

    // 8. Logout revokes session token immediately
    const logoutRes = await apiJson("/api/v1/auth/logout", { method: "POST" }, studentA1Token);
    expect(logoutRes.status).toBe(200);

    const afterLogoutMe = await apiJson("/api/v1/auth/me", {}, studentA1Token);
    expect(afterLogoutMe.status).toBe(401);
  });

  it("TS-13: verifies JD/skills/variations, TPO+HR round creation/reorder, Registered vs Not-Registered funnel, announcements, and mock test grading", async () => {
    // 1. TPO creates a new enriched drive with skills, stipend, CTC range, and drive_date
    const enrichedDriveRes = await apiJson<{ data: { drive: { id: string; requiredSkills: string[] }; stages: Array<{ id: string }> } }>(
      "/api/v1/drives",
      {
        method: "POST",
        body: JSON.stringify({
          company_id: companyAId,
          academic_year_id: acadYearAId,
          title: "Backend Intern + PPO",
          job_type: "internship_plus_ppo",
          ctc_min: 900000,
          ctc_max: 1200000,
          stipend_monthly: 40000,
          compensation_details: "6 months paid internship + PPO confirmation",
          required_skills: ["TypeScript", "PostgreSQL", "System Design"],
          jd_markdown: "Build high-throughput REST APIs.",
          min_cgpa: 7.5,
          max_active_backlogs: 0,
          require_resume: false,
          drive_date: "2026-12-20T10:00:00Z",
        }),
      },
      tpoAToken
    );
    expect(enrichedDriveRes.status).toBe(201);
    expect(enrichedDriveRes.body.data.drive.requiredSkills).toEqual(["TypeScript", "PostgreSQL", "System Design"]);
    const newDriveId = enrichedDriveRes.body.data.drive.id;

    // Assign HR Recruiter A with can_update_stages: true and publish
    await apiJson(
      `/api/v1/drives/${newDriveId}/recruiters`,
      { method: "POST", body: JSON.stringify({ recruiter_id: recruiterAId, can_update_stages: true }) },
      tpoAToken
    );
    const pubRes = await apiJson(`/api/v1/drives/${newDriveId}/publish`, { method: "POST" }, tpoAToken);
    expect(pubRes.status).toBe(200);

    // 2. Recruiter (HR) adds a custom Kanban round & reorders stages on their assigned drive
    const addStageHr = await apiJson<{ data: { id: string; stageName: string } }>(
      `/api/v1/drives/${newDriveId}/stages`,
      { method: "POST", body: JSON.stringify({ stage_name: "System Design Panel", stage_category: "technical_interview" }) },
      recruiterAToken
    );
    expect(addStageHr.status).toBe(201);
    const newStageId = addStageHr.body.data.id;

    const existingIds = enrichedDriveRes.body.data.stages.map((s) => s.id);
    const reorderRes = await apiJson<{ data: Array<{ id: string; sequenceOrder: number }> }>(
      `/api/v1/drives/${newDriveId}/stages/reorder`,
      { method: "PATCH", body: JSON.stringify({ stage_ids: [...existingIds.slice(0, 2), newStageId, ...existingIds.slice(2)] }) },
      tpoAToken
    );
    expect(reorderRes.status).toBe(200);
    expect(reorderRes.body.data[2]?.id).toBe(newStageId);

    // Cross-tenant TPO cannot add stage to College A drive
    const crossStage = await apiJson(
      `/api/v1/drives/${newDriveId}/stages`,
      { method: "POST", body: JSON.stringify({ stage_name: "Hack Round", stage_category: "technical_interview" }) },
      tpoBToken
    );
    expect(crossStage.status).toBe(404);

    // 3. Registered vs Eligible-Not-Registered breakdown for TPO & Scoped Coordinator vs Recruiter redaction
    const tpoView = await apiJson<{
      data: { not_registered: Array<{ studentId: string }>; ineligible_students: Array<{ studentId: string }> };
    }>(`/api/v1/applications/drives/${newDriveId}`, {}, tpoAToken);
    expect(tpoView.status).toBe(200);
    expect(tpoView.body.data.not_registered.some((s) => s.studentId === studentA1Id)).toBe(true);
    expect(tpoView.body.data.ineligible_students.some((s) => s.studentId === studentA2Id)).toBe(true);

    // Coordinator A is scoped strictly to CSE; studentA2 (ECE) must NOT appear in coordAToken funnel!
    const coordView = await apiJson<{
      data: { not_registered: Array<{ studentId: string }>; ineligible_students: Array<{ studentId: string }> };
    }>(`/api/v1/applications/drives/${newDriveId}`, {}, coordAToken);
    expect(coordView.status).toBe(200);
    expect(coordView.body.data.not_registered.some((s) => s.studentId === studentA1Id)).toBe(true);
    expect(coordView.body.data.ineligible_students.some((s) => s.studentId === studentA2Id)).toBe(false);

    // External recruiter NEVER sees unapplied students
    const hrView = await apiJson<{ data: { applicants: unknown[]; not_registered?: unknown } }>(
      `/api/v1/applications/drives/${newDriveId}`,
      {},
      recruiterAToken
    );
    expect(hrView.status).toBe(200);
    expect(hrView.body.data.not_registered).toBeUndefined();

    // 4. Announcements & Coordinator scope boundary + Recruiter 403
    const tpoAnn = await apiJson<{ data: { id: string } }>(
      "/api/v1/announcements",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Backend Intern Drive Live",
          body: "Review required TypeScript skills and apply.",
          category: "drive",
          audience: "all_students",
          is_pinned: true,
        }),
      },
      tpoAToken
    );
    expect(tpoAnn.status).toBe(201);

    const coordAllAnnDenied = await apiJson(
      "/api/v1/announcements",
      {
        method: "POST",
        body: JSON.stringify({ title: "Unauthorized Broadcast", body: "Should fail.", audience: "all_students" }),
      },
      coordAToken
    );
    expect(coordAllAnnDenied.status).toBe(403);

    const coordDeptAnn = await apiJson(
      "/api/v1/announcements",
      {
        method: "POST",
        body: JSON.stringify({
          title: "CSE Prep Session",
          body: "CSE students assemble at Lab 2.",
          audience: "department",
          target_department_id: deptCseId,
        }),
      },
      coordAToken
    );
    expect(coordDeptAnn.status).toBe(201);

    const recAnnDenied = await apiJson("/api/v1/announcements", {}, recruiterAToken);
    expect(recAnnDenied.status).toBe(403);

    // 5. TPO Mock Test creation, student answer stripping before submit, server-side grading
    const createMock = await apiJson<{ data: { id: string } }>(
      "/api/v1/mock-tests",
      {
        method: "POST",
        body: JSON.stringify({
          title: "SQL & System Design Mock",
          topic: "technical",
          duration_minutes: 20,
          passing_score_pct: 50,
          questions: [
            { prompt: "What ensures tenant isolation in PG?", options: ["RLS", "CSS"], correct_index: 0, explanation: "Row Level Security." },
            { prompt: "Default Hono router language?", options: ["Rust", "TypeScript"], correct_index: 1 },
          ],
        }),
      },
      tpoAToken
    );
    expect(createMock.status).toBe(201);
    const mockId = createMock.body.data.id;

    // Student reads tests before attempting: correct_index MUST be absent
    const stuTestsBefore = await apiJson<{
      data: Array<{ id: string; questions: Array<{ correct_index?: number }> }>;
    }>("/api/v1/mock-tests", {}, studentA2Token);
    expect(stuTestsBefore.status).toBe(200);
    const fetchedMock = stuTestsBefore.body.data.find((m) => m.id === mockId)!;
    expect(fetchedMock.questions[0]?.correct_index).toBeUndefined();

    // Student submits answers and receives 100% graded feedback
    const submitMock = await apiJson<{ data: { attempt: { score: number; maxScore: number; passed: boolean } } }>(
      `/api/v1/mock-tests/${mockId}/submit`,
      { method: "POST", body: JSON.stringify({ answers: [0, 1] }) },
      studentA2Token
    );
    expect(submitMock.status).toBe(201);
    expect(submitMock.body.data.attempt.score).toBe(2);
    expect(submitMock.body.data.attempt.maxScore).toBe(2);
    expect(submitMock.body.data.attempt.passed).toBe(true);

    const recMockDenied = await apiJson("/api/v1/mock-tests", {}, recruiterAToken);
    expect(recMockDenied.status).toBe(403);
  });

  it("TS-14: rejects duplicate emails globally across roles, pending invites, CSV import, and tenants", async () => {
    const tpoAEmail = `${TEST_RUN_ID}_tpo_a@alpha.edu.in`;
    const studentA1Email = `${TEST_RUN_ID}_s1@alpha.edu.in`;
    const pendingEmail = `${TEST_RUN_ID}_pending_dup@alpha.edu.in`;
    const freshCheckEmail = `${TEST_RUN_ID}_unused@alpha.edu.in`;

    // 1. Live email-availability endpoint authorization and conflict payloads
    const unauthCheck = await apiJson(`/api/v1/auth/check-email?email=${encodeURIComponent(tpoAEmail)}`);
    expect(unauthCheck.status).toBe(401);

    const stuCheck = await apiJson(`/api/v1/auth/check-email?email=${encodeURIComponent(tpoAEmail)}`, {}, studentA2Token);
    expect(stuCheck.status).toBe(403);

    const recCheck = await apiJson(`/api/v1/auth/check-email?email=${encodeURIComponent(tpoAEmail)}`, {}, recruiterAToken);
    expect(recCheck.status).toBe(403);

    const conflictCheck = await apiJson<{
      data: { available: boolean; conflict: { reason: string; message: string } | null };
    }>(`/api/v1/auth/check-email?email=${encodeURIComponent(tpoAEmail)}`, {}, tpoAToken);
    expect(conflictCheck.status).toBe(200);
    expect(conflictCheck.body.data.available).toBe(false);
    expect(conflictCheck.body.data.conflict?.message).toContain("Email already exists");

    const okCheck = await apiJson<{ data: { available: boolean; conflict: unknown } }>(
      `/api/v1/auth/check-email?email=${encodeURIComponent(freshCheckEmail)}`,
      {},
      tpoAToken
    );
    expect(okCheck.status).toBe(200);
    expect(okCheck.body.data.available).toBe(true);
    expect(okCheck.body.data.conflict).toBeNull();

    // 2. Existing TPO email rejected across Student, Staff, Recruiter, cross-tenant College B, and College Request
    const tpoAsStudent = await apiJson<{ error: { message: string } }>(
      "/api/v1/students",
      {
        method: "POST",
        body: JSON.stringify({
          roll_number: "23DUP01",
          full_name: "Dup TPO Student",
          email: tpoAEmail,
          department_id: deptCseId,
          batch_id: batchAId,
          current_cgpa: 8.1,
          active_backlogs: 0,
        }),
      },
      tpoAToken
    );
    expect(tpoAsStudent.status).toBe(409);
    expect(tpoAsStudent.body.error.message).toContain("Email already exists");

    const tpoAsCoord = await apiJson<{ error: { message: string } }>(
      "/api/v1/staff/invite",
      {
        method: "POST",
        body: JSON.stringify({
          email: tpoAEmail,
          full_name: "Dup Coord",
          role: "coordinator",
          scopes: [{ scope_type: "department", department_id: deptCseId, batch_id: null }],
        }),
      },
      tpoAToken
    );
    expect(tpoAsCoord.status).toBe(409);
    expect(tpoAsCoord.body.error.message).toContain("Email already exists");

    const tpoAsRecruiter = await apiJson<{ error: { message: string } }>(
      "/api/v1/companies/recruiters/invite",
      {
        method: "POST",
        body: JSON.stringify({
          company_id: companyAId,
          full_name: "Dup Recruiter",
          email: tpoAEmail,
        }),
      },
      tpoAToken
    );
    expect(tpoAsRecruiter.status).toBe(409);
    expect(tpoAsRecruiter.body.error.message).toContain("Email already exists");

    // Cross-tenant rejection in College B for College A's TPO email (and College A student email)
    const crossTenantStaff = await apiJson<{ error: { message: string } }>(
      "/api/v1/staff/invite",
      {
        method: "POST",
        body: JSON.stringify({
          email: tpoAEmail,
          full_name: "Cross Tenant Dup",
          role: "tpo",
          scopes: [],
        }),
      },
      tpoBToken
    );
    expect(crossTenantStaff.status).toBe(409);
    expect(crossTenantStaff.body.error.message).toContain("Email already exists");

    // 3. Existing student email rejected as Recruiter and College Request
    const studentAsRecruiter = await apiJson<{ error: { message: string } }>(
      "/api/v1/companies/recruiters/invite",
      {
        method: "POST",
        body: JSON.stringify({
          company_id: companyAId,
          full_name: "Student As HR",
          email: studentA1Email,
        }),
      },
      tpoAToken
    );
    expect(studentAsRecruiter.status).toBe(409);
    expect(studentAsRecruiter.body.error.message).toContain("Email already exists");

    const studentAsCollegeReq = await apiJson<{ error: { message: string } }>(
      "/api/v1/platform/college-requests",
      {
        method: "POST",
        body: JSON.stringify({
          college_name: `Dup Email College ${TEST_RUN_ID}`,
          aishe_code: `AISHE-${TEST_RUN_ID}-DUP1`,
          official_domain: `${TEST_RUN_ID}-dup.edu.in`,
          city: "Pune",
          state: "Maharashtra",
          tpo_name: "Existing Student",
          tpo_email: studentA1Email,
          tpo_phone: "9876543219",
        }),
      }
    );
    expect(studentAsCollegeReq.status).toBe(409);
    expect(studentAsCollegeReq.body.error.message).toContain("Email already exists");

    // 4. Pending invitation email blocks inviting again across any role
    const invitePending = await apiJson(
      "/api/v1/staff/invite",
      {
        method: "POST",
        body: JSON.stringify({
          email: pendingEmail,
          full_name: "Pending Coord",
          role: "coordinator",
          scopes: [{ scope_type: "department", department_id: deptCseId, batch_id: null }],
        }),
      },
      tpoAToken
    );
    expect(invitePending.status).toBe(201);

    const pendingDupStaff = await apiJson<{ error: { message: string } }>(
      "/api/v1/staff/invite",
      {
        method: "POST",
        body: JSON.stringify({
          email: pendingEmail,
          full_name: "Pending Coord Again",
          role: "tpo",
          scopes: [],
        }),
      },
      tpoAToken
    );
    expect(pendingDupStaff.status).toBe(409);
    expect(pendingDupStaff.body.error.message).toContain("Email already exists");

    const pendingDupStudent = await apiJson<{ error: { message: string } }>(
      "/api/v1/students",
      {
        method: "POST",
        body: JSON.stringify({
          roll_number: "23PEND1",
          full_name: "Pending As Student",
          email: pendingEmail,
          department_id: deptCseId,
          batch_id: batchAId,
          current_cgpa: 8.0,
          active_backlogs: 0,
        }),
      },
      tpoAToken
    );
    expect(pendingDupStudent.status).toBe(409);

    // 5. CSV bulk import skips global duplicates & in-batch duplicates while inserting valid unique rows
    const csvRes = await apiJson<{
      data: {
        created_count: number;
        skipped_count: number;
        results: Array<{ roll_number: string; status: string; reason?: string }>;
      };
    }>(
      "/api/v1/students/import-csv",
      {
        method: "POST",
        body: JSON.stringify({
          rows: [
            {
              roll_number: "23CSV01",
              full_name: "Fresh CSV Student",
              email: `${TEST_RUN_ID}_csv_fresh@alpha.edu.in`,
              department_code: "CSE",
              graduation_year: 2027,
              current_cgpa: 8.4,
              active_backlogs: 0,
            },
            {
              roll_number: "23CSV02",
              full_name: "In-Batch Dup",
              email: `${TEST_RUN_ID}_csv_fresh@alpha.edu.in`,
              department_code: "CSE",
              graduation_year: 2027,
              current_cgpa: 8.2,
              active_backlogs: 0,
            },
            {
              roll_number: "23CSV03",
              full_name: "Global Dup TPO",
              email: tpoAEmail,
              department_code: "CSE",
              graduation_year: 2027,
              current_cgpa: 8.5,
              active_backlogs: 0,
            },
          ],
        }),
      },
      tpoAToken
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.body.data.created_count).toBe(1);
    expect(csvRes.body.data.skipped_count).toBe(2);
    expect(csvRes.body.data.results[1]?.status).toBe("skipped");
    expect(csvRes.body.data.results[2]?.reason).toContain("Email already exists");

    // 6. Creating a Grad Batch (e.g. 24-2028) and Drive without academic_year_id auto-provisions/resolves season
    const autoBatchB = await apiJson<{ data: { id: string; graduationYear: number; label: string } }>(
      "/api/v1/org/batches",
      { method: "POST", body: JSON.stringify({ graduation_year: 2028, label: "24-2028" }) },
      tpoBToken
    );
    expect(autoBatchB.status).toBe(201);
    expect(autoBatchB.body.data.label).toBe("24-2028");
    expect(autoBatchB.body.data.graduationYear).toBe(2028);

    const driveWithoutYear = await apiJson<{ data: { drive: { id: string } } }>(
      "/api/v1/drives",
      {
        method: "POST",
        body: JSON.stringify({
          company_id: companyAId,
          allowed_batch_ids: [batchAId],
          title: "Batch Targeted Role",
        }),
      },
      tpoAToken
    );
    expect(driveWithoutYear.status).toBe(201);
  });

  it("TS-16: verifies shareable drive forms, external confirmation, sheet combiner, and multi-college isolation", async () => {
    // 1. TPO creates & publishes a drive with custom registration form + external company link
    const formDriveRes = await apiJson<{ data: { drive: { id: string } } }>(
      "/api/v1/drives",
      {
        method: "POST",
        body: JSON.stringify({
          company_id: companyAId,
          title: "Cloud Intern With Form",
          min_cgpa: 0,
          max_active_backlogs: 5,
          require_resume: false,
        }),
      },
      tpoAToken
    );
    expect(formDriveRes.status).toBe(201);
    const formDriveId = formDriveRes.body.data.drive.id;

    const cfgRes = await apiJson(
      `/api/v1/drives/${formDriveId}/form-config`,
      {
        method: "PATCH",
        body: JSON.stringify({
          form_schema: [
            { id: "q1", key: "preferred_city", label: "Preferred City", type: "text", required: true },
          ],
          external_form_url: "https://jobs.example.com/company-form",
          requires_external_confirmation: true,
        }),
      },
      tpoAToken
    );
    expect(cfgRes.status).toBe(200);

    // Unauthenticated visitor cannot read form config
    const unauthForm = await apiJson(`/api/v1/drives/${formDriveId}/registration-form`);
    expect(unauthForm.status).toBe(401);

    // College B student opening College A share link gets 404 (zero cross-college leak)
    const crossTenantForm = await apiJson(`/api/v1/drives/${formDriveId}/registration-form`, {}, studentB1Token);
    expect(crossTenantForm.status).toBe(404);

    // Publish drive so College A student can register via /apply/:driveId
    const pubFormDrive = await apiJson(`/api/v1/drives/${formDriveId}/publish`, { method: "POST" }, tpoAToken);
    expect(pubFormDrive.status).toBe(200);

    // Student A2 loads registration form and gets prefilled verified details
    const formView = await apiJson<{
      data: {
        prefill: { roll_number: string; email: string } | null;
        drive: { form_schema: Array<{ key: string }>; requires_external_confirmation: boolean };
      };
    }>(`/api/v1/drives/${formDriveId}/registration-form`, {}, studentA2Token);
    expect(formView.status).toBe(200);
    expect(formView.body.data.prefill?.roll_number).toBe("23EC01");
    expect(formView.body.data.drive.form_schema.length).toBe(1);

    // Missing required custom question fails with 422
    const missingAns = await apiJson(
      `/api/v1/applications/drives/${formDriveId}/apply`,
      { method: "POST", body: JSON.stringify({ custom_answers: {} }) },
      studentA2Token
    );
    expect(missingAns.status).toBe(422);

    // Apply with custom answers succeeds (201)
    const applied = await apiJson<{ data: { id: string } }>(
      `/api/v1/applications/drives/${formDriveId}/apply`,
      { method: "POST", body: JSON.stringify({ custom_answers: { preferred_city: "Hyderabad" } }) },
      studentA2Token
    );
    expect(applied.status).toBe(201);
    const appId = applied.body.data.id;

    // Student confirms external company portal submission on same application
    const confirmed = await apiJson<{ data: { externalConfirmedAt: string | null } }>(
      `/api/v1/applications/${appId}/confirm-external`,
      { method: "POST", body: JSON.stringify({ confirmation_ref: "HR-88412" }) },
      studentA2Token
    );
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.externalConfirmedAt).toBeTruthy();

    // Dept-scoped privacy: Coordinator A (CSE) sees 0 applications for ECE Student A2, whereas TPO sees 1
    const coordFormApps = await apiJson<{ data: { applicants: unknown[] } }>(
      `/api/v1/applications/drives/${formDriveId}`,
      {},
      coordAToken
    );
    expect(coordFormApps.status).toBe(200);
    expect(coordFormApps.body.data.applicants.length).toBe(0);

    const tpoFormApps = await apiJson<{
      data: { applicants: Array<{ customAnswers: { preferred_city: string }; externalConfirmedAt: string | null }> };
    }>(`/api/v1/applications/drives/${formDriveId}`, {}, tpoAToken);
    expect(tpoFormApps.status).toBe(200);
    expect(tpoFormApps.body.data.applicants.length).toBe(1);
    expect(tpoFormApps.body.data.applicants[0]?.customAnswers.preferred_city).toBe("Hyderabad");
    expect(tpoFormApps.body.data.applicants[0]?.externalConfirmedAt).toBeTruthy();

    // Integrations RBAC: Coordinator, Student, and Recruiter cannot access Google / Sheet Combiner endpoints
    const coordCombineDenied = await apiJson("/api/v1/integrations/google/status", {}, coordAToken);
    expect(coordCombineDenied.status).toBe(403);
    const stuCombineDenied = await apiJson("/api/v1/integrations/google/status", {}, studentA2Token);
    expect(stuCombineDenied.status).toBe(403);

    // TPO A combines two sheets + enriches with College A roster; College B email is NOT leaked
    const combineRes = await apiJson<{
      data: {
        stats: { matched_count: number; combined_count: number; roster_matched_count: number };
        rows: Array<Record<string, string>>;
      };
    }>(
      "/api/v1/integrations/sheets/combine",
      {
        method: "POST",
        body: JSON.stringify({
          left_label: "Form 1",
          right_label: "HR Confirm",
          left_rows: [
            { Email: `${TEST_RUN_ID}_s2@alpha.edu.in`, Choice: "Backend" },
            { Email: `${TEST_RUN_ID}_b1@beta.edu.in`, Choice: "College B User" },
          ],
          right_rows: [{ Email: `${TEST_RUN_ID}_s2@alpha.edu.in`, Confirmed: "Yes" }],
          match_on: "email",
          left_key_column: "Email",
          right_key_column: "Email",
          join_type: "outer",
          enrich_from_roster: true,
        }),
      },
      tpoAToken
    );
    expect(combineRes.status).toBe(200);
    expect(combineRes.body.data.stats.matched_count).toBe(1);
    expect(combineRes.body.data.stats.roster_matched_count).toBe(1);
    const betaRow = combineRes.body.data.rows.find((r) => r.match_key === `${TEST_RUN_ID}_b1@beta.edu.in`)!;
    expect(betaRow._campus_match).toBe("Not in Roster");
    expect(betaRow.department).toBe("");
  });

  it("Pilot Hardening: TOTP MFA login challenge, PDF reports with coordinator scope, and PD-05 retention dry-run", async () => {
    // 1. TPO A enables TOTP MFA -> subsequent login issues mfa_required challenge until verified
    const setupRes = await apiJson<{
      data: { secret: string; otpauth_uri: string; backup_codes: string[] };
    }>("/api/v1/auth/mfa/setup", { method: "POST" }, tpoAToken);
    expect(setupRes.status).toBe(200);
    const code = await generateTotpCode(setupRes.body.data.secret);

    const confirmRes = await apiJson<{ data: { mfa_enabled: boolean } }>(
      "/api/v1/auth/mfa/confirm",
      { method: "POST", body: JSON.stringify({ code }) },
      tpoAToken
    );
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.mfa_enabled).toBe(true);

    const mfaChallengeLogin = await apiJson<{
      data: { mfa_required?: boolean; mfa_token?: string; token?: string };
    }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: `${TEST_RUN_ID}_tpo_a@alpha.edu.in`,
        password: PASS,
        portal: "staff",
      }),
    });
    expect(mfaChallengeLogin.status).toBe(200);
    expect(mfaChallengeLogin.body.data.mfa_required).toBe(true);
    expect(mfaChallengeLogin.body.data.token).toBeUndefined();

    const wrongMfa = await apiJson(
      "/api/v1/auth/mfa/verify-login",
      {
        method: "POST",
        body: JSON.stringify({ mfa_token: mfaChallengeLogin.body.data.mfa_token, code: "000000" }),
      }
    );
    expect(wrongMfa.status).toBe(401);

    const verifiedMfa = await apiJson<{ data: { token: string } }>("/api/v1/auth/mfa/verify-login", {
      method: "POST",
      body: JSON.stringify({ mfa_token: mfaChallengeLogin.body.data.mfa_token, code }),
    });
    expect(verifiedMfa.status).toBe(200);
    expect(verifiedMfa.body.data.token).toBeTruthy();

    const disableRes = await apiJson<{ data: { mfa_enabled: boolean } }>(
      "/api/v1/auth/mfa/disable",
      {
        method: "POST",
        body: JSON.stringify({
          current_password: PASS,
          code: setupRes.body.data.backup_codes[0],
        }),
      },
      verifiedMfa.body.data.token
    );
    expect(disableRes.status).toBe(200);
    expect(disableRes.body.data.mfa_enabled).toBe(false);

    // 2. Formatted PDF Reports (PD-03) + role guards
    const headersTpo = new Headers({ Authorization: `Bearer ${tpoAToken}` });
    const summaryPdfRes = await app.request("/api/v1/dashboards/tpo/report.pdf", { method: "GET", headers: headersTpo }, testEnv);
    expect(summaryPdfRes.status).toBe(200);
    expect(summaryPdfRes.headers.get("content-type")).toBe("application/pdf");
    const summaryBytes = new Uint8Array(await summaryPdfRes.arrayBuffer());
    expect(new TextDecoder("latin1").decode(summaryBytes.subarray(0, 5))).toBe("%PDF-");

    const studentPdfDenied = await app.request(
      "/api/v1/dashboards/tpo/report.pdf",
      { method: "GET", headers: { Authorization: `Bearer ${studentA2Token}` } },
      testEnv
    );
    expect(studentPdfDenied.status).toBe(403);

    const crossTenantDrivePdfDenied = await app.request(
      `/api/v1/drives/${driveAId}/report.pdf`,
      { method: "GET", headers: { Authorization: `Bearer ${tpoBToken}` } },
      testEnv
    );
    expect(crossTenantDrivePdfDenied.status).toBe(404);

    const coordDrivePdf = await app.request(
      `/api/v1/drives/${driveAId}/report.pdf`,
      { method: "GET", headers: { Authorization: `Bearer ${coordAToken}` } },
      testEnv
    );
    expect(coordDrivePdf.status).toBe(200);
    expect(coordDrivePdf.headers.get("content-type")).toBe("application/pdf");

    // 3. Retention policy (PD-05) & job queue endpoints
    const retUpdate = await apiJson<{ data: { policy: { graduate_retention_years: number } } }>(
      "/api/v1/org/retention",
      {
        method: "PUT",
        body: JSON.stringify({ graduate_retention_years: 3, auto_anonymize: false }),
      },
      tpoAToken
    );
    expect(retUpdate.status).toBe(200);
    expect(retUpdate.body.data.policy.graduate_retention_years).toBe(3);

    const retDryRun = await apiJson<{ data: { dry_run: boolean; preview: { cutoff_graduation_year: number } } }>(
      "/api/v1/org/retention/execute",
      {
        method: "POST",
        body: JSON.stringify({ reason: "Annual retention audit dry run", dry_run: true }),
      },
      tpoAToken
    );
    expect(retDryRun.status).toBe(200);
    expect(retDryRun.body.data.dry_run).toBe(true);

    const jobsList = await apiJson<{ data: unknown[] }>("/api/v1/org/jobs", {}, tpoAToken);
    expect(jobsList.status).toBe(200);

    const stuRetDenied = await apiJson("/api/v1/org/retention", {}, studentA2Token);
    expect(stuRetDenied.status).toBe(403);
  });

  it("M2 Missed Drive Prevention: announcement read/ack telemetry, targeted nudges, and daily rate caps", async () => {
    // 1. Create announcement in College A -> Student A2 reads & acknowledges -> TPO verifies telemetry; College B denied
    const annCreate = await apiJson<{ data: { id: string } }>(
      "/api/v1/announcements",
      {
        method: "POST",
        body: JSON.stringify({
          title: `M2 Mandatory Circular ${TEST_RUN_ID}`,
          body: "Confirm you reviewed placement guidelines before Friday.",
          category: "deadline",
          audience: "all_students",
          is_pinned: true,
        }),
      },
      tpoAToken
    );
    expect(annCreate.status).toBe(201);
    const annId = annCreate.body.data.id;

    const readRes = await apiJson<{ data: { readAt: string; acknowledgedAt: string | null } }>(
      `/api/v1/announcements/${annId}/read`,
      { method: "POST" },
      studentA2Token
    );
    expect(readRes.status).toBe(200);
    expect(readRes.body.data.readAt).toBeTruthy();

    const ackRes = await apiJson<{ data: { acknowledgedAt: string | null } }>(
      `/api/v1/announcements/${annId}/acknowledge`,
      { method: "POST" },
      studentA2Token
    );
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.data.acknowledgedAt).toBeTruthy();

    const telRes = await apiJson<{
      data: { read_count: number; acknowledged_count: number; readers: Array<{ email: string }> };
    }>(`/api/v1/announcements/${annId}/telemetry`, {}, tpoAToken);
    expect(telRes.status).toBe(200);
    expect(telRes.body.data.read_count).toBeGreaterThanOrEqual(1);
    expect(telRes.body.data.acknowledged_count).toBeGreaterThanOrEqual(1);

    const crossTenantTel = await apiJson(`/api/v1/announcements/${annId}/telemetry`, {}, tpoBToken);
    expect(crossTenantTel.status).toBe(404);

    // 2. Configure reminder daily cap = 1, publish an open drive, nudge unregistered Student A2 once -> 2nd nudge rate-limited
    const remPut = await apiJson<{ data: { max_daily_nudges_per_user: number } }>(
      "/api/v1/org/reminder-policy",
      {
        method: "PUT",
        body: JSON.stringify({ hours_before_deadline: [48, 12, 2], max_daily_nudges_per_user: 1 }),
      },
      tpoAToken
    );
    expect(remPut.status).toBe(200);
    expect(remPut.body.data.max_daily_nudges_per_user).toBe(1);

    const nudgeDrive = await apiJson<{ data: { drive: { id: string } } }>(
      "/api/v1/drives",
      {
        method: "POST",
        body: JSON.stringify({
          company_id: companyAId,
          academic_year_id: acadYearAId,
          title: `M2 Nudge Drive ${TEST_RUN_ID}`,
          job_type: "full_time",
          min_cgpa: 5.0,
          max_active_backlogs: 5,
          require_resume: false,
        }),
      },
      tpoAToken
    );
    expect(nudgeDrive.status).toBe(201);
    const nudgeDriveId = nudgeDrive.body.data.drive.id;

    const pubNudgeDrive = await apiJson(`/api/v1/drives/${nudgeDriveId}/publish`, { method: "POST" }, tpoAToken);
    expect(pubNudgeDrive.status).toBe(200);

    // Coordinator A (CSE scope) must NOT reach ECE studentA2Id, while TPO A nudges studentA2Id cleanly
    const coordNudgeEmpty = await apiJson<{ data: { nudged_count: number } }>(
      `/api/v1/drives/${nudgeDriveId}/nudge-unregistered`,
      { method: "POST", body: JSON.stringify({ student_ids: [studentA2Id] }) },
      coordAToken
    );
    expect(coordNudgeEmpty.status).toBe(200);
    expect(coordNudgeEmpty.body.data.nudged_count).toBe(0);

    const tpoNudge1 = await apiJson<{
      data: { nudged_count: number; skipped_rate_limited: number; daily_cap: number };
    }>(
      `/api/v1/drives/${nudgeDriveId}/nudge-unregistered`,
      { method: "POST", body: JSON.stringify({ student_ids: [studentA2Id], custom_message: "Apply tonight!" }) },
      tpoAToken
    );
    expect(tpoNudge1.status).toBe(200);
    expect(tpoNudge1.body.data.nudged_count).toBe(1);
    expect(tpoNudge1.body.data.skipped_rate_limited).toBe(0);
    expect(tpoNudge1.body.data.daily_cap).toBe(1);

    // Second nudge inside 24h hits daily_cap=1 -> skipped_rate_limited === 1
    const tpoNudge2 = await apiJson<{
      data: { nudged_count: number; skipped_rate_limited: number };
    }>(
      `/api/v1/drives/${nudgeDriveId}/nudge-unregistered`,
      { method: "POST", body: JSON.stringify({ student_ids: [studentA2Id] }) },
      tpoAToken
    );
    expect(tpoNudge2.status).toBe(200);
    expect(tpoNudge2.body.data.nudged_count).toBe(0);
    expect(tpoNudge2.body.data.skipped_rate_limited).toBe(1);

    // Student dashboard shows in-app pending_nudges banner; cross-tenant & student POST are rejected
    const stuDash = await apiJson<{ data: { pending_nudges: Array<{ drive_id: string }> } }>(
      "/api/v1/dashboards/student",
      {},
      studentA2Token
    );
    expect(stuDash.status).toBe(200);
    expect(stuDash.body.data.pending_nudges.some((n) => n.drive_id === nudgeDriveId)).toBe(true);

    const stuNudgeDenied = await apiJson(
      `/api/v1/drives/${nudgeDriveId}/nudge-unregistered`,
      { method: "POST", body: JSON.stringify({}) },
      studentA2Token
    );
    expect(stuNudgeDenied.status).toBe(403);

    const crossTenantNudge = await apiJson(
      `/api/v1/drives/${nudgeDriveId}/nudge-unregistered`,
      { method: "POST", body: JSON.stringify({}) },
      tpoBToken
    );
    expect(crossTenantNudge.status).toBe(404);
  });
});
