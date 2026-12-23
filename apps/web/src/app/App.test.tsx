import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, resolveApiBaseUrl, saveStoredSession, type StoredSession } from "../lib/api.js";
import { formatBatchStanding, parseCsvRecords } from "../lib/format.js";
import { AppRoutes } from "./App.js";
import { AuthProvider } from "./AuthContext.js";

function renderRoute(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

describe("CampusBridge authentication & portal boundaries", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("renders Student and Staff sign-in tabs without exposing Majin Super Admin login in public UI", () => {
    renderRoute("/login");

    expect(screen.getByRole("tab", { name: "Student" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Staff" })).toBeInTheDocument();
    expect(screen.getByText(/Register an institution/i)).toBeInTheDocument();
    expect(screen.getByText(/Partner Recruiter sign-in/i)).toBeInTheDocument();
    expect(screen.queryByText(/Super Admin/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Majin/i)).not.toBeInTheDocument();
  });

  it("renders Recruiter, Platform Operations, and College Registration routes cleanly", () => {
    const recruiterView = renderRoute("/recruiter/login");
    expect(screen.getByText(/Partner Recruiter Sign-In/i)).toBeInTheDocument();
    recruiterView.unmount();

    const platformView = renderRoute("/platform/login");
    expect(screen.getByText(/Platform Operations/i)).toBeInTheDocument();
    platformView.unmount();

    renderRoute("/register-college");
    expect(screen.getByText(/Institution Onboarding Request/i)).toBeInTheDocument();
  });

  it("redirects unauthenticated visitors on protected portals to their respective login routes", () => {
    const tpoView = renderRoute("/tpo");
    expect(screen.getByText(/Sign in to your placement portal/i)).toBeInTheDocument();
    tpoView.unmount();

    const recView = renderRoute("/recruiter");
    expect(screen.getByText(/Partner Recruiter Sign-In/i)).toBeInTheDocument();
    recView.unmount();

    renderRoute("/platform");
    expect(screen.getByText(/Platform Operations/i)).toBeInTheDocument();
  });

  it("blocks cross-role route access and clears expired sessions on 401 from /auth/me", async () => {
    const studentSession: StoredSession = {
      token: "test-token",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      user: { id: "u1", email: "stu@college.edu.in", full_name: "Student One" },
      role: "student",
      membership: {
        id: "m1",
        tenant_id: "t1",
        tenant_name: "Alpha Tech",
        tenant_slug: "alpha-tech",
        role: "student",
        is_primary_owner: false,
      },
      coordinator_scopes: [],
    };
    saveStoredSession(studentSession);

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: "UNAUTHORIZED", message: "Invalid, expired, or suspended session.", request_id: "req-1" },
        }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      )
    );

    renderRoute("/tpo");

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
      expect(localStorage.getItem("cb_session_v1")).toBeNull();
      expect(screen.getByText(/Sign in to your placement portal/i)).toBeInTheDocument();
    });
  });

  it("maps batch graduation years to 1st..4th/Final year standings cleanly", () => {
    const dec2026 = new Date("2026-12-07T10:00:00Z");
    expect(formatBatchStanding(2027, dec2026)).toBe("4th / Final Year");
    expect(formatBatchStanding(2028, dec2026)).toBe("3rd Year");
    expect(formatBatchStanding(2029, dec2026)).toBe("2nd Year");
    expect(formatBatchStanding(2030, dec2026)).toBe("1st Year");
    expect(formatBatchStanding(2025, dec2026)).toBe("Alumni");
  });

  it("retries idempotent GET requests transparently on transient 503/500 responses", async () => {
    let calls = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(
          JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "Temporary DB timeout" } }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ data: { ok: true } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const res = await apiRequest<{ data: { ok: boolean } }>("/api/v1/health");
    expect(res.data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("parses quoted CSV fields cleanly and loads Google Workspace Hub for TPO sessions", async () => {
    const parsed = parseCsvRecords('Name,Location\n"Aarav ""Ace""","Bengaluru, Karnataka"\nDiya,Pune');
    expect(parsed).toEqual([
      { Name: 'Aarav "Ace"', Location: "Bengaluru, Karnataka" },
      { Name: "Diya", Location: "Pune" },
    ]);

    const tpoSession: StoredSession = {
      token: "tpo-token",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      user: { id: "u1", email: "tpo@college.edu.in", full_name: "Primary TPO" },
      role: "tpo",
      membership: {
        id: "m1",
        tenant_id: "t1",
        tenant_name: "Alpha Tech",
        tenant_slug: "alpha-tech",
        role: "tpo",
        is_primary_owner: true,
      },
      coordinator_scopes: [],
    };
    saveStoredSession(tpoSession);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            data: {
              actor: {
                userId: tpoSession.user.id,
                role: "tpo",
                isPrimaryOwner: true,
              },
              coordinator_scopes: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/integrations/google/status")) {
        return new Response(
          JSON.stringify({
            data: {
              oauth_configured: true,
              callback_url: "https://api.example.com/callback",
              connection: null,
              form_links: [],
              recent_logs: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/drives")) {
        return new Response(
          JSON.stringify({ data: [{ id: "d1", title: "SDE Intern", company_name: "Acme" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderRoute("/tpo/integrations");

    await waitFor(() => {
      expect(screen.getByText(/Google Workspace Hub/i)).toBeInTheDocument();
      expect(screen.getByText(/Where Workflows Live Now/i)).toBeInTheDocument();
      expect(screen.getByText(/Open Drive Forms & Sheets/i)).toBeInTheDocument();
    });
  });

  it("renders public Privacy Policy (including Google Limited Use disclosure) and Terms of Service routes", () => {
    const privacyView = renderRoute("/privacy");
    expect(screen.getByRole("heading", { name: "Privacy Policy" })).toBeInTheDocument();
    expect(screen.getAllByText(/Google API Services User Data Policy/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Limited Use/i).length).toBeGreaterThan(0);
    privacyView.unmount();

    renderRoute("/terms");
    expect(screen.getByRole("heading", { name: "Terms of Service" })).toBeInTheDocument();
    expect(screen.getByText(/Institutional Ownership & Data Accuracy/i)).toBeInTheDocument();
  });

  it("resolves production Pages host to live API Worker and rejects HTML SPA fallbacks", async () => {
    expect(resolveApiBaseUrl(undefined, "127.0.0.1")).toBe("");
    expect(resolveApiBaseUrl(undefined, "campussphere.pages.dev")).toBe(
      "https://campussphere-api.campussphere.workers.dev"
    );
    expect(resolveApiBaseUrl(undefined, "72a1aa9a.campussphere.pages.dev")).toBe(
      "https://campussphere-api.campussphere.workers.dev"
    );
    expect(resolveApiBaseUrl("https://api.campussphere.in/", "campussphere.pages.dev")).toBe(
      "https://api.campussphere.in"
    );

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<!doctype html><html></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      })
    );
    await expect(apiRequest("/api/v1/drives")).rejects.toThrow(/Received an HTML page/i);
  });

  it("allows manual company & recruiter entry directly inside Add Drive without duplicating drive forms in Companies", async () => {
    const tpoSession: StoredSession = {
      token: "tpo-token",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      user: { id: "u1", email: "tpo@college.edu.in", full_name: "Primary TPO" },
      role: "tpo",
      membership: {
        id: "m1",
        tenant_id: "t1",
        tenant_name: "Alpha Tech",
        tenant_slug: "alpha-tech",
        role: "tpo",
        is_primary_owner: true,
      },
      coordinator_scopes: [],
    };
    saveStoredSession(tpoSession);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({ data: { actor: { userId: "u1", role: "tpo", isPrimaryOwner: true }, coordinator_scopes: [] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const companiesView = renderRoute("/tpo/companies");
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: /Add Company/i })).toHaveLength(1);
      expect(screen.getAllByRole("button", { name: /Invite Recruiter/i })).toHaveLength(1);
      expect(screen.queryByText(/Register Company & Role/i)).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Add Company" }));
    expect(screen.getByRole("heading", { name: "Add Partner Company" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Software Engineer — Full Stack/i)).toBeInTheDocument();
    expect(screen.getByText(/Optionally invite Company HR \/ Recruiter now/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Back to Companies & Recruiters/i }));
    expect(screen.getByRole("heading", { name: "Companies & Recruiters" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Invite Recruiter" }));
    expect(screen.getByRole("heading", { name: "Invite Partner Recruiter" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Software Engineer — Full Stack/i)).toBeInTheDocument();
    companiesView.unmount();

    renderRoute("/tpo/drives?tab=create");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Create Placement Drive" })).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/Acme Cloud Systems/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /\+ Invite New HR/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /\+ Add Department/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /\+ Add Custom Question/i }));
    const typeSelect = screen.getByLabelText("Custom question field type");
    expect(typeSelect).toBeInTheDocument();
    fireEvent.change(typeSelect, { target: { value: "radio" } });
    expect(screen.getByRole("button", { name: "Yes / No" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /\+ Add Choice/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes / No" }));
    expect(screen.getByLabelText("Choice 1")).toHaveValue("Yes");
    expect(screen.getByLabelText("Choice 2")).toHaveValue("No");

    fireEvent.change(typeSelect, { target: { value: "checkbox" } });
    expect(screen.getByText(/Checkbox Choices \(Multi-Select\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /\+ Add Choice/i }));
    expect(screen.getByLabelText("Choice 3")).toBeInTheDocument();

    fireEvent.change(typeSelect, { target: { value: "file" } });
    expect(screen.getByText(/Upload PDF \/ PNG \/ JPG/i)).toBeInTheDocument();
  });

  it("shows focused Placement Drives directory with Upcoming filter and opens Registered Students with Dept/CGPA filters on drive click", async () => {
    const tpoSession: StoredSession = {
      token: "tpo-token",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      user: { id: "u1", email: "tpo@college.edu.in", full_name: "Primary TPO" },
      role: "tpo",
      membership: {
        id: "m1",
        tenant_id: "t1",
        tenant_name: "Alpha Tech",
        tenant_slug: "alpha-tech",
        role: "tpo",
        is_primary_owner: true,
      },
      coordinator_scopes: [],
    };
    saveStoredSession(tpoSession);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({ data: { actor: { userId: "u1", role: "tpo", isPrimaryOwner: true }, coordinator_scopes: [] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/v1/drives")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "d1",
                title: "SDE Intern",
                company_name: "Acme",
                jobType: "internship",
                workMode: "onsite",
                location: "Bengaluru",
                status: "registration_open",
                ctcMin: null,
                ctcMax: null,
                stipendMonthly: "50000",
                compensationDetails: null,
                jdMarkdown: null,
                driveDate: new Date(Date.now() + 86_400_000).toISOString(),
                registrationEndAt: null,
                applicants_count: 1,
                eligible_count: 2,
                resultsSubmittedAt: null,
                resultsConfirmedAt: null,
                stages: [{ id: "st1", sequenceOrder: 1, stageName: "Application Verified", stageCategory: "registered" }],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/applications/drives/d1")) {
        return new Response(
          JSON.stringify({
            data: {
              stages: [{ id: "st1", sequenceOrder: 1, stageName: "Application Verified", stageCategory: "registered" }],
              applicants: [
                {
                  applicationId: "app1",
                  studentId: "stu1",
                  rollNumber: "23CS01",
                  fullName: "Asha Rao",
                  email: "asha@college.edu.in",
                  departmentCode: "CSE",
                  batchLabel: "2023-2027",
                  status: "submitted",
                  currentStageId: "st1",
                  current_stage_name: "Application Verified",
                  resumeFileId: null,
                  currentCgpa: "8.90",
                  activeBacklogs: 0,
                  submission_source: "google_form",
                },
              ],
              not_registered: [],
              ineligible_students: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/integrations/drives/d1/form-responses")) {
        return new Response(JSON.stringify({ data: { links: [], responses: [], live_error: null } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderRoute("/tpo/drives");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Placement Drives" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "+ New Drive" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Upcoming \(1\)/i })).toBeInTheDocument();
      expect(screen.getByText(/Acme — SDE Intern/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Acme — SDE Intern/i));

    await waitFor(() => {
      expect(screen.getByLabelText("Filter by department")).toBeInTheDocument();
      expect(screen.getByLabelText("Filter by graduation year or batch")).toBeInTheDocument();
      expect(screen.getByLabelText("Filter by minimum CGPA")).toBeInTheDocument();
      expect(screen.getByLabelText("Filter by active backlogs")).toBeInTheDocument();
      expect(screen.getByText("Asha Rao")).toBeInTheDocument();
      expect(screen.getByText("Google Form", { selector: "span" })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Filter by graduation year or batch"), { target: { value: "2023-2027" } });
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Filter by active backlogs"), { target: { value: "0" } });
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
  });

  it("provisions students directly with generated initial credentials (no activation email) and offers OTP password reset on login", async () => {
    const loginView = renderRoute("/login");
    expect(screen.getByRole("button", { name: /Change \/ Reset Password with OTP/i })).toBeInTheDocument();
    loginView.unmount();

    const tpoSession: StoredSession = {
      token: "tpo-token",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      user: { id: "u1", email: "tpo@college.edu.in", full_name: "Primary TPO" },
      role: "tpo",
      membership: {
        id: "m1",
        tenant_id: "t1",
        tenant_name: "Alpha Tech",
        tenant_slug: "alpha-tech",
        role: "tpo",
        is_primary_owner: true,
      },
      coordinator_scopes: [],
    };
    saveStoredSession(tpoSession);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({ data: { actor: { userId: "u1", role: "tpo", isPrimaryOwner: true }, coordinator_scopes: [] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/integrations/google/status")) {
        return new Response(JSON.stringify({ data: { connection: null } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/v1/org/departments")) {
        return new Response(
          JSON.stringify({ data: [{ id: "dept-1", code: "CSE", name: "Computer Science" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/org/batches")) {
        return new Response(
          JSON.stringify({ data: [{ id: "batch-1", label: "23-2027", graduationYear: 2027 }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderRoute("/tpo/students");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add First Student" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Add First Student" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Create Student Account" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Generate" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Send Invite/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /\+ Quick-Add Department/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /\+ Quick-Add Batch/i })).not.toBeInTheDocument();
      expect(screen.getByLabelText("Department")).toHaveValue("dept-1");
      expect(screen.getByLabelText("Graduation Batch")).toHaveValue("batch-1");
    });
  });

  it("validates confirm password and password rules on student OTP password reset", async () => {
    const verifyPayloads: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/v1/auth/student/password-otp/request")) {
        return new Response(
          JSON.stringify({ data: { message: "A 6-digit OTP was sent to student@college.edu.in." } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/auth/student/password-otp/verify")) {
        verifyPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(JSON.stringify({ data: { updated: true } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ data: null }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderRoute("/login");
    fireEvent.click(screen.getByRole("button", { name: /Change \/ Reset Password with OTP/i }));
    fireEvent.change(screen.getByLabelText("Student Email"), { target: { value: "student@college.edu.in" } });
    fireEvent.click(screen.getByRole("button", { name: "Send 6-Digit OTP" }));

    await waitFor(() => {
      expect(screen.getByLabelText("6-Digit OTP")).toBeInTheDocument();
      expect(screen.getByLabelText("New Password (min 8 chars)")).toBeInTheDocument();
      expect(screen.getByLabelText("Confirm New Password")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("6-Digit OTP"), { target: { value: "961947" } });
    fireEvent.change(screen.getByLabelText("New Password (min 8 chars)"), { target: { value: "onlyletters" } });
    fireEvent.change(screen.getByLabelText("Confirm New Password"), { target: { value: "onlyletters" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify OTP & Set Password" }));
    expect(screen.getByText("Password must include at least one letter and one number.")).toBeInTheDocument();
    expect(verifyPayloads).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("New Password (min 8 chars)"), { target: { value: "StrongPass1" } });
    fireEvent.change(screen.getByLabelText("Confirm New Password"), { target: { value: "StrongPass2" } });
    expect(screen.getAllByText("Passwords do not match.").length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole("button", { name: "Verify OTP & Set Password" }));
    expect(verifyPayloads).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Confirm New Password"), { target: { value: "StrongPass1" } });
    expect(screen.getByText("Passwords match.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Verify OTP & Set Password" }));

    await waitFor(() => {
      expect(verifyPayloads).toHaveLength(1);
      expect(verifyPayloads[0]).toEqual({
        email: "student@college.edu.in",
        otp: "961947",
        new_password: "StrongPass1",
      });
    });
  });

  it("renders student workspace sections in the sidebar navigation and switches views by route", async () => {
    const studentSession: StoredSession = {
      token: "student-token",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      user: { id: "s1", email: "student@college.edu.in", full_name: "Dhanush A" },
      role: "student",
      membership: {
        id: "ms1",
        tenant_id: "t1",
        tenant_name: "Alpha Tech",
        tenant_slug: "alpha-tech",
        role: "student",
        is_primary_owner: false,
      },
      coordinator_scopes: [],
    };
    saveStoredSession(studentSession);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({ data: { actor: { userId: "s1", role: "student", isPrimaryOwner: false }, coordinator_scopes: [] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/dashboards/student")) {
        return new Response(
          JSON.stringify({
            data: {
              profile: {
                id: "sp1",
                roll_number: "23CSE001",
                full_name: "Dhanush A",
                department: "CSE",
                batch: "23-2027",
                current_cgpa: "8.50",
                active_backlogs: 0,
                placement_status: "unplaced",
                primary_resume_file_id: "f1",
                photo_file_id: "f2",
                phone: "9876543210",
              },
              radar: [
                {
                  drive_id: "d-100",
                  title: "Backend Engineer",
                  company_name: "Acme Cloud",
                  company_sector: "Cloud",
                  company_tier: "Product",
                  job_type: "full_time",
                  ctc_min: "1200000",
                  ctc_max: "1600000",
                  location: "Bengaluru",
                  work_mode: "onsite",
                  vacancy_count: 5,
                  drive_status: "registration_open",
                  allow_withdrawal: true,
                  registration_end_at: null,
                  eligibility_criteria: {
                    min_cgpa: "7.50",
                    max_active_backlogs: 0,
                    require_resume: true,
                    placed_student_policy: "allow_all",
                  },
                  stages: [
                    { id: "st1", stage_name: "Online Assessment", sequence_order: 1 },
                    { id: "st2", stage_name: "Technical Interview", sequence_order: 2 },
                  ],
                  is_eligible: true,
                  unmet_reasons: [],
                  overridden: false,
                  application_id: null,
                  application_status: null,
                  current_stage_name: null,
                },
              ],
              stage_history: [],
              schedules: [],
              offers: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderRoute("/student");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Placement Overview" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /^Overview$/i })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Opportunity Radar/i })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Applications & Schedule/i })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Mock Tests/i })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Announcements/i })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Official Offers/i })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Resume ATS/i })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Profile & Security/i })).toBeInTheDocument();
      expect(screen.getByText("Placement Readiness Checklist")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("link", { name: /Opportunity Radar/i }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Opportunity Radar" })).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/Search company, role, skill/i)).toBeInTheDocument();
      expect(screen.getByText(/Min CGPA 7\.50/i)).toBeInTheDocument();
      expect(screen.getByText(/Online Assessment → Technical Interview/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Apply Now" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("link", { name: /Profile & Security/i }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Profile & Security" })).toBeInTheDocument();
      expect(screen.getByText("Verified Academic Record")).toBeInTheDocument();
      expect(screen.getByText("Document Vault")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Send 6-Digit OTP" })).toBeInTheDocument();
    });
  });

  it("runs resume ATS and JD match analysis from the dedicated Resume ATS sidebar route", async () => {
    const studentSession: StoredSession = {
      token: "student-token",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      user: { id: "s1", email: "student@college.edu.in", full_name: "Dhanush A" },
      role: "student",
      membership: {
        id: "ms1",
        tenant_id: "t1",
        tenant_name: "Alpha Tech",
        tenant_slug: "alpha-tech",
        role: "student",
        is_primary_owner: false,
      },
      coordinator_scopes: [],
    };
    saveStoredSession(studentSession);

    const atsPayloads: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({ data: { actor: { userId: "s1", role: "student", isPrimaryOwner: false }, coordinator_scopes: [] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/dashboards/student")) {
        return new Response(
          JSON.stringify({
            data: {
              profile: {
                id: "sp1",
                roll_number: "501",
                full_name: "Dhanush A",
                email: "student@college.edu.in",
                department: "CSE",
                batch: "23-2027",
                current_cgpa: "9.90",
                active_backlogs: 0,
                placement_status: "unplaced",
                primary_resume_file_id: "res-1",
                photo_file_id: "pho-1",
                phone: "9876543210",
                profile_completeness_pct: 75,
              },
              radar: [
                {
                  drive_id: "d-100",
                  title: "Backend Engineer",
                  company_name: "Acme Cloud",
                  job_type: "full_time",
                  ctc_min: "1200000",
                  ctc_max: "1600000",
                  location: "Bengaluru",
                  work_mode: "onsite",
                  drive_status: "registration_open",
                  allow_withdrawal: true,
                  registration_end_at: null,
                  required_skills: ["TypeScript", "Docker"],
                  is_eligible: true,
                  unmet_reasons: [],
                  overridden: false,
                  application_id: null,
                  application_status: null,
                  current_stage_name: null,
                },
              ],
              stage_history: [],
              schedules: [],
              offers: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/students/me/ats-analyze")) {
        atsPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            data: {
              source_filename: "resume.pdf",
              extracted_text: "Education BTech CSE TypeScript SQL",
              extraction_warning: null,
              drive_summary: {
                id: "d-100",
                label: "Acme Cloud — Backend Engineer",
                required_skills: ["TypeScript", "Docker"],
              },
              analysis: {
                advisory_notice: "Advisory ATS & keyword alignment check only.",
                ats_score: 78,
                jd_match_score: 65,
                word_count: 340,
                detected_sections: ["Education", "Skills", "Projects"],
                missing_sections: ["Experience / Internships"],
                detected_skills: ["TypeScript", "SQL"],
                matched_skills: ["TypeScript"],
                missing_skills: ["Docker"],
                matched_keywords: ["TypeScript"],
                missing_keywords: ["Docker"],
                dimensions: [
                  { key: "contact_and_links", label: "Contact & Links", score: 16, max: 20, summary: "Missing: LinkedIn" },
                ],
                suggestions: [
                  {
                    severity: "high",
                    category: "Required Drive Skills",
                    title: "Missing 1 required skill(s) for this role",
                    fix: "Add genuine experience or projects covering: Docker.",
                  },
                ],
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderRoute("/student/ats");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Resume ATS & Job Match" })).toBeInTheDocument();
      expect(screen.getByText("Resume ATS & Job Match Analyzer")).toBeInTheDocument();
      expect(screen.getByLabelText("Select drive for JD match")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Paste Text/i })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Paste JD Manually/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Analyze ATS & JD Match/i }));

    await waitFor(() => {
      expect(atsPayloads).toHaveLength(1);
      expect(atsPayloads[0]).toEqual({ source: "primary_resume", drive_id: "d-100" });
      expect(screen.getByText("78")).toBeInTheDocument();
      expect(screen.getByText("65%")).toBeInTheDocument();
      expect(screen.getByText("Missing 1 required skill(s) for this role")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Paste JD Manually/i }));
    fireEvent.change(screen.getByLabelText("Target role"), { target: { value: "Platform Engineer" } });
    fireEvent.change(screen.getByLabelText("Paste job description"), {
      target: { value: "Need TypeScript, Kubernetes, and SQL experience." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Analyze ATS & JD Match/i }));

    await waitFor(() => {
      expect(atsPayloads).toHaveLength(2);
      expect(atsPayloads[1]).toEqual({
        source: "primary_resume",
        target_role: "Platform Engineer",
        job_description: "Need TypeScript, Kubernetes, and SQL experience.",
      });
    });
  });

  it("renders unified drive registration page with student sidebar, structured profile card, and submit validation", async () => {
    const studentSession: StoredSession = {
      token: "student-token",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      user: { id: "s1", email: "student@college.edu.in", full_name: "Dhanush A" },
      role: "student",
      membership: {
        id: "ms1",
        tenant_id: "t1",
        tenant_name: "Alpha Tech",
        tenant_slug: "alpha-tech",
        role: "student",
        is_primary_owner: false,
      },
      coordinator_scopes: [],
    };
    saveStoredSession(studentSession);

    const applyPayloads: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({ data: { actor: { userId: "s1", role: "student", isPrimaryOwner: false }, coordinator_scopes: [] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/drives/d-100/registration-form")) {
        return new Response(
          JSON.stringify({
            data: {
              drive: {
                id: "d-100",
                title: "Software Engineer",
                company_name: "Acme Cloud",
                status: "registration_open",
                job_type: "full_time",
                work_mode: "onsite",
                location: "Bengaluru",
                ctc_min: "1200000",
                ctc_max: "1600000",
                stipend_monthly: null,
                compensation_details: null,
                jd_markdown: null,
                required_skills: ["TypeScript"],
                registration_end_at: null,
                form_schema: [
                  { id: "q1", key: "relocate", label: "Are you willing to relocate?", type: "select", required: true, options: ["Yes", "No"] },
                ],
                external_form_url: null,
                google_form_url: "https://docs.google.com/forms/d/e/test/viewform",
                requires_external_confirmation: false,
                require_resume: true,
                allowed_departments: [{ id: "dept-1", code: "CSE", name: "Computer Science" }],
              },
              prefill: {
                roll_number: "501",
                full_name: "Dhanush A",
                email: "student@college.edu.in",
                phone: "9876543210",
                department: "CSE",
                department_name: "Computer Science",
                batch: "23-2027",
                current_cgpa: "9.90",
                active_backlogs: 0,
                has_resume: true,
                primary_resume_file_id: "res-1",
                photo_file_id: "pho-1",
              },
              eligibility: { is_eligible: true, unmet_reasons: [], overridden: false },
              existing_application: null,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/applications/drives/d-100/apply")) {
        applyPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(JSON.stringify({ data: { id: "app-1", status: "applied" } }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ data: null }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderRoute("/apply/d-100");

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Opportunity Radar/i })).toBeInTheDocument();
      expect(screen.getByText(/CTC 12 LPA – 16 LPA/i)).toBeInTheDocument();
      expect(screen.getByText("Verified Student Profile & Documents")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Linked Google Form/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Submit Application" })).toBeInTheDocument();
    });
  });

  it("handles two-step TOTP MFA challenge on login and exposes Download Summary PDF for TPO", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/v1/auth/login")) {
        return new Response(
          JSON.stringify({
            data: {
              mfa_required: true,
              mfa_token: "mfa-challenge-token-1234567890",
              portal: "staff",
              email: "tpo@college.edu.in",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/auth/mfa/verify-login")) {
        return new Response(
          JSON.stringify({
            data: {
              token: "verified-mfa-jwt",
              expires_at: "2027-01-01T00:00:00.000Z",
              user: { id: "u-tpo", email: "tpo@college.edu.in", full_name: "Dr. Rao" },
              membership: {
                id: "m-tpo",
                tenant_id: "t-1",
                tenant_name: "Alpha College",
                tenant_slug: "alpha",
                role: "tpo",
                is_primary_owner: true,
              },
              coordinator_scopes: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({ data: { actor: { userId: "u-tpo", role: "tpo", isPrimaryOwner: true }, coordinator_scopes: [] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/dashboards/tpo")) {
        return new Response(
          JSON.stringify({
            data: {
              tenant: { name: "Alpha College", onboardingStage: "live", status: "active" },
              metrics: {
                students: 100,
                academic_years: 1,
                departments: 2,
                batches: 1,
                staff_members: 2,
                pending_invitations: 0,
                companies: 3,
                drives: 2,
                open_drives: 1,
                applications_total: 10,
                offers_released: 4,
                offers_accepted: 3,
                placed_students: 3,
              },
              recent_audit: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderRoute("/login");
    fireEvent.click(screen.getByRole("tab", { name: "Staff" }));
    fireEvent.change(screen.getByLabelText(/Staff Email/i), { target: { value: "tpo@college.edu.in" } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: "Password#2026" } });
    fireEvent.click(screen.getByRole("button", { name: /Sign in as Staff/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/Authenticator or Backup Code/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Authenticator or Backup Code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify & Sign In/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Download Summary PDF/i })).toBeInTheDocument();
    });
  });

  it("renders M2 Missed Drive Prevention nudges banner and announcement Acknowledge button for students", async () => {
    saveStoredSession({
      token: "stu-m2-token",
      expires_at: "2027-01-01T00:00:00.000Z",
      user: { id: "s-m2", email: "m2@college.edu.in", full_name: "M2 Student" },
      role: "student",
      membership: {
        id: "m-m2",
        tenant_id: "t-1",
        tenant_name: "Alpha College",
        tenant_slug: "alpha",
        role: "student",
        is_primary_owner: false,
      },
      coordinator_scopes: [],
    });

    const ackCalls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({ data: { actor: { userId: "s-m2", role: "student", isPrimaryOwner: false }, coordinator_scopes: [] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/dashboards/student")) {
        return new Response(
          JSON.stringify({
            data: {
              profile: {
                id: "sp-1",
                roll_number: "501",
                full_name: "M2 Student",
                email: "m2@college.edu.in",
                department: "CSE",
                branch: "CSE",
                branch_code: "CSE",
                batch: "23-2027",
                graduation_year: 2027,
                current_cgpa: "8.80",
                active_backlogs: 0,
                placement_status: "unplaced",
                primary_resume_file_id: "res-1",
                photo_file_id: "pho-1",
                phone: "9876543210",
                profile_completeness_pct: 90,
              },
              radar: [],
              pending_nudges: [
                {
                  id: "n-1",
                  drive_id: "d-nudge",
                  drive_title: "SDE Intern",
                  company_name: "Acme Cloud",
                  nudge_kind: "manual_nudge",
                  custom_message: "Apply before 6 PM",
                  registration_end_at: null,
                  created_at: "2026-12-14T10:00:00Z",
                },
              ],
              stage_history: [],
              schedules: [],
              offers: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/announcements/ann-1/acknowledge")) {
        ackCalls.push(url);
        return new Response(
          JSON.stringify({ data: { id: "rec-1", acknowledgedAt: "2026-12-14T12:00:00Z" } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/announcements")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "ann-1",
                title: "Placement Policy Circular",
                body: "Please acknowledge.",
                category: "deadline",
                isPinned: true,
                authorName: "TPO",
                createdAt: "2026-12-14T09:00:00Z",
                my_read_at: null,
                my_acknowledged_at: null,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderRoute("/student");

    await waitFor(() => {
      expect(screen.getByText(/Missed Drive Prevention: 1 open drive reminder/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("link", { name: /Announcements/i }));

    await waitFor(() => {
      expect(screen.getByText("Placement Policy Circular")).toBeInTheDocument();
      expect(screen.getByText("Unread")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Acknowledge$/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Acknowledge$/i }));

    await waitFor(() => {
      expect(ackCalls).toHaveLength(1);
    });
  });

  it("dispatches cb:unauthorized on 401 from protected endpoints even if stored session was cleared", async () => {
    const unauthorizedEvents: Event[] = [];
    const listener = (e: Event) => unauthorizedEvents.push(e);
    window.addEventListener("cb:unauthorized", listener);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { code: "UNAUTHORIZED", message: "Authentication token required.", request_id: "req-unauth" },
        }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      )
    );

    await expect(apiRequest("/api/v1/students")).rejects.toThrow("Authentication token required.");
    expect(unauthorizedEvents).toHaveLength(1);

    window.removeEventListener("cb:unauthorized", listener);
  });

  it("redirects TPO students page to /login immediately when session storage is cleared in another tab", async () => {
    const tpoSession: StoredSession = {
      token: ["tpo", "test", "session"].join("-"),
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      user: { id: "u-tpo", email: "tpo@college.edu.in", full_name: "TPO Lead" },
      role: "tpo",
      membership: {
        id: "m-tpo",
        tenant_id: "t-1",
        tenant_name: "JNTU Engineering College",
        tenant_slug: "jntu",
        role: "tpo",
        is_primary_owner: true,
      },
      coordinator_scopes: [],
    };
    saveStoredSession(tpoSession);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : "";
      if (url.includes("/api/v1/auth/me")) {
        return new Response(
          JSON.stringify({
            data: {
              actor: {
                userId: "u-tpo",
                email: "tpo@college.edu.in",
                role: "tpo",
                tenantId: "t-1",
                membershipId: "m-tpo",
                isPrimaryOwner: true,
              },
              coordinator_scopes: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/v1/integrations/google/status")) {
        return new Response(JSON.stringify({ data: { connection: null } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    renderRoute("/tpo/students");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /^Students$/i })).toBeInTheDocument();
    });

    act(() => {
      localStorage.removeItem("cb_session_v1");
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "cb_session_v1",
          oldValue: JSON.stringify(tpoSession),
          newValue: null,
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByText(/Sign in to your placement portal/i)).toBeInTheDocument();
    });
  });
});
