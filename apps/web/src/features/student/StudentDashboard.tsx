import { Compass } from "lucide-react";
import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FeedbackBanners,
  Input,
  PageHeader,
  StatCard,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { formatDate, formatDateTime, formatInr, formatLabel } from "../../lib/format.js";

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

interface RadarDrive {
  drive_id: string;
  title: string;
  company_name: string;
  job_type: string;
  ctc_min: string | null;
  ctc_max: string | null;
  stipend_monthly?: string | null;
  compensation_details?: string | null;
  jd_markdown?: string | null;
  required_skills?: string[];
  drive_date?: string | null;
  location: string | null;
  work_mode: string;
  drive_status: string;
  allow_withdrawal: boolean;
  registration_end_at: string | null;
  form_schema?: Array<{ id: string; key: string; label: string; type: string; required: boolean }>;
  external_form_url?: string | null;
  requires_external_confirmation?: boolean;
  is_eligible: boolean;
  unmet_reasons: string[];
  overridden: boolean;
  application_id: string | null;
  application_status: string | null;
  custom_answers?: Record<string, string | number | boolean>;
  external_confirmed_at?: string | null;
  current_stage_name: string | null;
}

interface StudentAnnouncement {
  id: string;
  title: string;
  body: string;
  category: string;
  isPinned: boolean;
  authorName: string;
  createdAt: string;
}

interface StudentMockQuestion {
  id: string;
  prompt: string;
  options: string[];
  correct_index?: number;
  explanation?: string;
}

interface StudentMockTest {
  id: string;
  title: string;
  description: string | null;
  topic: string;
  durationMinutes: number;
  passingScorePct: number;
  scheduledFor: string | null;
  questionCount: number;
  questions: StudentMockQuestion[];
  my_attempts: Array<{
    id: string;
    score: number;
    maxScore: number;
    percentage: string;
    passed: boolean;
    submittedAt: string;
  }>;
}

interface MockReviewItem {
  id: string;
  prompt: string;
  options: string[];
  selected_index: number;
  correct_index: number;
  explanation: string | null;
}

interface StageHistoryItem {
  id: string;
  applicationId: string;
  stageName: string;
  outcome: string;
  remarks: string | null;
  createdAt: string;
}

interface ScheduleEntry {
  schedule: {
    id: string;
    slotType: string;
    title: string;
    scheduledStart: string;
    scheduledEnd: string;
    mode: string;
    locationOrLink: string | null;
    interviewerName: string | null;
    status: string;
  };
  driveTitle: string;
  companyName: string;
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
  radar: RadarDrive[];
  stage_history?: StageHistoryItem[];
  schedules?: ScheduleEntry[];
  offers: StudentOfferItem[];
}

export function StudentDashboard() {
  const [data, setData] = useState<StudentDashboardData | null>(null);
  const [announcements, setAnnouncements] = useState<StudentAnnouncement[]>([]);
  const [mockTests, setMockTests] = useState<StudentMockTest[]>([]);
  const [tab, setTab] = useState<"radar" | "applications" | "mock-tests" | "notices" | "offers">("radar");
  const [radarFilter, setRadarFilter] = useState<"all" | "eligible" | "applied">("all");
  const [expandedDriveId, setExpandedDriveId] = useState<string | null>(null);
  const [activeMockId, setActiveMockId] = useState<string | null>(null);
  const [mockAnswers, setMockAnswers] = useState<Record<number, number>>({});
  const [lastMockReview, setLastMockReview] = useState<{
    testId: string;
    score: number;
    maxScore: number;
    percentage: string;
    passed: boolean;
    items: MockReviewItem[];
  } | null>(null);
  const [declineOfferId, setDeclineOfferId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    Promise.all([
      apiRequest<{ data: StudentDashboardData }>("/api/v1/dashboards/student"),
      apiRequest<{ data: StudentAnnouncement[] }>("/api/v1/announcements"),
      apiRequest<{ data: StudentMockTest[] }>("/api/v1/mock-tests"),
    ])
      .then(([dash, ann, mt]) => {
        setData(dash.data);
        setAnnouncements(ann.data);
        setMockTests(mt.data);
      })
      .catch((err) => showError(err, "Failed to load student dashboard."));
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleResumeUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || busy) return;
    setBusy("upload");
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

      showNotice("Primary resume PDF uploaded and verified.");
      load();
    } catch (err) {
      showError(err, "Resume upload failed.");
    } finally {
      setBusy(null);
      e.target.value = "";
    }
  }

  async function handleViewResume(fileId: string) {
    try {
      const res = await apiRequest<{ data: { download_url: string } }>(`/api/v1/files/${fileId}/download-url`);
      window.open(res.data.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      showError(err, "Failed to open resume preview.");
    }
  }

  async function handleApply(driveId: string) {
    if (busy) return;
    setBusy(driveId);
    try {
      await apiRequest(`/api/v1/applications/drives/${driveId}/apply`, { method: "POST" });
      showNotice("Application submitted.");
      load();
    } catch (err) {
      showError(err, "Failed to submit application.");
    } finally {
      setBusy(null);
    }
  }

  async function handleWithdraw(applicationId: string) {
    if (busy) return;
    setBusy(applicationId);
    try {
      await apiRequest(`/api/v1/applications/${applicationId}/withdraw`, { method: "POST" });
      showNotice("Application withdrawn.");
      load();
    } catch (err) {
      showError(err, "Failed to withdraw application.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRespondOffer(offerId: string, decision: "accepted" | "declined", reason?: string) {
    if (busy) return;
    setBusy(offerId);
    try {
      await apiRequest(`/api/v1/offers/${offerId}/respond`, {
        method: "POST",
        body: JSON.stringify({ decision, reason: reason?.trim() || undefined }),
      });
      showNotice(decision === "accepted" ? "Offer accepted." : "Offer declined.");
      setDeclineOfferId(null);
      setDeclineReason("");
      load();
    } catch (err) {
      showError(err, "Failed to record offer response.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmitMockTest(test: StudentMockTest) {
    if (busy) return;
    setBusy(`mock-${test.id}`);
    try {
      const answers = test.questions.map((_, idx) => mockAnswers[idx] ?? -1);
      const res = await apiRequest<{
        data: {
          attempt: { score: number; maxScore: number; percentage: string; passed: boolean };
          questions_review: MockReviewItem[];
        };
      }>(`/api/v1/mock-tests/${test.id}/submit`, {
        method: "POST",
        body: JSON.stringify({ answers }),
      });
      setLastMockReview({
        testId: test.id,
        score: res.data.attempt.score,
        maxScore: res.data.attempt.maxScore,
        percentage: res.data.attempt.percentage,
        passed: res.data.attempt.passed,
        items: res.data.questions_review,
      });
      setActiveMockId(null);
      setMockAnswers({});
      showNotice(
        `Mock test submitted: ${res.data.attempt.score}/${res.data.attempt.maxScore} (${res.data.attempt.percentage}%).`
      );
      load();
    } catch (err) {
      showError(err, "Failed to submit mock test.");
    } finally {
      setBusy(null);
    }
  }

  const p = data?.profile;
  const radar = data?.radar ?? [];
  const offers = data?.offers ?? [];
  const appliedDrives = radar.filter((d) => d.application_id !== null);
  const eligibleCount = radar.filter((d) => d.is_eligible).length;
  const stageHistory = data?.stage_history ?? [];
  const schedules = data?.schedules ?? [];

  const filteredRadar = radar.filter((d) => {
    if (radarFilter === "eligible") return d.is_eligible;
    if (radarFilter === "applied") return Boolean(d.application_id);
    return true;
  });

  return (
    <WorkspaceLayout navItems={[{ label: "Student Portal", to: "/student", icon: <Compass className="w-4 h-4" /> }]}>
      <PageHeader
        title="Student Placement Portal"
        description={
          p ? `${p.roll_number} • ${p.department ?? p.branch ?? ""} • ${p.batch ?? ""}` : "Track eligibility, applications, and official offers."
        }
        actions={
          p && (
            <Badge tone={p.placement_status === "unplaced" ? "info" : "success"}>
              {formatLabel(p.placement_status)}
            </Badge>
          )
        }
      />

      <FeedbackBanners error={error} notice={notice} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Verified CGPA" value={p?.current_cgpa ?? "—"} hint={`${p?.active_backlogs ?? 0} active backlogs`} />
        <StatCard label="Eligible Open Drives" value={eligibleCount} />
        <StatCard label="Submitted Applications" value={appliedDrives.length} />
        <Card className="p-4">
          <div className="text-sm font-medium text-slate-500">Primary Resume (PDF)</div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <Badge tone={p?.primary_resume_file_id ? "success" : "warn"}>
              {p?.primary_resume_file_id ? "Ready" : "Required"}
            </Badge>
            <div className="flex items-center gap-3">
              {p?.primary_resume_file_id && (
                <button
                  type="button"
                  onClick={() => handleViewResume(p.primary_resume_file_id!)}
                  className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                >
                  View PDF
                </button>
              )}
              <label className="text-xs font-medium text-slate-900 hover:underline cursor-pointer">
                {busy === "upload" ? "Uploading..." : p?.primary_resume_file_id ? "Replace" : "Upload PDF"}
                <input
                  type="file"
                  accept="application/pdf"
                  disabled={busy !== null}
                  onChange={handleResumeUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </Card>
      </div>

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "radar", label: "Opportunity Radar", count: radar.length },
          { id: "applications", label: "Applications & Schedule", count: appliedDrives.length },
          { id: "mock-tests", label: "Mock Tests", count: mockTests.length },
          { id: "notices", label: "Announcements", count: announcements.length },
          { id: "offers", label: "Official Offers", count: offers.length },
        ]}
      />

      {tab === "radar" && (
        <Card className="overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Campus Drives</h2>
            <div className="flex items-center gap-1.5">
              {(["all", "eligible", "applied"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setRadarFilter(f)}
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
                    radarFilter === f ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {formatLabel(f)}
                </button>
              ))}
            </div>
          </div>

          {filteredRadar.length === 0 ? (
            <EmptyState
              title="No matching placement drives"
              description="Published campus drives matching this view will appear here once your Placement Cell opens registrations."
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredRadar.map((d) => {
                const expanded = expandedDriveId === d.drive_id;
                return (
                  <div key={d.drive_id} className="p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="font-medium text-slate-900">
                          {d.company_name} &mdash; {d.title}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {formatLabel(d.job_type)} &bull; {formatLabel(d.work_mode)}
                          {d.location ? ` • ${d.location}` : ""}
                          {d.ctc_max ? ` • CTC ${formatInr(d.ctc_max)}` : ""}
                          {d.stipend_monthly ? ` • Stipend ${formatInr(d.stipend_monthly)}/mo` : ""}
                          {d.drive_date ? ` • Drive ${formatDateTime(d.drive_date)}` : ""}
                          {d.registration_end_at ? ` • Closes ${formatDateTime(d.registration_end_at)}` : ""}
                        </div>
                        {d.required_skills && d.required_skills.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {d.required_skills.map((sk) => (
                              <Badge key={sk} tone="neutral">
                                {sk}
                              </Badge>
                            ))}
                          </div>
                        )}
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
                            {formatLabel(d.application_status)}
                          </Badge>
                        )}

                        {d.current_stage_name && <Badge tone="neutral">{d.current_stage_name}</Badge>}

                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setExpandedDriveId(expanded ? null : d.drive_id)}
                        >
                          {expanded ? "Hide JD" : "View JD"}
                        </Button>

                        {!d.application_id &&
                          d.is_eligible &&
                          d.drive_status === "registration_open" &&
                          ((d.form_schema?.length ?? 0) > 0 || d.external_form_url || d.requires_external_confirmation ? (
                            <Link to={`/apply/${d.drive_id}`}>
                              <Button type="button">Fill Form &amp; Apply</Button>
                            </Link>
                          ) : (
                            <Button type="button" disabled={busy !== null} onClick={() => handleApply(d.drive_id)}>
                              {busy === d.drive_id ? "Applying..." : "Apply"}
                            </Button>
                          ))}

                        {d.application_id &&
                          d.application_status !== "withdrawn" &&
                          (d.external_form_url || d.requires_external_confirmation) &&
                          !d.external_confirmed_at && (
                            <Link to={`/apply/${d.drive_id}`}>
                              <Button type="button" variant="secondary">
                                Confirm Company Form
                              </Button>
                            </Link>
                          )}

                        {d.application_id &&
                          d.external_confirmed_at && (
                            <Badge tone="success">Company Form Confirmed</Badge>
                          )}

                        {d.application_id &&
                          d.application_status !== "withdrawn" &&
                          d.allow_withdrawal &&
                          d.drive_status === "registration_open" && (
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={busy !== null}
                              onClick={() => handleWithdraw(d.application_id!)}
                            >
                              {busy === d.application_id ? "Withdrawing..." : "Withdraw"}
                            </Button>
                          )}
                      </div>
                    </div>

                    {expanded && (
                      <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-2">
                        {d.compensation_details && (
                          <div>
                            <span className="font-semibold text-slate-900">Compensation &amp; Terms: </span>
                            {d.compensation_details}
                          </div>
                        )}
                        {d.jd_markdown ? (
                          <div className="whitespace-pre-wrap">{d.jd_markdown}</div>
                        ) : (
                          <div className="text-slate-500">No detailed job description attached yet.</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {tab === "applications" && (
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Upcoming Interviews &amp; Assessments ({schedules.length})</h2>
            </div>
            {schedules.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">No interview or assessment slots assigned yet.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {schedules.map(({ schedule: s, companyName, driveTitle }) => (
                  <div key={s.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-slate-900">
                        {companyName} &mdash; {s.title} ({driveTitle})
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {formatLabel(s.slotType)} &bull; {formatDateTime(s.scheduledStart)} &bull; {formatLabel(s.mode)}
                        {s.locationOrLink ? ` (${s.locationOrLink})` : ""}
                        {s.interviewerName ? ` • ${s.interviewerName}` : ""}
                      </div>
                    </div>
                    <Badge tone={s.status === "completed" ? "success" : s.status === "cancelled" ? "danger" : "info"}>
                      {formatLabel(s.status)}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="overflow-hidden">
            {appliedDrives.length === 0 ? (
              <EmptyState title="No applications submitted yet" description="Apply to an eligible open drive on the Opportunity Radar tab to track recruitment stages here." />
            ) : (
              <div className="divide-y divide-slate-100">
                {appliedDrives.map((d) => {
                  const logs = stageHistory.filter((h) => h.applicationId === d.application_id);
                  return (
                    <div key={d.drive_id} className="p-4 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="font-medium text-slate-900">
                            {d.company_name} &mdash; {d.title}
                          </div>
                          <div className="text-xs text-slate-500">
                            Current Stage: {d.current_stage_name ?? "Registered"}
                          </div>
                        </div>
                        <Badge tone={d.application_status === "selected" ? "success" : d.application_status === "rejected" ? "danger" : "info"}>
                          {formatLabel(d.application_status)}
                        </Badge>
                      </div>
                      {logs.length > 0 && (
                        <div className="bg-slate-50 rounded-md p-3 border border-slate-200 space-y-1.5">
                          <div className="text-xs font-medium text-slate-600">Stage History</div>
                          {logs.map((l) => (
                            <div key={l.id} className="text-xs text-slate-700 flex flex-wrap justify-between gap-2">
                              <span>
                                <span className="font-medium">{l.stageName}</span> &bull; {formatLabel(l.outcome)}
                                {l.remarks ? ` — ${l.remarks}` : ""}
                              </span>
                              <span className="text-slate-400">{formatDateTime(l.createdAt)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "mock-tests" && (
        <div className="space-y-4">
          {lastMockReview && (
            <Card className="p-5 border-blue-200 bg-blue-50/40 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-slate-900">
                  Latest Result: {lastMockReview.score}/{lastMockReview.maxScore} ({lastMockReview.percentage}%)
                </div>
                <Badge tone={lastMockReview.passed ? "success" : "warn"}>
                  {lastMockReview.passed ? "Passed" : "Keep Practicing"}
                </Badge>
              </div>
              <div className="space-y-2 text-xs">
                {lastMockReview.items.map((item, idx) => (
                  <div key={item.id} className="p-3 rounded bg-white border border-slate-200 space-y-1">
                    <div className="font-medium text-slate-900">
                      {idx + 1}. {item.prompt}
                    </div>
                    <div className={item.selected_index === item.correct_index ? "text-emerald-700" : "text-rose-700"}>
                      Your answer: {item.selected_index >= 0 ? item.options[item.selected_index] : "Unanswered"} &bull;{" "}
                      Correct: {item.options[item.correct_index]}
                    </div>
                    {item.explanation && <div className="text-slate-600">{item.explanation}</div>}
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Practice Mock Tests ({mockTests.length})</h2>
            </div>
            {mockTests.length === 0 ? (
              <EmptyState title="No mock tests published yet" description="TPO-published readiness assessments will appear here." />
            ) : (
              <div className="divide-y divide-slate-100">
                {mockTests.map((t) => {
                  const latest = t.my_attempts[0];
                  const isTaking = activeMockId === t.id;
                  return (
                    <div key={t.id} className="p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="font-medium text-slate-900">{t.title}</div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {formatLabel(t.topic)} &bull; {t.questionCount} questions &bull; {t.durationMinutes} min &bull;
                            Pass mark: {t.passingScorePct}%
                          </div>
                          {t.description && <div className="text-xs text-slate-600 mt-1">{t.description}</div>}
                        </div>
                        <div className="flex items-center gap-2">
                          {latest && (
                            <Badge tone={latest.passed ? "success" : "warn"}>
                              Last: {latest.score}/{latest.maxScore} ({latest.percentage}%)
                            </Badge>
                          )}
                          <Button
                            type="button"
                            variant={isTaking ? "secondary" : "primary"}
                            onClick={() => {
                              setMockAnswers({});
                              setActiveMockId(isTaking ? null : t.id);
                            }}
                          >
                            {isTaking ? "Cancel" : latest ? "Retake Test" : "Start Mock Test"}
                          </Button>
                        </div>
                      </div>

                      {isTaking && (
                        <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-4">
                          {t.questions.map((q, qIdx) => (
                            <div key={q.id} className="space-y-2">
                              <div className="text-sm font-medium text-slate-900">
                                {qIdx + 1}. {q.prompt}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {q.options.map((opt, optIdx) => (
                                  <label
                                    key={optIdx}
                                    className={`flex items-center gap-2 p-2.5 rounded border text-xs cursor-pointer ${
                                      mockAnswers[qIdx] === optIdx
                                        ? "border-slate-900 bg-white font-medium"
                                        : "border-slate-200 bg-white/70"
                                    }`}
                                  >
                                    <input
                                      type="radio"
                                      name={`q-${t.id}-${qIdx}`}
                                      checked={mockAnswers[qIdx] === optIdx}
                                      onChange={() => setMockAnswers((prev) => ({ ...prev, [qIdx]: optIdx }))}
                                    />
                                    <span>{opt}</span>
                                  </label>
                                ))}
                              </div>
                            </div>
                          ))}
                          <Button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => handleSubmitMockTest(t)}
                          >
                            {busy === `mock-${t.id}` ? "Grading..." : "Submit Mock Test"}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "notices" && (
        <Card className="overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Placement Cell Announcements ({announcements.length})</h2>
          </div>
          {announcements.length === 0 ? (
            <EmptyState title="No announcements yet" description="Drive announcements, mock test alerts, and deadlines appear here." />
          ) : (
            <div className="divide-y divide-slate-100">
              {announcements.map((a) => (
                <div key={a.id} className="p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-900">{a.title}</span>
                    {a.isPinned && <Badge tone="warn">Pinned</Badge>}
                    <Badge tone="info">{formatLabel(a.category)}</Badge>
                  </div>
                  <div className="text-xs text-slate-500">
                    {a.authorName} &bull; {formatDateTime(a.createdAt)}
                  </div>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap">{a.body}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === "offers" && (
        <Card className="overflow-hidden">
          {offers.length === 0 ? (
            <EmptyState
              title="No official offers yet"
              description="Official job offers confirmed and released by your Training & Placement Officer will appear here."
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {offers.map(({ offer, companyName, driveTitle }) => (
                <div key={offer.id} className="p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="font-medium text-slate-900">
                        {companyName} &mdash; {driveTitle}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {formatLabel(offer.offerType)}
                        {offer.ctcAmount ? ` • CTC ${formatInr(offer.ctcAmount)}` : ""}
                        {offer.stipendAmount ? ` • Stipend ${formatInr(offer.stipendAmount)}/mo` : ""}
                        {offer.joiningDate ? ` • Joining ${formatDate(offer.joiningDate)}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={offer.status === "accepted" ? "success" : offer.status === "declined" ? "danger" : "info"}
                      >
                        {formatLabel(offer.status)}
                      </Badge>
                      {(offer.status === "released_to_student" || offer.status === "released") && (
                        <>
                          <Button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => handleRespondOffer(offer.id, "accepted")}
                          >
                            {busy === offer.id ? "Saving..." : "Accept Offer"}
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            disabled={busy !== null}
                            onClick={() => {
                              setDeclineOfferId(offer.id);
                              setDeclineReason("");
                            }}
                          >
                            Decline
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  {declineOfferId === offer.id && (
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-3 flex flex-col sm:flex-row sm:items-center gap-2">
                      <Input
                        value={declineReason}
                        onChange={(e) => setDeclineReason(e.target.value)}
                        placeholder="Optional reason for declining offer"
                      />
                      <div className="flex gap-2">
                        <Button
                          variant="danger"
                          disabled={busy !== null}
                          onClick={() => handleRespondOffer(offer.id, "declined", declineReason)}
                        >
                          Confirm Decline
                        </Button>
                        <Button variant="secondary" onClick={() => setDeclineOfferId(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </WorkspaceLayout>
  );
}
