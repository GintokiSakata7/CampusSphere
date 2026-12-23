import type { Role } from "@campusbridge/shared";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ApiError,
  apiRequest,
  fetchCurrentSession,
  getPortalHeaderForRole,
  loadStoredSession,
  saveStoredSession,
  SESSION_KEY,
  type StoredSession,
} from "../lib/api.js";

interface AuthContextValue {
  session: StoredSession | null;
  setSession: (next: StoredSession | null) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<StoredSession | null>(() => loadStoredSession());
  const skipInitialVerifyTokenRef = useRef<string | null>(null);
  const sessionRef = useRef<StoredSession | null>(session);
  sessionRef.current = session;

  function setSession(next: StoredSession | null) {
    skipInitialVerifyTokenRef.current = next?.token ?? null;
    saveStoredSession(next);
    setSessionState(next);
  }

  useEffect(() => {
    function handleUnauthorized() {
      saveStoredSession(null);
      setSessionState(null);
    }
    function syncFromStorage() {
      const stored = loadStoredSession();
      const current = sessionRef.current;
      if ((stored?.token ?? null) !== (current?.token ?? null)) {
        setSessionState(stored);
      }
    }
    function handleStorage(e: StorageEvent) {
      if (e.key === null || e.key === SESSION_KEY) {
        syncFromStorage();
      }
    }
    function handleVisibility() {
      if (document.visibilityState === "visible") {
        syncFromStorage();
      }
    }
    window.addEventListener("cb:unauthorized", handleUnauthorized);
    window.addEventListener("storage", handleStorage);
    window.addEventListener("focus", syncFromStorage);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("cb:unauthorized", handleUnauthorized);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("focus", syncFromStorage);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (!session?.expires_at) return;
    const expiresAtMs = new Date(session.expires_at).getTime();
    if (!Number.isFinite(expiresAtMs)) return;
    const remainingMs = expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      saveStoredSession(null);
      setSessionState(null);
      return;
    }
    const maxTimeoutMs = 2_147_483_647;
    const timer = window.setTimeout(() => {
      if (remainingMs > maxTimeoutMs) return;
      saveStoredSession(null);
      setSessionState(null);
    }, Math.min(remainingMs, maxTimeoutMs));
    return () => window.clearTimeout(timer);
  }, [session?.expires_at, session?.token]);

  useEffect(() => {
    const activeToken = session?.token;
    if (!activeToken) return;
    if (skipInitialVerifyTokenRef.current === activeToken) {
      skipInitialVerifyTokenRef.current = null;
      return;
    }

    let cancelled = false;
    fetchCurrentSession()
      .then((res) => {
        if (cancelled) return;
        const { actor, coordinator_scopes } = res.data;
        setSessionState((prev) => {
          if (!prev || prev.token !== activeToken) return prev;
          const nextMembership = prev.membership
            ? {
                ...prev.membership,
                role: actor.role,
                is_primary_owner: actor.isPrimaryOwner,
              }
            : null;
          const updated: StoredSession = {
            ...prev,
            role: actor.role,
            membership: nextMembership,
            coordinator_scopes,
          };
          saveStoredSession(updated);
          return updated;
        });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          saveStoredSession(null);
          setSessionState(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [session?.token]);

  async function logout() {
    const prevSession = sessionRef.current;
    setSession(null);
    if (!prevSession?.token) return;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${prevSession.token}`,
      "X-Portal": getPortalHeaderForRole(prevSession.role),
    };
    if (prevSession.membership?.tenant_id) {
      headers["X-Tenant-ID"] = prevSession.membership.tenant_id;
    }

    try {
      await apiRequest("/api/v1/auth/logout", {
        method: "POST",
        silent: true,
        headers,
      });
    } catch {
      // Clear local session even if server session already expired
    }
  }

  return <AuthContext.Provider value={{ session, setSession, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export function getHomeRouteForRole(role: Role): string {
  switch (role) {
    case "super_admin":
      return "/platform";
    case "tpo":
      return "/tpo";
    case "coordinator":
      return "/coordinator";
    case "student":
      return "/student";
    case "recruiter":
      return "/recruiter";
  }
}
