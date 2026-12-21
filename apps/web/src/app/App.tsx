import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { GlobalLoadingOverlay } from "../components/GlobalLoadingOverlay.js";
import { AuthProvider, getHomeRouteForRole, useAuth } from "./AuthContext.js";
import { ProtectedRoute } from "./ProtectedRoute.js";
import { ActivateInvitePage } from "../features/auth/ActivateInvitePage.js";
import { LoginPage } from "../features/auth/LoginPage.js";
import { PlatformLoginPage } from "../features/auth/PlatformLoginPage.js";
import { RecruiterLoginPage } from "../features/auth/RecruiterLoginPage.js";
import { RegisterCollegePage } from "../features/auth/RegisterCollegePage.js";
import { CoordinatorDashboard } from "../features/coordinator/CoordinatorDashboard.js";
import { PrivacyPolicyPage } from "../features/legal/PrivacyPolicyPage.js";
import { TermsOfServicePage } from "../features/legal/TermsOfServicePage.js";
import { SuperAdminDashboard } from "../features/platform/SuperAdminDashboard.js";
import { RecruiterDashboard } from "../features/recruiter/RecruiterDashboard.js";
import { DriveRegistrationPage } from "../features/student/DriveRegistrationPage.js";
import { StudentDashboard } from "../features/student/StudentDashboard.js";
import { CompaniesPage } from "../features/tpo/CompaniesPage.js";
import { DrivesPage } from "../features/tpo/DrivesPage.js";
import { IntegrationsPage } from "../features/tpo/IntegrationsPage.js";
import { OrgSetupPage } from "../features/tpo/OrgSetupPage.js";
import { StaffPage } from "../features/tpo/StaffPage.js";
import { StudentsPage } from "../features/tpo/StudentsPage.js";
import { TpoDashboard } from "../features/tpo/TpoDashboard.js";
import { TpoEngagementPage } from "../features/tpo/TpoEngagementPage.js";

const queryClient = new QueryClient();

function RootRedirect() {
  const { session } = useAuth();
  if (session) {
    return <Navigate to={getHomeRouteForRole(session.role)} replace />;
  }
  return <LoginPage />;
}

export function AppRoutes() {
  return (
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
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <GlobalLoadingOverlay />
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
