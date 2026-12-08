import { DriveReconcileRequestSchema } from "@campusbridge/shared";
import { describe, expect, it } from "vitest";
import { app } from "./app.js";
import { combineSheetRows, reconcileDriveWithCompanySheet } from "./modules/integrations/combine.js";
import { decryptTenantSecret, encryptTenantSecret, signOAuthState, verifyOAuthState } from "./modules/integrations/crypto.js";
import {
  GOOGLE_FORM_WRITE_SCOPE,
  GOOGLE_INTEGRATION_SCOPES,
  createAndPopulateGoogleForm,
  fetchGoogleFormResponses,
} from "./modules/integrations/google-client.js";
import { safeDriveTabName, uniqueDriveTabName } from "./modules/integrations/routes.js";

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

    const destRes = await app.request(
      "/api/v1/integrations/drives/00000000-0000-4000-8000-000000000001/sheet-destination",
      { method: "GET" },
      { APP_ENV: "test" }
    );
    expect(destRes.status).toBe(401);

    const genRes = await app.request(
      "/api/v1/integrations/drives/00000000-0000-4000-8000-000000000001/generate-google-form",
      { method: "POST" },
      { APP_ENV: "test" }
    );
    expect(genRes.status).toBe(401);

    const formRespRes = await app.request(
      "/api/v1/integrations/drives/00000000-0000-4000-8000-000000000001/form-responses",
      { method: "GET" },
      { APP_ENV: "test" }
    );
    expect(formRespRes.status).toBe(401);
  });

  it("requests forms.body write scope and generates populated Google Forms with responderUri", async () => {
    expect(GOOGLE_INTEGRATION_SCOPES).toContain(GOOGLE_FORM_WRITE_SCOPE);

    const originalFetch = globalThis.fetch;
    const requestsSeen: Array<{ url: string; body: unknown }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
      requestsSeen.push({ url, body: parsedBody });
      if (url === "https://forms.googleapis.com/v1/forms") {
        return new Response(
          JSON.stringify({
            formId: "form-abc-123",
            responderUri: "https://docs.google.com/forms/d/e/resp-xyz/viewform",
            info: { title: "Acme — SDE" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://forms.googleapis.com/v1/forms/form-abc-123:batchUpdate") {
        return new Response(
          JSON.stringify({
            form: {
              formId: "form-abc-123",
              responderUri: "https://docs.google.com/forms/d/e/resp-xyz/viewform",
              info: { title: "Acme — SDE" },
              items: [
                { questionItem: { question: { questionId: "q-name" } } },
                { questionItem: { question: { questionId: "q-roll" } } },
                { questionItem: { question: { questionId: "q-email" } } },
                { questionItem: { question: { questionId: "q-phone" } } },
                { questionItem: { question: { questionId: "q-dept" } } },
                { questionItem: { question: { questionId: "q-cgpa" } } },
                { questionItem: { question: { questionId: "q-resume" } } },
              { questionItem: { question: { questionId: "q-photo" } } },
              { questionItem: { question: { questionId: "q-city" } } },
              { questionItem: { question: { questionId: "q-relocate" } } },
              { questionItem: { question: { questionId: "q-tracks" } } },
              { questionItem: { question: { questionId: "q-avail" } } },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;

  try {
    const result = await createAndPopulateGoogleForm({
      accessToken: "mock-token",
      title: "Acme — SDE",
      description: "Test form",
      allowedDepartments: ["CSE", "ECE"],
      requireResume: false,
      customFields: [
        {
          key: "preferred_city",
          label: "Preferred City",
          type: "select",
          required: true,
          options: ["Bengaluru", "Hyderabad"],
        },
        {
          key: "willing_to_relocate",
          label: "Are you willing to relocate?",
          type: "radio",
          required: true,
          options: ["Yes", "No"],
        },
        {
          key: "preferred_tracks",
          label: "Preferred Tracks",
          type: "checkbox",
          required: false,
          options: ["Backend", "Frontend", "ML"],
        },
        {
          key: "available_from",
          label: "Available From",
          type: "date",
          required: false,
        },
      ],
    });

    expect(requestsSeen).toHaveLength(2);
    const batchPayload = requestsSeen[1]!.body as {
      requests: Array<{
        createItem?: {
          item?: {
            title?: string;
            questionItem?: {
              question?: {
                required?: boolean;
                choiceQuestion?: { type?: string; options?: Array<{ value: string }> };
                dateQuestion?: { includeYear?: boolean };
              };
            };
          };
        };
      }>;
    };
    const deptRequest = batchPayload.requests.find((r) => r.createItem?.item?.title === "Department / Branch");
    expect(deptRequest?.createItem?.item?.questionItem?.question?.choiceQuestion?.options).toEqual([
      { value: "CSE" },
      { value: "ECE" },
    ]);
    const resumeRequest = batchPayload.requests.find((r) => r.createItem?.item?.title?.includes("Resume / CV"));
    expect(resumeRequest?.createItem?.item?.questionItem?.question?.required).toBe(false);

    const radioRequest = batchPayload.requests.find(
      (r) => r.createItem?.item?.title === "Are you willing to relocate?"
    );
    expect(radioRequest?.createItem?.item?.questionItem?.question?.choiceQuestion).toEqual({
      type: "RADIO",
      options: [{ value: "Yes" }, { value: "No" }],
    });

    const checkboxRequest = batchPayload.requests.find((r) => r.createItem?.item?.title === "Preferred Tracks");
    expect(checkboxRequest?.createItem?.item?.questionItem?.question?.choiceQuestion).toEqual({
      type: "CHECKBOX",
      options: [{ value: "Backend" }, { value: "Frontend" }, { value: "ML" }],
    });

    const dateRequest = batchPayload.requests.find((r) => r.createItem?.item?.title === "Available From");
    expect(dateRequest?.createItem?.item?.questionItem?.question?.dateQuestion).toEqual({
      includeYear: true,
    });

      expect(result.form_id).toBe("form-abc-123");
      expect(result.responder_uri).toBe("https://docs.google.com/forms/d/e/resp-xyz/viewform");
      expect(result.identity_question_id).toBe("q-email");
      expect(result.question_mappings).toEqual(
        expect.arrayContaining([
          { questionId: "q-roll", targetKey: "roll_number", label: "Roll Number" },
          { questionId: "q-phone", targetKey: "phone", label: "Phone Number" },
          {
            questionId: "q-photo",
            targetKey: "photo_url",
            label: "Passport Photo (Upload via CampusSphere link above or paste Drive Image link)",
          },
          { questionId: "q-city", targetKey: "preferred_city", label: "Preferred City" },
        ])
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("extracts Google Form fileUploadAnswers into Drive links alongside textAnswers", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          responses: [
            {
              responseId: "resp-1",
              respondentEmail: "stu@college.edu",
              lastSubmittedTime: "2026-12-08T10:00:00.000Z",
              answers: {
                "q-city": { textAnswers: { answers: [{ value: "Bengaluru" }] } },
                "q-resume": {
                  fileUploadAnswers: {
                    answers: [{ fileId: "drive-file-123", fileName: "resume.pdf", mimeType: "application/pdf" }],
                  },
                },
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch;

    try {
      const responses = await fetchGoogleFormResponses("mock-token", "form-abc-123");
      expect(responses).toEqual([
        {
          response_id: "resp-1",
          respondent_email: "stu@college.edu",
          last_submitted_time: "2026-12-08T10:00:00.000Z",
          answers_by_question_id: {
            "q-city": "Bengaluru",
            "q-resume": "https://drive.google.com/file/d/drive-file-123/view",
          },
        },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("sanitizes and deduplicates Google Sheet tab names within Sheets API constraints", () => {
    expect(safeDriveTabName("Acme: Corp?", "SDE [2027]/Intern*", "Applicants")).toBe(
      "Acme Corp - SDE 2027 Intern"
    );
    expect(safeDriveTabName("Acme", "SDE", "Custom / Tab : 1")).toBe("Custom Tab 1");

    const unique1 = uniqueDriveTabName("Acme - SDE", ["acme - sde", "Beta - Analyst"]);
    expect(unique1).toBe("Acme - SDE (2)");

    const unique2 = uniqueDriveTabName("Acme - SDE", ["Acme - SDE", "Acme - SDE (2)"]);
    expect(unique2).toBe("Acme - SDE (3)");
  });
});
