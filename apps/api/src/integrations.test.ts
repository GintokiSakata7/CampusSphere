import { DriveReconcileRequestSchema } from "@campusbridge/shared";
import { describe, expect, it } from "vitest";
import { app } from "./app.js";
import { combineSheetRows, reconcileDriveWithCompanySheet } from "./modules/integrations/combine.js";
import { decryptTenantSecret, encryptTenantSecret, signOAuthState, verifyOAuthState } from "./modules/integrations/crypto.js";

describe("Google integration security & sheet combiner", () => {
  it("binds AES-GCM encrypted OAuth tokens strictly to tenant_id AAD", async () => {
    const masterKey = "test-master-encryption-key-32bytes";
    const tenantA = "11111111-1111-4111-8111-111111111111";
    const tenantB = "22222222-2222-4222-8222-222222222222";

    const encrypted = await encryptTenantSecret("ya29.super-secret-token", masterKey, tenantA);
    expect(encrypted.startsWith("v1.")).toBe(true);

    const decryptedA = await decryptTenantSecret(encrypted, masterKey, tenantA);
    expect(decryptedA).toBe("ya29.super-secret-token");

    await expect(decryptTenantSecret(encrypted, masterKey, tenantB)).rejects.toThrow();
  });

  it("verifies HMAC-signed OAuth state and rejects tampering or expiry", async () => {
    const secret = "hmac-signing-secret";
    const valid = await signOAuthState(
      {
        tenant_id: "11111111-1111-4111-8111-111111111111",
        user_id: "33333333-3333-4333-8333-333333333333",
        return_origin: "https://campussphere.pages.dev",
        exp: Date.now() + 60_000,
      },
      secret
    );

    const verified = await verifyOAuthState(valid, secret);
    expect(verified?.tenant_id).toBe("11111111-1111-4111-8111-111111111111");

    const tampered = `${valid.slice(0, -1)}${valid.endsWith("A") ? "B" : "A"}`;
    expect(await verifyOAuthState(tampered, secret)).toBeNull();

    const expired = await signOAuthState(
      {
        tenant_id: "11111111-1111-4111-8111-111111111111",
        user_id: "33333333-3333-4333-8333-333333333333",
        return_origin: "https://campussphere.pages.dev",
        exp: Date.now() - 1_000,
      },
      secret
    );
    expect(await verifyOAuthState(expired, secret)).toBeNull();
  });

  it("combines registration and confirmation sheets with roster enrichment", () => {
    const rosterByEmail = new Map([
      [
        "alice@college.edu",
        {
          rollNumber: "23CS01",
          fullName: "Alice",
          email: "alice@college.edu",
          departmentCode: "CSE",
          batchLabel: "23-2027",
          currentCgpa: "8.90",
          activeBacklogs: 0,
          placementStatus: "unplaced",
          hasResume: true,
        },
      ],
    ]);

    const combined = combineSheetRows({
      leftLabel: "Form 1",
      rightLabel: "Company Form",
      leftRows: [
        { Email: "ALICE@college.edu", City: "Bengaluru" },
        { Email: "bob@college.edu", City: "Pune" },
      ],
      rightRows: [
        { Email: "alice@college.edu", Confirmed: "Yes" },
        { Email: "outsider@othercollege.edu", Confirmed: "Yes" },
      ],
      matchOn: "email",
      leftKeyColumn: "Email",
      rightKeyColumn: "Email",
      joinType: "outer",
      rosterByEmail,
    });

    expect(combined.stats.matched_count).toBe(1);
    expect(combined.stats.combined_count).toBe(3);
    expect(combined.stats.roster_matched_count).toBe(1);

    const aliceRow = combined.rows.find((r) => r.match_key === "alice@college.edu")!;
    expect(aliceRow._sheet_status).toBe("Both Forms");
    expect(aliceRow._campus_match).toBe("Verified Roster");
    expect(aliceRow.department).toBe("CSE");
    expect(aliceRow["Company Form: Confirmed"]).toBe("Yes");

    const outsiderRow = combined.rows.find((r) => r.match_key === "outsider@othercollege.edu")!;
    expect(outsiderRow._campus_match).toBe("Not in Roster");
    expect(outsiderRow.department).toBe("");
  });

  it("reconciles live drive applicants against a company sheet and tracks matched application IDs", () => {
    const rosterByEmail = new Map([
      [
        "bob@college.edu",
        {
          rollNumber: "23CS02",
          fullName: "Bob",
          email: "bob@college.edu",
          departmentCode: "CSE",
          batchLabel: "23-2027",
          currentCgpa: "8.10",
          activeBacklogs: 0,
          placementStatus: "unplaced",
          hasResume: true,
        },
      ],
    ]);

    const res = reconcileDriveWithCompanySheet({
      driveLabel: "Acme - SDE Intern",
      companyLabel: "Acme HR",
      candidates: [
        {
          studentId: "s1",
          applicationId: "app-1",
          rollNumber: "23CS01",
          fullName: "Alice",
          email: "alice@college.edu",
          departmentCode: "CSE",
          batchLabel: "23-2027",
          cgpa: "9.10",
          activeBacklogs: 0,
          placementStatus: "unplaced",
          hasResume: true,
          applied: true,
          applicationStatus: "submitted",
          currentStageName: "Application Verified",
          externalConfirmed: false,
          isEligibleInDrive: true,
        },
        {
          studentId: "s3",
          applicationId: "app-3",
          rollNumber: "23CS03",
          fullName: "Charlie",
          email: "charlie@college.edu",
          departmentCode: "ECE",
          batchLabel: "23-2027",
          cgpa: "7.80",
          activeBacklogs: 0,
          placementStatus: "unplaced",
          hasResume: true,
          applied: true,
          applicationStatus: "submitted",
          currentStageName: "Application Verified",
          externalConfirmed: false,
          isEligibleInDrive: true,
        },
      ],
      companyRows: [
        { Email: "ALICE@college.edu", Round: "OA Passed" },
        { Email: "bob@college.edu", Round: "OA Passed" },
      ],
      matchOn: "email",
      companyKeyColumn: "Email",
      joinType: "outer",
      rosterByEmail,
    });

    expect(res.stats).toEqual({
      drive_count: 2,
      company_count: 2,
      matched_count: 1,
      company_only_count: 1,
      drive_only_count: 1,
      combined_count: 3,
    });
    expect(res.matched_application_ids).toEqual(["app-1"]);
    const alice = res.rows.find((r) => r.match_key === "alice@college.edu")!;
    expect(alice._reconciliation_status).toBe("Matched (Drive + Company)");
    expect(alice["Acme HR: Round"]).toBe("OA Passed");

    const bob = res.rows.find((r) => r.match_key === "bob@college.edu")!;
    expect(bob._reconciliation_status).toBe("Company Only (Verified Student - Not Applied)");
    expect(bob.roll_number).toBe("23CS02");

    const charlie = res.rows.find((r) => r.match_key === "charlie@college.edu")!;
    expect(charlie._reconciliation_status).toBe("Only in Drive");
  });

  it("validates DriveReconcileRequestSchema and blocks unauthenticated drive reconcile calls", async () => {
    const parsed = DriveReconcileRequestSchema.safeParse({
      company_key_column: "Email",
      match_on: "email",
      apply_actions: { confirm_external: true },
    });
    expect(parsed.success).toBe(true);

    const res = await app.request(
      "/api/v1/integrations/drives/00000000-0000-4000-8000-000000000001/reconcile",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company_key_column: "Email", company_rows: [{ Email: "a@b.com" }] }),
      },
      { APP_ENV: "test" }
    );
    expect(res.status).toBe(401);
  });
});
