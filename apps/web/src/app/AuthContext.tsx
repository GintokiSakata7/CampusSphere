import type { Role } from "@campusbridge/shared";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ApiError,
  apiRequest,
  fetchCurrentSession,
  loadStoredSession,
  saveStoredSession,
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
    window.addEventListener("cb:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("cb:unauthorized", handleUnauthorized);
  }, []);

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
    try {
      if (session?.token) {
        await apiRequest("/api/v1/auth/logout", { method: "POST" });
      }
    } catch {
      // Clear local session even if server session already expired
    }
    setSession(null);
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
