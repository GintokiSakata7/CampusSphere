import { useEffect, useState } from "react";
import { Alert, Badge, Card, StatCard } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";

interface CoordinatorData {
  scopes: Array<{ scopeType: string; departmentId: string | null; branchId: string | null; batchId: string | null }>;
  metrics: {
    assigned_students: number;
    placed_students: number;
    missing_resumes: number;
    active_drives: number;
  };
  students: Array<{
    id: string;
    rollNumber: string;
    fullName: string;
    email: string;
    currentCgpa: string | null;
    activeBacklogs: number | null;
    placementStatus: string;
    primaryResumeFileId: string | null;
  }>;
  open_drives: Array<{
    id: string;
    title: string;
    companyName: string;
    status: string;
    registrationEndAt: string | null;
  }>;
}

export function CoordinatorDashboard() {
  const [data, setData] = useState<CoordinatorData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ data: CoordinatorData }>("/api/v1/dashboards/coordinator")
      .then((res) => setData(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load coordinator workspace."));
  }, []);

  return (
    <WorkspaceLayout navItems={[{ label: "Scoped Overview", to: "/coordinator" }]}>
      <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Coordinator Workspace</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Monitoring students strictly within your TPO-assigned scopes.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(data?.scopes ?? []).map((s, idx) => (
            <Badge key={idx} tone="info">
              Scope: {s.scopeType}
            </Badge>
          ))}
        </div>
      </div>

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Assigned Students" value={data?.metrics.assigned_students ?? 0} />
        <StatCard label="Placed Students" value={data?.metrics.placed_students ?? 0} />
        <StatCard label="Missing Primary Resume" value={data?.metrics.missing_resumes ?? 0} />
        <StatCard label="Open Drives" value={data?.metrics.active_drives ?? 0} />
      </div>

      <Card className="overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Assigned Students</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2.5 font-medium">Roll No</th>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Academics</th>
                <th className="px-4 py-2.5 font-medium">Resume</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.students ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                    No students currently fall under your assigned scope.
                  </td>
                </tr>
              ) : (
                data!.students.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 font-mono text-xs">{s.rollNumber}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{s.fullName}</div>
                      <div className="text-xs text-slate-500">{s.email}</div>
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-slate-700">
                      {s.currentCgpa ?? "0.00"} CGPA &bull; {s.activeBacklogs ?? 0} backlogs
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={s.primaryResumeFileId ? "success" : "warn"}>
                        {s.primaryResumeFileId ? "Uploaded" : "Missing"}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                        {s.placementStatus}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </WorkspaceLayout>
  );
}
