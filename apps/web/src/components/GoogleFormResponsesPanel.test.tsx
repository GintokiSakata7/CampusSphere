import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GoogleFormResponseRow } from "./DriveRegisteredStudentsPanel.js";
import { GoogleFormResponsesPanel } from "./GoogleFormResponsesPanel.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SAMPLE_RESPONSES: GoogleFormResponseRow[] = [
  {
    response_id: "resp-roll-match",
    form_link_id: "link-1",
    form_title: "Drive Form",
    submitted_at: "2026-12-17T13:58:00.000Z",
    respondent_email: null,
    identity_value: "323k91a0542@college.edu",
    roll_number: "23k91a0542",
    full_name: "raki",
    department: "CSE — Computer Science and Engineering",
    batch_label: "—",
    cgpa: "7.50",
    active_backlogs: null,
    phone: "9014687320",
    resume_url: null,
    photo_url: null,
    resume_file_id: null,
    photo_file_id: null,
    processing_status: "unmatched",
    unmet_reasons: [],
    application_id: null,
    application_status: null,
    student_id: null,
    answers: {
      "Email Address (College / Registered)": "323k91a0542@college.edu",
      "Roll Number": "23k91a0542",
      "Full Name": "raki",
      "Department / Branch": "CSE — Computer Science and Engineering",
      "Current CGPA": "7.50",
      "Phone Number": "9014687320",
    },
  },
  {
    response_id: "resp-exact",
    form_link_id: "link-1",
    form_title: "Drive Form",
    submitted_at: "2026-12-17T14:05:00.000Z",
    respondent_email: "asha@college.edu",
    identity_value: "asha@college.edu",
    roll_number: "23CS02",
    full_name: "Asha Rao",
    department: "CSE",
    batch_label: "2023-2027",
    cgpa: "8.90",
    active_backlogs: 0,
    phone: "9876543210",
    resume_url: null,
    photo_url: null,
    resume_file_id: null,
    photo_file_id: null,
    processing_status: "pending_sync",
    unmet_reasons: [],
    application_id: null,
    application_status: null,
    student_id: "stu-2",
    answers: {
      "Email Address (College / Registered)": "asha@college.edu",
      "Roll Number": "23CS02",
      "Full Name": "Asha Rao",
      "Department / Branch": "CSE — Computer Science and Engineering",
      "Current CGPA": "8.90",
    },
  },
];

describe("GoogleFormResponsesPanel", () => {
  it("checks student info against CampusBridge records, expands comparison, and syncs all matched students", async () => {
    const fetchCalls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push(url);
      if (url.includes("/api/v1/integrations/google/forms/gform-1")) {
        return new Response(
          JSON.stringify({
            data: {
              form_id: "gform-1",
              title: "Drive Form",
              questions: [
                { question_id: "q-name", title: "Full Name", type: "text", required: true },
                { question_id: "q-roll", title: "Roll Number", type: "text", required: true },
                {
                  question_id: "q-email",
                  title: "Email Address (College / Registered)",
                  type: "text",
                  required: true,
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/integrations/google/forms/link")) {
        return new Response(JSON.stringify({ data: { id: "link-1" } }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/integrations/google/forms/links/link-1/sync")) {
        return new Response(
          JSON.stringify({ data: { total_fetched: 2, matched: 2, created: 2, skipped: 0 } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const onSuccess = vi.fn();
    const onError = vi.fn();
    const onReloadAll = vi.fn().mockResolvedValue(undefined);
    const onReloadFormResponses = vi.fn().mockResolvedValue(undefined);
    let currentBusy: string | null = null;
    const setBusy = vi.fn((b: string | null) => {
      currentBusy = b;
    });

    render(
      <GoogleFormResponsesPanel
        driveId="drive-1"
        formLinks={[
          {
            id: "link-1",
            formId: "gform-1",
            formTitle: "Drive Form",
            responderUri: "https://docs.google.com/forms/d/gform-1/viewform",
            lastSyncedAt: null,
          },
        ]}
        formResponses={SAMPLE_RESPONSES}
        formLiveError={null}
        loadingForms={false}
        applicants={[]}
        notRegistered={[
          {
            studentId: "stu-1",
            rollNumber: "23k91a0542",
            fullName: "raki",
            email: "23k91a0542@college.edu",
            branchCode: "CSE",
            batchLabel: "2023-2027",
            currentCgpa: 7.5,
            activeBacklogs: 0,
            placementStatus: "unplaced",
            hasPrimaryResume: true,
          },
          {
            studentId: "stu-2",
            rollNumber: "23CS02",
            fullName: "Asha Rao",
            email: "asha@college.edu",
            branchCode: "CSE",
            batchLabel: "2023-2027",
            currentCgpa: 8.9,
            activeBacklogs: 0,
            placementStatus: "unplaced",
            hasPrimaryResume: true,
          },
        ]}
        ineligibleStudents={[]}
        busy={currentBusy}
        setBusy={setBusy}
        onSuccess={onSuccess}
        onError={onError}
        onReloadAll={onReloadAll}
        onReloadFormResponses={onReloadFormResponses}
        onOpenResume={vi.fn()}
      />
    );

    expect(screen.getByText("Student Information Verification & Bulk Sync")).toBeInTheDocument();
    expect(screen.getByText("Roll Matched (Email Differs)")).toBeInTheDocument();
    expect(screen.getByText("Matched — Ready to Sync", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sync All Matched Students \(2\)/i })).toBeInTheDocument();

    // Expand Check Info on raki
    const checkButtons = screen.getAllByRole("button", { name: /Check Info/i });
    fireEvent.click(checkButtons[0]!);
    expect(screen.getByText("Student Information Check")).toBeInTheDocument();
    expect(screen.getByText("23k91a0542@college.edu")).toBeInTheDocument();

    // Run Check Student Info
    fireEvent.click(screen.getByRole("button", { name: /Check Student Info/i }));
    await waitFor(() => {
      expect(onReloadAll).toHaveBeenCalled();
      expect(onReloadFormResponses).toHaveBeenCalled();
      expect(screen.getByText(/Checked 2 Google Form submission\(s\)/i)).toBeInTheDocument();
    });

    // Run Sync All Matched Students (2) -> triggers sync + roll fallback link + sync
    fireEvent.click(screen.getByRole("button", { name: /Sync All Matched Students \(2\)/i }));
    await waitFor(() => {
      expect(fetchCalls.some((u) => u.includes("/api/v1/integrations/google/forms/link"))).toBe(true);
      expect(fetchCalls.filter((u) => u.includes("/sync")).length).toBe(2);
      expect(onSuccess).toHaveBeenCalledWith(expect.stringMatching(/Synced matched Google Form students/i));
    });
  });
});
