import { useEffect, useState } from "react";
import { Alert, Badge, Card } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";

interface RecruiterData {
  company_name: string | null;
  designation: string | null;
  assigned_drives: Array<{
    drive_id: string;
    title: string;
    status: string;
    registration_end_at: string | null;
    can_update_stages: boolean;
    can_schedule_interviews: boolean;
    can_export_applicants: boolean;
  }>;
}

export function RecruiterDashboard() {
  const [data, setData] = useState<RecruiterData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ data: RecruiterData }>("/api/v1/dashboards/recruiter")
      .then((res) => setData(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load recruiter drives."));
  }, []);

  return (
    <WorkspaceLayout navItems={[{ label: "Assigned Drives", to: "/recruiter" }]}>
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-slate-900">
          {data?.company_name ? `${data.company_name} — Recruiter Portal` : "Recruiter Portal"}
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Restricted access: you can view only drives explicitly assigned by this institution&apos;s TPO.
        </p>
      </div>

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      <Card className="overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Assigned Drives</h2>
        </div>
        {(data?.assigned_drives ?? []).length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No placement drives are currently assigned to your account.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {data!.assigned_drives.map((d) => (
              <div key={d.drive_id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">{d.title}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Permissions:{" "}
                    {[
                      d.can_update_stages ? "Stage updates" : null,
                      d.can_schedule_interviews ? "Interview scheduling" : null,
                      d.can_export_applicants ? "Applicant export" : null,
                    ]
                      .filter(Boolean)
                      .join(", ") || "Read-only"}
                  </div>
                </div>
                <Badge tone="info">{d.status}</Badge>
              </div>
            ))}
          </div>
        )}
      </Card>
    </WorkspaceLayout>
  );
}
