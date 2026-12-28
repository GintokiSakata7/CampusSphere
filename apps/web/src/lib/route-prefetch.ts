import { prefetchApi } from "./api.js";

type RouteModuleLoader = () => Promise<unknown>;

export const workspaceRouteLoaders = {
  "/platform": () => import("../features/platform/SuperAdminDashboard.js"),
  "/tpo": () => import("../features/tpo/TpoDashboard.js"),
  "/tpo/organization": () => import("../features/tpo/OrgSetupPage.js"),
  "/tpo/staff": () => import("../features/tpo/StaffPage.js"),
  "/tpo/students": () => import("../features/tpo/StudentsPage.js"),
  "/tpo/companies": () => import("../features/tpo/CompaniesPage.js"),
  "/tpo/drives": () => import("../features/tpo/DrivesPage.js"),
  "/tpo/engagement": () => import("../features/tpo/TpoEngagementPage.js"),
  "/tpo/integrations": () => import("../features/tpo/IntegrationsPage.js"),
  "/coordinator": () => import("../features/coordinator/CoordinatorDashboard.js"),
  "/student": () => import("../features/student/StudentDashboard.js"),
  "/recruiter": () => import("../features/recruiter/RecruiterDashboard.js"),
  "/apply": () => import("../features/student/DriveRegistrationPage.js"),
} as const;

const ROUTE_API_PREFETCH_MAP: Record<string, string[]> = {
  "/platform": ["/api/v1/platform/overview", "/api/v1/platform/operations"],
  "/tpo": ["/api/v1/dashboards/tpo"],
  "/tpo/organization": [
    "/api/v1/org/batches",
    "/api/v1/org/departments",
    "/api/v1/org/retention",
    "/api/v1/org/security",
  ],
  "/tpo/staff": [
    "/api/v1/staff",
    "/api/v1/org/departments",
    "/api/v1/org/batches",
  ],
  "/tpo/students": [
    "/api/v1/students",
    "/api/v1/org/departments",
    "/api/v1/org/batches",
  ],
  "/tpo/companies": [
    "/api/v1/companies",
    "/api/v1/companies/recruiters",
    "/api/v1/drives",
  ],
  "/tpo/drives": [
    "/api/v1/drives",
    "/api/v1/companies",
    "/api/v1/org/batches",
    "/api/v1/org/branches",
    "/api/v1/companies/recruiters",
  ],
  "/tpo/engagement": ["/api/v1/mock-tests", "/api/v1/announcements"],
  "/tpo/integrations": ["/api/v1/integrations/google/status", "/api/v1/drives"],
  "/coordinator": [
    "/api/v1/dashboards/coordinator",
    "/api/v1/org/departments",
    "/api/v1/org/batches",
    "/api/v1/announcements",
    "/api/v1/mock-tests",
  ],
  "/student": ["/api/v1/dashboards/student", "/api/v1/announcements", "/api/v1/mock-tests"],
  "/recruiter": ["/api/v1/dashboards/recruiter"],
};

const prefetchedChunks = new Set<string>();

function resolveLoaderKey(path: string): keyof typeof workspaceRouteLoaders | null {
  if (path.startsWith("/student")) return "/student";
  if (path.startsWith("/apply")) return "/apply";
  if (path in workspaceRouteLoaders) {
    return path as keyof typeof workspaceRouteLoaders;
  }
  return null;
}

/**
 * Warms both the JS route chunk and primary API responses in the background
 * on sidebar hover/focus so tab transitions feel instantaneous.
 */
export function prefetchRouteAndData(path: string): void {
  const loaderKey = resolveLoaderKey(path);
  if (loaderKey && !prefetchedChunks.has(loaderKey)) {
    prefetchedChunks.add(loaderKey);
    const loader: RouteModuleLoader = workspaceRouteLoaders[loaderKey];
    void loader().catch(() => {
      prefetchedChunks.delete(loaderKey);
    });
  }

  const apiKey = path.startsWith("/student") ? "/student" : path;
  const endpoints = ROUTE_API_PREFETCH_MAP[apiKey];
  if (endpoints) {
    for (const url of endpoints) {
      prefetchApi(url);
    }
  }
}
