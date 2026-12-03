import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { Alert, Badge, Button, Card, StatCard } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";

interface StudentOfferItem {
  offer: {
    id: string;
    offerType: string;
    ctcAmount: string | null;
    stipendAmount: string | null;
    status: string;
    joiningDate: string | null;
  };
  companyName: string;
  driveTitle: string;
}

interface StudentDashboardData {
  profile: {
    id: string;
    roll_number: string;
    department: string | null;
    branch: string | null;
    branch_code: string | null;
    batch: string | null;
    graduation_year: number | null;
    placement_status: string;
    primary_resume_file_id: string | null;
    current_cgpa: string;
    active_backlogs: number;
  } | null;
  radar: Array<{
    drive_id: string;
    title: string;
    company_name: string;
    job_type: string;
    ctc_min: string | null;
    ctc_max: string | null;
    location: string | null;
    work_mode: string;
    drive_status: string;
    allow_withdrawal: boolean;
    registration_end_at: string | null;
    is_eligible: boolean;
    unmet_reasons: string[];
    overridden: boolean;
    application_id: string | null;
    application_status: string | null;
    current_stage_name: string | null;
  }>;
  offers: StudentOfferItem[];
}

export function StudentDashboard() {
  const [data, setData] = useState<StudentDashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    apiRequest<{ data: StudentDashboardData }>("/api/v1/dashboards/student")
      .then((res) => setData(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load student dashboard."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleResumeUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadMsg(null);
    setUploading(true);
    try {
      const intent = await apiRequest<{ data: { file: { id: string }; upload_url: string } }>("/api/v1/files/upload-url", {
        method: "POST",
        body: JSON.stringify({
          category: "resume",
          filename: file.name,
          mime_type: "application/pdf",
          size_bytes: file.size,
        }),
      });

      const putRes = await fetch(intent.data.upload_url, {
        method: "PUT",
        headers: { "Content-Type": "application/pdf" },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error(`Object storage upload failed (${putRes.status})`);
      }

      await apiRequest(`/api/v1/files/${intent.data.file.id}/confirm`, { method: "POST" });
      await apiRequest("/api/v1/students/me/primary-resume", {
        method: "POST",
        body: JSON.stringify({ file_id: intent.data.file.id }),
      });

      setUploadMsg("Primary resume PDF uploaded and verified.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Resume upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function handleApply(driveId: string) {
    if (busyId) return;
    setError(null);
    setUploadMsg(null);
    setBusyId(driveId);
    try {
      await apiRequest(`/api/v1/applications/drives/${driveId}/apply`, { method: "POST" });
      setUploadMsg("Application submitted.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit application.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleWithdraw(applicationId: string) {
    if (busyId) return;
    setError(null);
    setUploadMsg(null);
    setBusyId(applicationId);
    try {
      await apiRequest(`/api/v1/applications/${applicationId}/withdraw`, { method: "POST" });
      setUploadMsg("Application withdrawn.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to withdraw application.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRespondOffer(offerId: string, decision: "accepted" | "declined") {
    if (busyId) return;
    setError(null);
    setUploadMsg(null);
    setBusyId(offerId);
    try {
      await apiRequest(`/api/v1/offers/${offerId}/respond`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      setUploadMsg(decision === "accepted" ? "Offer accepted." : "Offer declined.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record offer response.");
    } finally {
      setBusyId(null);
    }
  }

  const p = data?.profile;
  const eligibleCount = (data?.radar ?? []).filter((d) => d.is_eligible).length;

  return (
    <WorkspaceLayout navItems={[{ label: "Opportunity Radar", to: "/student" }]}>
      <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Student Placement Portal</h1>
          <p className="text-sm text-slate-600 mt-1">
            {p ? `${p.roll_number} • ${p.department ?? p.branch ?? ""} • ${p.batch ?? ""}` : "Your placement status and open campus drives."}
          </p>
        </div>
        {p && <Badge tone={p.placement_status === "unplaced" ? "info" : "success"}>{p.placement_status}</Badge>}
      </div>

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {uploadMsg && (
        <div className="mb-4">
          <Alert tone="success">{uploadMsg}</Alert>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <StatCard label="Verified CGPA" value={p?.current_cgpa ?? "—"} hint={`${p?.active_backlogs ?? 0} active backlogs`} />
        <StatCard label="Eligible Open Drives" value={eligibleCount} />
        <Card className="p-4">
          <div className="text-sm font-medium text-slate-500">Primary Resume (PDF)</div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <Badge tone={p?.primary_resume_file_id ? "success" : "warn"}>
              {p?.primary_resume_file_id ? "Ready" : "Not Uploaded"}
            </Badge>
            <label className="text-sm font-medium text-blue-900 hover:underline cursor-pointer">
              {uploading ? "Uploading..." : "Upload PDF"}
              <input
                type="file"
                accept="application/pdf"
                disabled={uploading}
                onChange={handleResumeUpload}
                className="hidden"
              />
            </label>
          </div>
        </Card>
      </div>

      {(data?.offers ?? []).length > 0 && (
        <Card className="overflow-hidden mb-6">
          <div className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Official Offers</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {data!.offers.map(({ offer, companyName, driveTitle }) => (
              <div key={offer.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-slate-900">
                    {companyName} &mdash; {driveTitle}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {offer.offerType.replace("_", " ")}
                    {offer.ctcAmount ? ` • CTC ${offer.ctcAmount}` : ""}
                    {offer.stipendAmount ? ` • Stipend ${offer.stipendAmount}` : ""}
                    {offer.joiningDate ? ` • Joining ${offer.joiningDate}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    tone={
                      offer.status === "accepted"
                        ? "success"
                        : offer.status === "declined"
                          ? "danger"
                          : "info"
                    }
                  >
                    {offer.status}
                  </Badge>
                  {offer.status === "released" && (
                    <>
                      <Button
                        type="button"
                        disabled={busyId === offer.id}
                        onClick={() => handleRespondOffer(offer.id, "accepted")}
                      >
                        Accept
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        disabled={busyId === offer.id}
                        onClick={() => handleRespondOffer(offer.id, "declined")}
                      >
                        Decline
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Placement Opportunity Radar</h2>
        </div>
        {(data?.radar ?? []).length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No active placement drives have been published by your Placement Cell yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {data!.radar.map((d) => (
              <div key={d.drive_id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-slate-900">
                    {d.company_name} &mdash; {d.title}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {d.job_type.replace("_", " ")} &bull; {d.work_mode}
                    {d.location ? ` • ${d.location}` : ""}
                    {d.ctc_min || d.ctc_max ? ` • CTC ${d.ctc_min ?? "—"}${d.ctc_max ? `-${d.ctc_max}` : ""}` : ""}
                  </div>
                  {!d.is_eligible && d.unmet_reasons.length > 0 && (
                    <div className="text-xs text-rose-700 mt-1">{d.unmet_reasons.join(" • ")}</div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {d.overridden ? (
                    <Badge tone="info">Eligible (TPO Override)</Badge>
                  ) : d.is_eligible ? (
                    <Badge tone="info">Eligible</Badge>
                  ) : (
                    <Badge tone="danger">Ineligible</Badge>
                  )}

                  {d.application_status && (
                    <Badge tone={d.application_status === "withdrawn" ? "warn" : "success"}>
                      {d.application_status}
                    </Badge>
                  )}

                  {d.current_stage_name && <Badge tone="neutral">{d.current_stage_name}</Badge>}

                  {!d.application_id && d.is_eligible && d.drive_status === "registration_open" && (
                    <Button
                      type="button"
                      disabled={busyId === d.drive_id}
                      onClick={() => handleApply(d.drive_id)}
                    >
                      {busyId === d.drive_id ? "Applying..." : "Apply"}
                    </Button>
                  )}

                  {d.application_id &&
                    d.application_status !== "withdrawn" &&
                    d.allow_withdrawal &&
                    d.drive_status === "registration_open" && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busyId === d.application_id}
                        onClick={() => handleWithdraw(d.application_id!)}
                      >
                        Withdraw
                      </Button>
                    )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </WorkspaceLayout>
  );
}
