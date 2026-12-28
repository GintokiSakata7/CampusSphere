import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { DataLoadingView } from "../components/ui/primitives.js";
import { AuthProvider, getHomeRouteForRole, useAuth } from "./AuthContext.js";
import { ProtectedRoute } from "./ProtectedRoute.js";
import { ActivateInvitePage } from "../features/auth/ActivateInvitePage.js";
import { LoginPage } from "../features/auth/LoginPage.js";
import { PlatformLoginPage } from "../features/auth/PlatformLoginPage.js";
import { RecruiterLoginPage } from "../features/auth/RecruiterLoginPage.js";
import { RegisterCollegePage } from "../features/auth/RegisterCollegePage.js";
import { PrivacyPolicyPage } from "../features/legal/PrivacyPolicyPage.js";
import { TermsOfServicePage } from "../features/legal/TermsOfServicePage.js";
import { workspaceRouteLoaders } from "../lib/route-prefetch.js";

const CoordinatorDashboard = lazy(() =>
  workspaceRouteLoaders["/coordinator"]().then((m) => ({ default: m.CoordinatorDashboard }))
);
const SuperAdminDashboard = lazy(() =>
  workspaceRouteLoaders["/platform"]().then((m) => ({ default: m.SuperAdminDashboard }))
);
const RecruiterDashboard = lazy(() =>
  workspaceRouteLoaders["/recruiter"]().then((m) => ({ default: m.RecruiterDashboard }))
);
const DriveRegistrationPage = lazy(() =>
  workspaceRouteLoaders["/apply"]().then((m) => ({ default: m.DriveRegistrationPage }))
);
const StudentDashboard = lazy(() =>
  workspaceRouteLoaders["/student"]().then((m) => ({ default: m.StudentDashboard }))
);
const CompaniesPage = lazy(() =>
  workspaceRouteLoaders["/tpo/companies"]().then((m) => ({ default: m.CompaniesPage }))
);
const DrivesPage = lazy(() =>
  workspaceRouteLoaders["/tpo/drives"]().then((m) => ({ default: m.DrivesPage }))
);
const IntegrationsPage = lazy(() =>
  workspaceRouteLoaders["/tpo/integrations"]().then((m) => ({ default: m.IntegrationsPage }))
);
const OrgSetupPage = lazy(() =>
  workspaceRouteLoaders["/tpo/organization"]().then((m) => ({ default: m.OrgSetupPage }))
);
const StaffPage = lazy(() =>
  workspaceRouteLoaders["/tpo/staff"]().then((m) => ({ default: m.StaffPage }))
);
const StudentsPage = lazy(() =>
  workspaceRouteLoaders["/tpo/students"]().then((m) => ({ default: m.StudentsPage }))
);
const TpoDashboard = lazy(() =>
  workspaceRouteLoaders["/tpo"]().then((m) => ({ default: m.TpoDashboard }))
);
const TpoEngagementPage = lazy(() =>
  workspaceRouteLoaders["/tpo/engagement"]().then((m) => ({ default: m.TpoEngagementPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 25_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function RootRedirect() {
  const { session } = useAuth();
  if (session) {
    return <Navigate to={getHomeRouteForRole(session.role)} replace />;
  }
  return <LoginPage />;
}

export function AppRoutes() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-50">
          <DataLoadingView label="Loading workspace..." />
        </div>
      }
    >
      <Routes>
      {/* Public / College Login (Student & Staff tabs only) */}
      <Route path="/" element={<RootRedirect />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/recruiter/login" element={<RecruiterLoginPage />} />
      <Route path="/register-college" element={<RegisterCollegePage />} />
      <Route path="/activate" element={<ActivateInvitePage />} />
      <Route path="/apply/:driveId" element={<DriveRegistrationPage />} />
      <Route path="/privacy" element={<PrivacyPolicyPage />} />
      <Route path="/terms" element={<TermsOfServicePage />} />

      {/* Direct-access Majin operator login (intentionally unlinked from public UI) */}
      <Route path="/platform/login" element={<PlatformLoginPage />} />

      {/* Protected Role Workspaces */}
      <Route
        path="/platform"
        element={
          <ProtectedRoute allowedRoles={["super_admin"]}>
            <SuperAdminDashboard />
          </ProtectedRoute>
        }
      />

      <Route
        path="/tpo"
        element={
          <ProtectedRoute allowedRoles={["tpo"]}>
            <TpoDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/tpo/organization"
        element={
          <ProtectedRoute allowedRoles={["tpo"]}>
            <OrgSetupPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/tpo/staff"
        element={
          <ProtectedRoute allowedRoles={["tpo"]}>
            <StaffPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/tpo/students"
        element={
          <ProtectedRoute allowedRoles={["tpo"]}>
            <StudentsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/tpo/companies"
        element={
          <ProtectedRoute allowedRoles={["tpo"]}>
            <CompaniesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/tpo/drives"
        element={
          <ProtectedRoute allowedRoles={["tpo"]}>
            <DrivesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/tpo/engagement"
        element={
          <ProtectedRoute allowedRoles={["tpo"]}>
            <TpoEngagementPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/tpo/integrations"
        element={
          <ProtectedRoute allowedRoles={["tpo"]}>
            <IntegrationsPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/coordinator"
        element={
          <ProtectedRoute allowedRoles={["coordinator"]}>
            <CoordinatorDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/student/*"
        element={
          <ProtectedRoute allowedRoles={["student"]}>
            <StudentDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/recruiter"
        element={
          <ProtectedRoute allowedRoles={["recruiter"]}>
            <RecruiterDashboard />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
