import { describe, expect, it } from "vitest";
import { combineSheetRows } from "./modules/integrations/combine.js";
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
});
