import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
      expect(screen.getByRole("button", { name: "Add Company" })).toBeInTheDocument();
      expect(screen.queryByText(/Register Company & Role/i)).not.toBeInTheDocument();
    });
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
      expect(screen.getByLabelText("Filter by minimum CGPA")).toBeInTheDocument();
      expect(screen.getByText("Asha Rao")).toBeInTheDocument();
      expect(screen.getByText("Google Form")).toBeInTheDocument();
    });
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
      expect(screen.getByRole("button", { name: /\+ Quick-Add Department/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /\+ Quick-Add Batch/i })).toBeInTheDocument();
    });
  });
});
