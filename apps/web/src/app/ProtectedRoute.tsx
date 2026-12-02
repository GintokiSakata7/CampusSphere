import type { Role } from "@campusbridge/shared";
import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { getHomeRouteForRole, useAuth } from "./AuthContext.js";

export function ProtectedRoute({ allowedRoles, children }: { allowedRoles: Role[]; children: ReactNode }) {
  const { session } = useAuth();
  if (!session) {
    return <Navigate to={allowedRoles.includes("super_admin") ? "/platform/login" : "/login"} replace />;
  }
  if (!allowedRoles.includes(session.role)) {
    return <Navigate to={getHomeRouteForRole(session.role)} replace />;
  }
  return <>{children}</>;
}
