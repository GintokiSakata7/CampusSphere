import type { CollegeRegistrationRequestSchema, Role } from "@campusbridge/shared";
import type { z } from "zod";

export function resolveApiBaseUrl(envBase?: string, hostname?: string): string {
  const configured = envBase?.trim();
  if (configured) {
    return configured.replace(/\/$/, "");
  }
  const host = hostname?.toLowerCase() ?? "";
  if (host === "campussphere.pages.dev" || host.endsWith(".campussphere.pages.dev")) {
    return "https://campussphere-api.campussphere.workers.dev";
  }
  return "";
}

export const SESSION_KEY = "cb_session_v1";

let activeApiRequests = 0;
const requestListeners = new Set<(count: number) => void>();

function notifyRequestListeners() {
  for (const listener of requestListeners) {
    listener(activeApiRequests);
  }
}

export function getActiveApiRequestCount(): number {
  return activeApiRequests;
}

export function subscribeActiveApiRequests(listener: (count: number) => void): () => void {
  requestListeners.add(listener);
  return () => {
    requestListeners.delete(listener);
  };
}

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

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function getPortalHeaderForRole(role: Role): "student" | "staff" | "recruiter" | "platform" {
  switch (role) {
    case "super_admin":
      return "platform";
    case "recruiter":
      return "recruiter";
    case "student":
      return "student";
    case "tpo":
    case "coordinator":
      return "staff";
  }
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

const API_GET_CACHE_MAX_ENTRIES = 120;
const apiGetCache = new Map<string, { data: unknown; fetchedAt: number }>();
const inFlightGetRequests = new Map<string, Promise<unknown>>();

function buildApiCacheKey(path: string, session: StoredSession | null): string {
  return `${session?.token ?? "anon"}::${session?.membership?.tenant_id ?? "platform"}::${session?.role ?? "public"}::${path}`;
}

export function clearApiCache(pathPrefix?: string): void {
  if (!pathPrefix) {
    apiGetCache.clear();
    return;
  }
  const needle = `::${pathPrefix}`;
  for (const key of apiGetCache.keys()) {
    if (key.includes(needle)) {
      apiGetCache.delete(key);
    }
  }
}

const DEFAULT_SWR_FRESH_MS = import.meta.env.MODE === "test" ? 0 : 20_000;
const DEFAULT_SWR_MAX_AGE_MS = import.meta.env.MODE === "test" ? 0 : 120_000;

export function peekCachedApiResponse<T>(
  path: string,
  maxAgeMs = DEFAULT_SWR_MAX_AGE_MS,
  staleMs = DEFAULT_SWR_FRESH_MS
): { data: T; isStale: boolean } | null {
  if (maxAgeMs <= 0) return null;
  const key = buildApiCacheKey(path, loadStoredSession());
  const entry = apiGetCache.get(key);
  if (!entry) return null;
  const age = Date.now() - entry.fetchedAt;
  if (age > maxAgeMs) {
    apiGetCache.delete(key);
    return null;
  }
  return { data: entry.data as T, isStale: age > staleMs };
}

function storeApiCacheEntry(key: string, data: unknown): void {
  if (apiGetCache.size >= API_GET_CACHE_MAX_ENTRIES) {
    const oldestKey = apiGetCache.keys().next().value;
    if (oldestKey) apiGetCache.delete(oldestKey);
  }
  apiGetCache.set(key, { data, fetchedAt: Date.now() });
}

export function saveStoredSession(session: StoredSession | null) {
  clearApiCache();
  inFlightGetRequests.clear();
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

const RETRYABLE_GET_STATUSES = new Set([500, 502, 503, 504]);

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPublicAuthAttempt(path: string): boolean {
  return (
    path.startsWith("/api/v1/auth/login") ||
    path.startsWith("/api/v1/auth/platform/login") ||
    path.startsWith("/api/v1/auth/mfa/verify-login") ||
    path.startsWith("/api/v1/auth/invitations") ||
    path.startsWith("/api/v1/auth/student/password-otp/")
  );
}

export interface ApiRequestOptions extends RequestInit {
  silent?: boolean;
  /** Skip returning or populating cached GET entries when true. */
  bypassCache?: boolean;
}

export async function apiRequest<T>(path: string, init?: ApiRequestOptions): Promise<T> {
  const { silent = false, bypassCache = false, ...fetchInit } = init ?? {};
  const apiBase = resolveApiBaseUrl(
    import.meta.env.VITE_API_URL,
    typeof window !== "undefined" ? window.location.hostname : undefined
  );
  const session = loadStoredSession();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(fetchInit.headers as Record<string, string> | undefined),
  };
  if (session?.token && !headers.Authorization) {
    headers.Authorization = `Bearer ${session.token}`;
    if (session.membership?.tenant_id && !headers["X-Tenant-ID"]) {
      headers["X-Tenant-ID"] = session.membership.tenant_id;
    }
    if (session.role && !headers["X-Portal"]) {
      headers["X-Portal"] = getPortalHeaderForRole(session.role);
    }
  }

  const method = (fetchInit.method ?? "GET").toUpperCase();
  const cacheKey = method === "GET" && !bypassCache ? buildApiCacheKey(path, session) : null;

  if (cacheKey) {
    const existingFlight = inFlightGetRequests.get(cacheKey);
    if (existingFlight) {
      return existingFlight as Promise<T>;
    }
  }

  const maxAttempts = method === "GET" ? 3 : 1;
  const retryDelaysMs = [350, 800];

  const execute = async (): Promise<T> => {
    let res: Response | null = null;
    let lastFetchError: unknown = null;

    if (!silent) {
      activeApiRequests += 1;
      notifyRequestListeners();
    }
    try {
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          res = await fetch(`${apiBase}${path}`, { ...fetchInit, headers });
          lastFetchError = null;
          if (!RETRYABLE_GET_STATUSES.has(res.status) || attempt === maxAttempts - 1) {
            break;
          }
        } catch (err) {
          lastFetchError = err;
          if (attempt === maxAttempts - 1) {
            throw err;
          }
        }
        await waitMs(retryDelaysMs[attempt] ?? 500);
      }
    } finally {
      if (!silent) {
        activeApiRequests = Math.max(0, activeApiRequests - 1);
        notifyRequestListeners();
      }
    }

    if (!res) {
      throw lastFetchError instanceof Error ? lastFetchError : new Error("Network request failed.");
    }
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (contentType.includes("text/html")) {
      throw new ApiError("Received an HTML page instead of an API JSON response. Check API URL routing.", res.status);
    }
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && !isPublicAuthAttempt(path) && typeof window !== "undefined") {
        clearApiCache();
        window.dispatchEvent(new CustomEvent("cb:unauthorized"));
      }

      const baseMsg: string = payload?.error?.message ?? `Request failed (${res.status})`;
      const errorCode: string | undefined = payload?.error?.code;
      const fieldErrors = payload?.error?.details?.fieldErrors as Record<string, string[] | undefined> | undefined;
      if (fieldErrors) {
        const details = Object.entries(fieldErrors)
          .flatMap(([field, msgs]) => (msgs ?? []).map((m) => `${field}: ${m}`))
          .join("; ");
        if (details) {
          throw new ApiError(`${baseMsg} (${details})`, res.status, errorCode);
        }
      }
      throw new ApiError(baseMsg, res.status, errorCode);
    }

    if (cacheKey) {
      storeApiCacheEntry(cacheKey, payload);
    } else if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      clearApiCache();
    }

    return payload as T;
  };

  if (!cacheKey) {
    return execute();
  }

  const pending = execute().finally(() => {
    inFlightGetRequests.delete(cacheKey);
  });
  inFlightGetRequests.set(cacheKey, pending);
  return pending;
}

export async function apiRequestCached<T>(
  path: string,
  maxAgeMs = DEFAULT_SWR_FRESH_MS,
  options?: { silent?: boolean }
): Promise<T> {
  const cached = peekCachedApiResponse<T>(path, maxAgeMs, maxAgeMs);
  if (cached) {
    return cached.data;
  }
  return apiRequest<T>(path, { silent: options?.silent });
}

export function prefetchApi(path: string, maxAgeMs = 20_000): void {
  if (typeof window === "undefined") return;
  const cached = peekCachedApiResponse(path, maxAgeMs, maxAgeMs);
  if (cached) return;
  void apiRequest(path, { silent: true }).catch(() => undefined);
}

export function fetchCurrentSession() {
  return apiRequest<{
    data: {
      actor: {
        userId: string;
        email: string;
        role: Role;
        tenantId: string | null;
        membershipId: string | null;
        isPrimaryOwner: boolean;
      };
      coordinator_scopes: CoordinatorScopeDto[];
    };
  }>("/api/v1/auth/me");
}

export type CollegeRegistrationInput = z.infer<typeof CollegeRegistrationRequestSchema>;

export function submitCollegeRegistration(data: CollegeRegistrationInput) {
  return apiRequest<{ data: { id: string; status: string } }>("/api/v1/platform/college-requests", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export type PortalLoginPayload =
  | {
      mfa_required?: false;
      token: string;
      expires_at: string;
      user: { id: string; email: string; full_name: string };
      membership: NonNullable<StoredSession["membership"]>;
      coordinator_scopes: CoordinatorScopeDto[];
    }
  | {
      mfa_required: true;
      mfa_token: string;
      portal: string;
      email: string;
    };

export type PlatformLoginPayload =
  | {
      mfa_required?: false;
      token: string;
      expires_at: string;
      user: { id: string; email: string; full_name: string };
      role: "super_admin";
    }
  | {
      mfa_required: true;
      mfa_token: string;
      portal: "platform";
      email: string;
    };

export function loginPortal(input: {
  email: string;
  password: string;
  portal: "student" | "staff" | "recruiter";
}) {
  return apiRequest<{ data: PortalLoginPayload }>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function loginPlatform(input: { email: string; password: string }) {
  return apiRequest<{ data: PlatformLoginPayload }>("/api/v1/auth/platform/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function verifyMfaLogin(input: { mfa_token: string; code: string }) {
  return apiRequest<{
    data:
      | {
          token: string;
          expires_at: string;
          user: { id: string; email: string; full_name: string };
          membership: NonNullable<StoredSession["membership"]>;
          coordinator_scopes: CoordinatorScopeDto[];
        }
      | {
          token: string;
          expires_at: string;
          user: { id: string; email: string; full_name: string };
          role: "super_admin";
        };
  }>("/api/v1/auth/mfa/verify-login", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function downloadAuthenticatedBinary(path: string, filename: string): Promise<void> {
  const apiBase = resolveApiBaseUrl(
    import.meta.env.VITE_API_URL,
    typeof window !== "undefined" ? window.location.hostname : undefined
  );
  const session = loadStoredSession();
  const headers: Record<string, string> = {};
  if (session?.token) {
    headers.Authorization = `Bearer ${session.token}`;
    if (session.membership?.tenant_id) {
      headers["X-Tenant-ID"] = session.membership.tenant_id;
    }
    if (session.role) {
      headers["X-Portal"] = getPortalHeaderForRole(session.role);
    }
  }
  const res = await fetch(`${apiBase}${path}`, { method: "GET", headers });
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cb:unauthorized"));
    }
    const errPayload = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new ApiError(errPayload?.error?.message ?? `Download failed (${res.status})`, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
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

export function checkEmailAvailability(email: string) {
  return apiRequest<{
    data: {
      available: boolean;
      conflict: {
        reason: string;
        existing_role: string;
        message: string;
      } | null;
    };
  }>(`/api/v1/auth/check-email?email=${encodeURIComponent(email.trim().toLowerCase())}`, { silent: true });
}
