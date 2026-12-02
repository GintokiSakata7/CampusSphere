import type { CollegeRegistrationRequestSchema, Role } from "@campusbridge/shared";
import type { z } from "zod";

const API_BASE = import.meta.env.VITE_API_URL ?? "";
const SESSION_KEY = "cb_session_v1";

export interface CoordinatorScopeDto {
  scopeType: string;
  departmentId: string | null;
  branchId: string | null;
  academicYearId: string | null;
  batchId: string | null;
  classSection: string | null;
}

export interface StoredSession {
  token: string;
  expires_at: string;
  user: {
    id: string;
    email: string;
    full_name: string;
  };
  role: Role;
  membership: {
    id: string;
    tenant_id: string;
    tenant_name: string;
    tenant_slug: string;
    role: Role;
    is_primary_owner: boolean;
  } | null;
  coordinator_scopes: CoordinatorScopeDto[];
}

export function loadStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed.token || new Date(parsed.expires_at).getTime() <= Date.now()) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredSession | null) {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const session = loadStoredSession();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (session?.token && !headers.Authorization) {
    headers.Authorization = `Bearer ${session.token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const baseMsg: string = payload?.error?.message ?? `Request failed (${res.status})`;
    const fieldErrors = payload?.error?.details?.fieldErrors as Record<string, string[] | undefined> | undefined;
    if (fieldErrors) {
      const details = Object.entries(fieldErrors)
        .flatMap(([field, msgs]) => (msgs ?? []).map((m) => `${field}: ${m}`))
        .join("; ");
      if (details) {
        throw new Error(`${baseMsg} (${details})`);
      }
    }
    throw new Error(baseMsg);
  }
  return payload as T;
}

export type CollegeRegistrationInput = z.infer<typeof CollegeRegistrationRequestSchema>;

export function submitCollegeRegistration(data: CollegeRegistrationInput) {
  return apiRequest<{ data: { id: string; status: string } }>("/api/v1/platform/college-requests", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function loginPortal(input: {
  email: string;
  password: string;
  portal: "student" | "staff" | "recruiter";
}) {
  return apiRequest<{
    data: {
      token: string;
      expires_at: string;
      user: { id: string; email: string; full_name: string };
      membership: NonNullable<StoredSession["membership"]>;
      coordinator_scopes: CoordinatorScopeDto[];
    };
  }>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function loginPlatform(input: { email: string; password: string }) {
  return apiRequest<{
    data: {
      token: string;
      expires_at: string;
      user: { id: string; email: string; full_name: string };
      role: "super_admin";
    };
  }>("/api/v1/auth/platform/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getInvitationPreview(token: string) {
  return apiRequest<{
    data: {
      email: string;
      role: Role;
      tenant_name: string;
      tenant_slug: string;
      metadata: { full_name?: string; is_primary_owner?: boolean };
      expires_at: string;
    };
  }>(`/api/v1/auth/invitations/${encodeURIComponent(token)}`);
}

export function acceptInvitation(input: {
  token: string;
  full_name?: string;
  password: string;
  phone?: string;
}) {
  return apiRequest<{
    data: {
      token: string;
      expires_at: string;
      user: { id: string; email: string; full_name: string };
      membership: NonNullable<StoredSession["membership"]>;
      coordinator_scopes: CoordinatorScopeDto[];
    };
  }>("/api/v1/auth/invitations/accept", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
