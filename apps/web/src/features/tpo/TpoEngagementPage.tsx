import { Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FeedbackBanners,
  FieldLabel,
  Input,
  LoadingCard,
  PageHeader,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { formatDateTime, formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  category: string;
  audience: string;
  isPinned: boolean;
  authorName: string;
  departmentName: string | null;
  batchLabel: string | null;
  driveTitle: string | null;
  createdAt: string;
  telemetry?: {
    read_count: number;
    acknowledged_count: number;
  };
}

interface AnnouncementTelemetryDetail {
  announcement_id: string;
  read_count: number;
  acknowledged_count: number;
  readers: Array<{
    user_id: string;
    full_name: string;
    email: string;
    roll_number: string | null;
    read_at: string;
    acknowledged_at: string | null;
  }>;
}

interface MockTestRow {
  id: string;
  title: string;
  description: string | null;
  topic: string;
  durationMinutes: number;
  passingScorePct: number;
  scheduledFor: string | null;
  status: "draft" | "published" | "archived";
  departmentName: string | null;
  batchLabel: string | null;
  questionCount: number;
  attempt_count: number;
  pass_count: number;
  avg_percentage: number;
  createdAt: string;
}

interface AttemptRow {
  attempt: {
    id: string;
    score: number;
    maxScore: number;
    percentage: string;
    passed: boolean;
    submittedAt: string;
  };
  rollNumber: string;
  fullName: string;
  email: string;
}

interface OrgOpt {
  id: string;
  code?: string;
  name?: string;
  label?: string;
  title?: string;
}

interface QuestionDraft {
  prompt: string;
  options: string[];
  correct_index: number;
  explanation: string;
}

export function TpoEngagementPage() {
  const [tab, setTab] = useState<"mock-tests" | "announcements">("mock-tests");
  const [mockTests, setMockTests] = useState<MockTestRow[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [departments, setDepartments] = useState<OrgOpt[]>([]);
  const [batches, setBatches] = useState<OrgOpt[]>([]);
  const [drives, setDrives] = useState<OrgOpt[]>([]);

  const [inspectTestId, setInspectTestId] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const [telemetryDetail, setTelemetryDetail] = useState<AnnouncementTelemetryDetail | null>(null);

  const [testTitle, setTestTitle] = useState("");
  const [testTopic, setTestTopic] = useState("aptitude");
  const [testDuration, setTestDuration] = useState("30");
  const [testPassPct, setTestPassPct] = useState("60");
  const [testDeptId, setTestDeptId] = useState("");
  const [testBatchId, setTestBatchId] = useState("");
  const [testSchedule, setTestSchedule] = useState("");
  const [testDesc, setTestDesc] = useState("");
  const [questions, setQuestions] = useState<QuestionDraft[]>([
    {
      prompt: "",
      options: ["", "", "", ""],
      correct_index: 0,
      explanation: "",
    },
  ]);

  const [annTitle, setAnnTitle] = useState("");
  const [annBody, setAnnBody] = useState("");
  const [annCategory, setAnnCategory] = useState("general");
  const [annAudience, setAnnAudience] = useState("all_students");
  const [annDeptId, setAnnDeptId] = useState("");
  const [annBatchId, setAnnBatchId] = useState("");
  const [annDriveId, setAnnDriveId] = useState("");
  const [annPinned, setAnnPinned] = useState(false);

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiRequest<{ data: MockTestRow[] }>("/api/v1/mock-tests"),
      apiRequest<{ data: AnnouncementRow[] }>("/api/v1/announcements"),
      apiRequest<{ data: OrgOpt[] }>("/api/v1/org/departments"),
      apiRequest<{ data: OrgOpt[] }>("/api/v1/org/batches"),
      apiRequest<{ data: OrgOpt[] }>("/api/v1/drives"),
    ])
      .then(([mt, ann, d, b, dr]) => {
        setMockTests(mt.data);
        setAnnouncements(ann.data);
        setDepartments(d.data);
        setBatches(b.data);
        setDrives(dr.data);
      })
      .catch((err) => showError(err, "Failed to load mock tests & announcements."))
      .finally(() => setLoading(false));
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleInspectAttempts(testId: string) {
    if (inspectTestId === testId) {
      setInspectTestId(null);
      setAttempts([]);
      return;
    }
    try {
      const res = await apiRequest<{ data: AttemptRow[] }>(`/api/v1/mock-tests/${testId}/attempts`);
      setInspectTestId(testId);
      setAttempts(res.data);
    } catch (err) {
      showError(err, "Failed to load mock test attempts.");
    }
  }

  function updateQuestion(idx: number, patch: Partial<QuestionDraft>) {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  }

  function updateOption(qIdx: number, optIdx: number, value: string) {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === qIdx ? { ...q, options: q.options.map((o, j) => (j === optIdx ? value : o)) } : q
      )
    );
  }

  async function handleCreateMockTest(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("create-test");
    try {
      const cleanedQuestions = questions.map((q) => {
        const nonEmptyOpts = q.options.map((o) => o.trim()).filter(Boolean);
        return {
          prompt: q.prompt.trim(),
          options: nonEmptyOpts,
          correct_index: Math.min(q.correct_index, Math.max(0, nonEmptyOpts.length - 1)),
          explanation: q.explanation.trim() || undefined,
        };
      });

      await apiRequest("/api/v1/mock-tests", {
        method: "POST",
        body: JSON.stringify({
          title: testTitle.trim(),
          description: testDesc.trim() || undefined,
          topic: testTopic,
          duration_minutes: Number(testDuration) || 30,
          passing_score_pct: Number(testPassPct) || 60,
          target_department_id: testDeptId || undefined,
          target_batch_id: testBatchId || undefined,
          scheduled_for: testSchedule || undefined,
          status: "published",
          questions: cleanedQuestions,
        }),
      });
      setTestTitle("");
      setTestDesc("");
      setTestSchedule("");
      setQuestions([{ prompt: "", options: ["", "", "", ""], correct_index: 0, explanation: "" }]);
      showNotice("Mock test published to selected student cohort.");
      load();
    } catch (err) {
      showError(err, "Failed to create mock test.");
    } finally {
      setBusy(null);
    }
  }

  async function handleToggleTestStatus(testId: string, nextStatus: "draft" | "published" | "archived") {
    if (busy) return;
    setBusy(`status-${testId}`);
    try {
      await apiRequest(`/api/v1/mock-tests/${testId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      showNotice(`Mock test marked as ${nextStatus}.`);
      load();
    } catch (err) {
      showError(err, "Failed to update mock test status.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCreateAnnouncement(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("create-ann");
    try {
      await apiRequest("/api/v1/announcements", {
        method: "POST",
        body: JSON.stringify({
          title: annTitle.trim(),
          body: annBody.trim(),
          category: annCategory,
          audience: annAudience,
          target_department_id: annAudience === "department" && annDeptId ? annDeptId : undefined,
          target_batch_id: annAudience === "batch" && annBatchId ? annBatchId : undefined,
          target_drive_id: annDriveId || undefined,
          is_pinned: annPinned,
        }),
      });
      setAnnTitle("");
      setAnnBody("");
      setAnnPinned(false);
      showNotice("Announcement published cleanly.");
      load();
    } catch (err) {
      showError(err, "Failed to publish announcement.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteAnnouncement(id: string) {
    if (busy) return;
    setBusy(`del-ann-${id}`);
    try {
      await apiRequest(`/api/v1/announcements/${id}`, { method: "DELETE" });
      showNotice("Announcement removed.");
      load();
    } catch (err) {
      showError(err, "Failed to remove announcement.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Mock Tests & Announcements"
        description="Publish practice aptitude/coding/technical mock tests and target institutional announcements to students."
      />

      <FeedbackBanners error={error} notice={notice} />

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "mock-tests", label: "Mock Tests", count: mockTests.length },
          { id: "announcements", label: "Announcements", count: announcements.length },
        ]}
      />

      {tab === "mock-tests" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <Card className="xl:col-span-5 p-5">
            <h2 className="text-base font-semibold text-slate-900 mb-3">Create Mock Test</h2>
            <form onSubmit={handleCreateMockTest} className="space-y-3.5">
              <div>
                <FieldLabel>Test Title</FieldLabel>
                <Input
                  required
                  value={testTitle}
                  onChange={(e) => setTestTitle(e.target.value)}
                  placeholder="Aptitude & DSA Readiness Mock #1"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <FieldLabel>Topic</FieldLabel>
                  <select
                    value={testTopic}
                    onChange={(e) => setTestTopic(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
                  >
                    <option value="aptitude">Aptitude</option>
                    <option value="coding">Coding</option>
                    <option value="technical">Technical</option>
                    <option value="verbal">Verbal</option>
                    <option value="company_specific">Company Prep</option>
                  </select>
                </div>
                <div>
                  <FieldLabel>Duration (min)</FieldLabel>
                  <Input
                    type="number"
                    min="5"
                    max="180"
                    value={testDuration}
                    onChange={(e) => setTestDuration(e.target.value)}
                  />
                </div>
                <div>
                  <FieldLabel>Pass Score %</FieldLabel>
                  <Input
                    type="number"
                    min="1"
                    max="100"
                    value={testPassPct}
                    onChange={(e) => setTestPassPct(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <FieldLabel>Department (optional)</FieldLabel>
                  <select
                    value={testDeptId}
                    onChange={(e) => setTestDeptId(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
                  >
                    <option value="">All Departments</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <FieldLabel>Batch (optional)</FieldLabel>
                  <select
                    value={testBatchId}
                    onChange={(e) => setTestBatchId(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
                  >
                    <option value="">All Batches</option>
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <FieldLabel>Scheduled Date/Time (optional)</FieldLabel>
                  <Input type="datetime-local" value={testSchedule} onChange={(e) => setTestSchedule(e.target.value)} />
                </div>
                <div>
                  <FieldLabel>Brief Instructions</FieldLabel>
                  <Input
                    value={testDesc}
                    onChange={(e) => setTestDesc(e.target.value)}
                    placeholder="Covers arrays, SQL, probability..."
                  />
                </div>
              </div>

              <div className="border-t border-slate-200 pt-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Questions ({questions.length})
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      setQuestions((prev) => [
                        ...prev,
                        { prompt: "", options: ["", "", "", ""], correct_index: 0, explanation: "" },
                      ])
                    }
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Question
                  </Button>
                </div>

                {questions.map((q, qIdx) => (
                  <div key={qIdx} className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-700">Question {qIdx + 1}</span>
                      {questions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setQuestions((prev) => prev.filter((_, i) => i !== qIdx))}
                          className="text-xs text-rose-600 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <Input
                      required
                      value={q.prompt}
                      onChange={(e) => updateQuestion(qIdx, { prompt: e.target.value })}
                      placeholder="Enter MCQ question prompt..."
                    />
                    <div className="grid grid-cols-2 gap-2">
                      {q.options.map((opt, optIdx) => (
                        <div key={optIdx} className="flex items-center gap-1.5">
                          <input
                            type="radio"
                            name={`correct-${qIdx}`}
                            checked={q.correct_index === optIdx}
                            onChange={() => updateQuestion(qIdx, { correct_index: optIdx })}
                            title="Mark as correct option"
                          />
                          <Input
                            required={optIdx < 2}
                            value={opt}
                            onChange={(e) => updateOption(qIdx, optIdx, e.target.value)}
                            placeholder={`Option ${optIdx + 1}`}
                          />
                        </div>
                      ))}
                    </div>
                    <Input
                      value={q.explanation}
                      onChange={(e) => updateQuestion(qIdx, { explanation: e.target.value })}
                      placeholder="Answer explanation (shown after submit, optional)"
                    />
                  </div>
                ))}
              </div>

              <Button type="submit" disabled={busy !== null} className="w-full">
                {busy === "create-test" ? "Publishing Mock Test..." : "Publish Mock Test"}
              </Button>
            </form>
          </Card>

          <Card className="xl:col-span-7 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Published &amp; Draft Mock Tests ({mockTests.length})</h2>
            </div>
            {loading && mockTests.length === 0 ? (
              <div className="p-4">
                <LoadingCard label="Loading mock tests..." rows={3} />
              </div>
            ) : mockTests.length === 0 ? (
              <EmptyState title="No mock tests created yet" description="Create your first aptitude or technical mock test on the left." />
            ) : (
              <div className="divide-y divide-slate-100">
                {mockTests.map((t) => (
                  <div key={t.id} className="p-4 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-slate-900">{t.title}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {formatLabel(t.topic)} &bull; {t.questionCount} Qs &bull; {t.durationMinutes} min &bull; Pass:{" "}
                          {t.passingScorePct}%
                          {t.departmentName ? ` • ${t.departmentName}` : " • All Depts"}
                          {t.batchLabel ? ` • ${t.batchLabel}` : ""}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={t.status === "published" ? "success" : "neutral"}>{formatLabel(t.status)}</Badge>
                        <Button variant="secondary" onClick={() => handleInspectAttempts(t.id)}>
                          {inspectTestId === t.id ? "Hide Attempts" : `Attempts (${t.attempt_count})`}
                        </Button>
                        {t.status !== "published" ? (
                          <Button variant="secondary" onClick={() => handleToggleTestStatus(t.id, "published")}>
                            Publish
                          </Button>
                        ) : (
                          <Button variant="secondary" onClick={() => handleToggleTestStatus(t.id, "archived")}>
                            Archive
                          </Button>
                        )}
                      </div>
                    </div>

                    {t.attempt_count > 0 && (
                      <div className="text-xs text-slate-600">
                        Average Score: <span className="font-semibold text-slate-900">{t.avg_percentage}%</span> &bull;{" "}
                        {t.pass_count}/{t.attempt_count} passed
                      </div>
                    )}

                    {inspectTestId === t.id && (
                      <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                        {attempts.length === 0 ? (
                          <div className="text-xs text-slate-500">No students have attempted this mock test yet.</div>
                        ) : (
                          <div className="space-y-1.5 text-xs">
                            {attempts.map((a) => (
                              <div key={a.attempt.id} className="flex items-center justify-between">
                                <span>
                                  <span className="font-mono text-slate-500 mr-2">{a.rollNumber}</span>
                                  <span className="font-medium text-slate-900">{a.fullName}</span>
                                </span>
                                <span className="flex items-center gap-2">
                                  <span className="tabular-nums font-medium">
                                    {a.attempt.score}/{a.attempt.maxScore} ({a.attempt.percentage}%)
                                  </span>
                                  <Badge tone={a.attempt.passed ? "success" : "warn"}>
                                    {a.attempt.passed ? "Passed" : "Needs Prep"}
                                  </Badge>
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "announcements" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-5 p-5">
            <h2 className="text-base font-semibold text-slate-900 mb-3">Publish Announcement</h2>
            <form onSubmit={handleCreateAnnouncement} className="space-y-3.5">
              <div>
                <FieldLabel>Title</FieldLabel>
                <Input
                  required
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="Resume Verification & Drive Prep Deadline"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Category</FieldLabel>
                  <select
                    value={annCategory}
                    onChange={(e) => setAnnCategory(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="general">General Notice</option>
                    <option value="drive">Drive Update</option>
                    <option value="mock_test">Mock Test</option>
                    <option value="deadline">Deadline Alert</option>
                    <option value="result">Results / Shortlist</option>
                  </select>
                </div>
                <div>
                  <FieldLabel>Audience</FieldLabel>
                  <select
                    value={annAudience}
                    onChange={(e) => setAnnAudience(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="all_students">All Students</option>
                    <option value="department">Specific Department</option>
                    <option value="batch">Specific Batch</option>
                    <option value="drive_applicants">Drive Applicants Only</option>
                    <option value="staff">Placement Staff Only</option>
                  </select>
                </div>
              </div>

              {annAudience === "department" && (
                <div>
                  <FieldLabel>Target Department</FieldLabel>
                  <select
                    required
                    value={annDeptId}
                    onChange={(e) => setAnnDeptId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="">Select department...</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {annAudience === "batch" && (
                <div>
                  <FieldLabel>Target Batch</FieldLabel>
                  <select
                    required
                    value={annBatchId}
                    onChange={(e) => setAnnBatchId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="">Select batch...</option>
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <FieldLabel>Related Drive (optional)</FieldLabel>
                <select
                  value={annDriveId}
                  onChange={(e) => setAnnDriveId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                >
                  <option value="">None / General</option>
                  {drives.map((dr) => (
                    <option key={dr.id} value={dr.id}>
                      {dr.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <FieldLabel>Message</FieldLabel>
                <textarea
                  required
                  rows={4}
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  placeholder="Provide instructions, venue, timings, or action items..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input type="checkbox" checked={annPinned} onChange={(e) => setAnnPinned(e.target.checked)} />
                Pin this announcement at top of Student &amp; Staff notices
              </label>

              <Button type="submit" disabled={busy !== null} className="w-full">
                {busy === "create-ann" ? "Publishing..." : "Publish Announcement"}
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-7 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Recent Announcements ({announcements.length})</h2>
            </div>
            {announcements.length === 0 ? (
              <EmptyState title="No announcements yet" description="Post drive notices, deadlines, and preparation announcements." />
            ) : (
              <div className="divide-y divide-slate-100">
                {announcements.map((a) => (
                  <div key={a.id} className="p-4 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-900">{a.title}</span>
                          {a.isPinned && <Badge tone="warn">Pinned</Badge>}
                          <Badge tone="info">{formatLabel(a.category)}</Badge>
                          <Badge tone="neutral">{formatLabel(a.audience)}</Badge>
                          <Badge tone="neutral">Read {a.telemetry?.read_count ?? 0}</Badge>
                          <Badge tone="success">Ack {a.telemetry?.acknowledged_count ?? 0}</Badge>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          By {a.authorName} &bull; {formatDateTime(a.createdAt)}
                          {a.departmentName ? ` • Dept: ${a.departmentName}` : ""}
                          {a.batchLabel ? ` • Batch: ${a.batchLabel}` : ""}
                          {a.driveTitle ? ` • Drive: ${a.driveTitle}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            if (telemetryDetail?.announcement_id === a.id) {
                              setTelemetryDetail(null);
                              return;
                            }
                            try {
                              const res = await apiRequest<{ data: AnnouncementTelemetryDetail }>(
                                `/api/v1/announcements/${a.id}/telemetry`
                              );
                              setTelemetryDetail(res.data);
                            } catch (err) {
                              showError(err, "Failed to load read/ack telemetry.");
                            }
                          }}
                          className="px-2 py-1 rounded text-xs font-medium text-blue-900 hover:bg-blue-50 cursor-pointer"
                        >
                          {telemetryDetail?.announcement_id === a.id ? "Hide Telemetry" : "Telemetry"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteAnnouncement(a.id)}
                          className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Delete announcement"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <p className="text-sm text-slate-700 whitespace-pre-wrap">{a.body}</p>
                    {telemetryDetail?.announcement_id === a.id && (
                      <div className="mt-2 p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                        <div className="font-semibold text-slate-800">
                          Read &amp; Acknowledgement Telemetry ({telemetryDetail.read_count} read,{" "}
                          {telemetryDetail.acknowledged_count} acknowledged)
                        </div>
                        {telemetryDetail.readers.length === 0 ? (
                          <div className="text-slate-500">No students have opened this announcement yet.</div>
                        ) : (
                          <div className="divide-y divide-slate-200 max-h-40 overflow-y-auto">
                            {telemetryDetail.readers.map((r) => (
                              <div key={r.user_id} className="py-1.5 flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 sm:gap-2">
                                <span>
                                  {r.roll_number ? `${r.roll_number} — ` : ""}
                                  {r.full_name} ({r.email})
                                </span>
                                <span className="text-slate-500 shrink-0">
                                  {r.acknowledged_at
                                    ? `Ack ${formatDateTime(r.acknowledged_at)}`
                                    : `Read ${formatDateTime(r.read_at)}`}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </WorkspaceLayout>
  );
}
