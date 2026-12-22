import type { Role } from "@campusbridge/shared";
import { useEffect, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { loadStoredSession } from "../lib/api.js";
import { getHomeRouteForRole, useAuth } from "./AuthContext.js";

export function ProtectedRoute({ allowedRoles, children }: { allowedRoles: Role[]; children: ReactNode }) {
  const { session, setSession } = useAuth();
  const storedSession = loadStoredSession();
  const activeSession = session && storedSession?.token === session.token ? session : null;

  useEffect(() => {
    if (session && !activeSession) {
      setSession(loadStoredSession());
    }
  }, [activeSession, session, setSession]);

  if (!activeSession) {
    const loginPath = allowedRoles.includes("super_admin")
      ? "/platform/login"
      : allowedRoles.length === 1 && allowedRoles[0] === "recruiter"
        ? "/recruiter/login"
        : "/login";
    return <Navigate to={loginPath} replace />;
  }
  if (!allowedRoles.includes(activeSession.role)) {
    return <Navigate to={getHomeRouteForRole(activeSession.role)} replace />;
  }
  return <>{children}</>;
}
