import type { Role } from "@campusbridge/shared";
import { createContext, useContext, useState, type ReactNode } from "react";
import { apiRequest, loadStoredSession, saveStoredSession, type StoredSession } from "../lib/api.js";

interface AuthContextValue {
  session: StoredSession | null;
  setSession: (next: StoredSession | null) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<StoredSession | null>(() => loadStoredSession());

  function setSession(next: StoredSession | null) {
    saveStoredSession(next);
    setSessionState(next);
  }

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
