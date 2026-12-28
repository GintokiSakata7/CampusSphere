import { ArrowLeft, BellRing, Check, ClipboardList, Eye, FileText, FileUp, Pencil, Plus, Trash2, Users } from "lucide-react";
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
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
import { apiRequest, apiRequestCached, peekCachedApiResponse } from "../../lib/api.js";
import { formatDateTime, formatLabel } from "../../lib/format.js";
import { extractTextFromPdfBytes, parseMockTestFromText } from "../../lib/pdf-questions.js";
import { TPO_NAV } from "./tpo-nav.js";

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

interface MockTestQuestion {
  id: string;
  prompt: string;
  options: string[];
  correct_index: number;
  explanation?: string;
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
  questions?: MockTestQuestion[];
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
  const cachedTests = peekCachedApiResponse<{ data: MockTestRow[] }>("/api/v1/mock-tests")?.data.data;
  const cachedAnns = peekCachedApiResponse<{ data: AnnouncementRow[] }>("/api/v1/announcements")?.data.data;
  const cachedDepts = peekCachedApiResponse<{ data: OrgOpt[] }>("/api/v1/org/departments")?.data.data;
  const cachedBatches = peekCachedApiResponse<{ data: OrgOpt[] }>("/api/v1/org/batches")?.data.data;
  const cachedDrives = peekCachedApiResponse<{ data: OrgOpt[] }>("/api/v1/drives")?.data.data;

  const [tab, setTab] = useState<"mock-tests" | "announcements">("mock-tests");
  const [activeView, setActiveView] = useState<"directory" | "create-test" | "create-announcement" | "view-questions">("directory");
  const [mockTests, setMockTests] = useState<MockTestRow[]>(() => (Array.isArray(cachedTests) ? cachedTests : []));
  const [announcements, setAnnouncements] = useState<AnnouncementRow[]>(() => (Array.isArray(cachedAnns) ? cachedAnns : []));
  const [loading, setLoading] = useState(() => !cachedTests && !cachedAnns);
  const [departments, setDepartments] = useState<OrgOpt[]>(() => (Array.isArray(cachedDepts) ? cachedDepts : []));
  const [batches, setBatches] = useState<OrgOpt[]>(() => (Array.isArray(cachedBatches) ? cachedBatches : []));
  const [drives, setDrives] = useState<OrgOpt[]>(() => (Array.isArray(cachedDrives) ? cachedDrives : []));

  const [inspectTestId, setInspectTestId] = useState<string | null>(null);
  const [viewQuestionsTestId, setViewQuestionsTestId] = useState<string | null>(null);
  const [editingSavedIdx, setEditingSavedIdx] = useState<number | null>(null);
  const [savedQuestionDraft, setSavedQuestionDraft] = useState<QuestionDraft>({
    prompt: "",
    options: ["", "", "", ""],
    correct_index: 0,
    explanation: "",
  });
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
  const [editingQuestionIdx, setEditingQuestionIdx] = useState<number | null>(0);
  const [showPasteImport, setShowPasteImport] = useState(false);
  const [pasteImportText, setPasteImportText] = useState("");
  const [pdfImportSummary, setPdfImportSummary] = useState<string | null>(null);

  const [annTitle, setAnnTitle] = useState("");
  const [annBody, setAnnBody] = useState("");
  const [annCategory, setAnnCategory] = useState("general");
  const [annAudience, setAnnAudience] = useState("all_students");
  const [annDeptId, setAnnDeptId] = useState("");
  const [annBatchId, setAnnBatchId] = useState("");
  const [annDriveId, setAnnDriveId] = useState("");
  const [annPinned, setAnnPinned] = useState(false);

  const { error, notice, busy, setBusy, showError, showNotice, clear } = useActionFeedback();

  const load = useCallback(() => {
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/mock-tests"));
    setLoading(!hasCached);
    Promise.all([
      apiRequestCached<{ data: MockTestRow[] }>("/api/v1/mock-tests", undefined, { silent: hasCached }),
      apiRequestCached<{ data: AnnouncementRow[] }>("/api/v1/announcements", undefined, { silent: hasCached }),
      apiRequestCached<{ data: OrgOpt[] }>("/api/v1/org/departments", undefined, { silent: hasCached }),
      apiRequestCached<{ data: OrgOpt[] }>("/api/v1/org/batches", undefined, { silent: hasCached }),
      apiRequestCached<{ data: OrgOpt[] }>("/api/v1/drives", undefined, { silent: hasCached }),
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

  function applyStructuredText(rawText: string, sourceFilename?: string): boolean {
    const parsed = parseMockTestFromText(rawText, sourceFilename);
    if (parsed.questions.length === 0) {
      setPasteImportText(rawText);
      setShowPasteImport(true);
      showError(
        new Error("No structured MCQ questions detected."),
        rawText.trim()
          ? "Could not auto-detect MCQ options (A/B/C/D). Review the extracted text below or format as Q1, A) ... B) ... Answer: B."
          : "No readable text found in this PDF (it may be a scanned image PDF). You can paste text or add questions manually below."
      );
      return false;
    }

    if (!testTitle.trim() && parsed.suggestedTitle) setTestTitle(parsed.suggestedTitle);
    if (parsed.suggestedTopic) setTestTopic(parsed.suggestedTopic);
    if (parsed.suggestedDurationMinutes) setTestDuration(String(parsed.suggestedDurationMinutes));
    if (parsed.suggestedPassScorePct) setTestPassPct(String(parsed.suggestedPassScorePct));

    const hasExistingDrafts = questions.some(
      (q) => q.prompt.trim().length > 0 || q.options.some((opt) => opt.trim().length > 0)
    );
    const nextQuestions = hasExistingDrafts ? [...questions, ...parsed.questions] : parsed.questions;
    setQuestions(nextQuestions);
    setEditingQuestionIdx(null);
    setShowPasteImport(false);
    const summaryLabel = `${parsed.questions.length} ${parsed.questions.length === 1 ? "question" : "questions"} imported${sourceFilename ? ` from ${sourceFilename}` : ""}`;
    setPdfImportSummary(summaryLabel);
    showNotice(`${summaryLabel}. Review or edit any question below, then click Publish Mock Test.`);
    return true;
  }

  async function handleQuestionPdfUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || busy) return;
    clear();
    setBusy("import-pdf");
    try {
      const buffer = await file.arrayBuffer();
      const extractedText = await extractTextFromPdfBytes(new Uint8Array(buffer));
      applyStructuredText(extractedText, file.name);
    } catch (err) {
      showError(err, "Failed to read uploaded PDF file.");
    } finally {
      setBusy(null);
    }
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
      setPdfImportSummary(null);
      setPasteImportText("");
      setShowPasteImport(false);
      setQuestions([{ prompt: "", options: ["", "", "", ""], correct_index: 0, explanation: "" }]);
      setEditingQuestionIdx(0);
      setActiveView("directory");
      setTab("mock-tests");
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
      setActiveView("directory");
      setTab("announcements");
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

  function openViewQuestionsPage(testId: string) {
    clear();
    setViewQuestionsTestId(testId);
    setEditingSavedIdx(null);
    setActiveView("view-questions");
  }

  function startEditingSavedQuestion(qIdx: number, q: MockTestQuestion) {
    const paddedOptions = [...q.options];
    while (paddedOptions.length < 4) paddedOptions.push("");
    setSavedQuestionDraft({
      prompt: q.prompt,
      options: paddedOptions.slice(0, 4),
      correct_index: q.correct_index,
      explanation: q.explanation ?? "",
    });
    setEditingSavedIdx(qIdx);
  }

  async function handleSaveEditedQuestion(e: FormEvent, test: MockTestRow, qIdx: number) {
    e.preventDefault();
    if (busy) return;
    const nonEmptyOpts = savedQuestionDraft.options.map((o) => o.trim()).filter(Boolean);
    if (!savedQuestionDraft.prompt.trim() || nonEmptyOpts.length < 2) {
      showError(new Error("Invalid question"), "Provide a question prompt and at least two answer options.");
      return;
    }
    const existingQuestions = test.questions ?? [];
    const updatedQuestions = existingQuestions.map((item, idx) =>
      idx === qIdx
        ? {
            id: item.id,
            prompt: savedQuestionDraft.prompt.trim(),
            options: nonEmptyOpts,
            correct_index: Math.min(savedQuestionDraft.correct_index, Math.max(0, nonEmptyOpts.length - 1)),
            explanation: savedQuestionDraft.explanation.trim() || undefined,
          }
        : item
    );

    setBusy(`edit-q-${qIdx}`);
    try {
      await apiRequest(`/api/v1/mock-tests/${test.id}/questions`, {
        method: "PATCH",
        body: JSON.stringify({ questions: updatedQuestions }),
      });
      setMockTests((prev) =>
        prev.map((mt) => (mt.id === test.id ? { ...mt, questions: updatedQuestions, questionCount: updatedQuestions.length } : mt))
      );
      setEditingSavedIdx(null);
      showNotice(`Updated Question ${qIdx + 1}.`);
    } catch (err) {
      showError(
        err,
        "Could not save question edits: backend mock test update endpoint is not enabled yet."
      );
    } finally {
      setBusy(null);
    }
  }

  const viewedTest = viewQuestionsTestId ? mockTests.find((mt) => mt.id === viewQuestionsTestId) ?? null : null;

  if (activeView === "view-questions") {
    return (
      <WorkspaceLayout navItems={TPO_NAV}>
        <div className="max-w-4xl">
          <PageHeader
            title={viewedTest ? viewedTest.title : "Mock Test Questions"}
            description={
              viewedTest
                ? `${formatLabel(viewedTest.topic)} • ${viewedTest.questionCount} ${viewedTest.questionCount === 1 ? "Question" : "Questions"} • ${viewedTest.durationMinutes} min • Pass: ${viewedTest.passingScorePct}%`
                : "Inspect and manage questions added to this mock test."
            }
            actions={
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  clear();
                  setViewQuestionsTestId(null);
                  setEditingSavedIdx(null);
                  setActiveView("directory");
                }}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Mock Tests &amp; Notices
              </Button>
            }
          />

          <FeedbackBanners error={error} notice={notice} />

          <Card className="p-5 sm:p-6">
            {!viewedTest || !viewedTest.questions || viewedTest.questions.length === 0 ? (
              <EmptyState
                title="No questions found"
                description="This mock test does not have any saved questions yet."
              />
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[#04786E]">
                    Questions in {viewedTest.title} ({viewedTest.questions.length})
                  </span>
                  <Badge tone={viewedTest.status === "published" ? "success" : "neutral"}>
                    {formatLabel(viewedTest.status)}
                  </Badge>
                </div>

                {viewedTest.questions.map((q, qIdx) => {
                  const isEditing = editingSavedIdx === qIdx;
                  if (isEditing) {
                    return (
                      <form
                        key={q.id || qIdx}
                        onSubmit={(e) => handleSaveEditedQuestion(e, viewedTest, qIdx)}
                        className="p-4 rounded-xl bg-[#F6FAF8] border border-[#04786E]/35 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#0A2E2B]">Editing Question {qIdx + 1}</span>
                        </div>
                        <div>
                          <FieldLabel>Question Prompt</FieldLabel>
                          <Input
                            required
                            value={savedQuestionDraft.prompt}
                            onChange={(e) =>
                              setSavedQuestionDraft((prev) => ({ ...prev, prompt: e.target.value }))
                            }
                            placeholder="Enter MCQ question prompt..."
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {savedQuestionDraft.options.map((opt, optIdx) => (
                            <div key={optIdx} className="flex items-center gap-2">
                              <input
                                type="radio"
                                name={`edit-saved-correct-${qIdx}`}
                                checked={savedQuestionDraft.correct_index === optIdx}
                                onChange={() =>
                                  setSavedQuestionDraft((prev) => ({ ...prev, correct_index: optIdx }))
                                }
                                title="Mark as correct option"
                              />
                              <Input
                                required={optIdx < 2}
                                value={opt}
                                onChange={(e) =>
                                  setSavedQuestionDraft((prev) => ({
                                    ...prev,
                                    options: prev.options.map((o, j) => (j === optIdx ? e.target.value : o)),
                                  }))
                                }
                                placeholder={`Option ${optIdx + 1}`}
                              />
                            </div>
                          ))}
                        </div>
                        <div>
                          <FieldLabel>Explanation (optional)</FieldLabel>
                          <Input
                            value={savedQuestionDraft.explanation}
                            onChange={(e) =>
                              setSavedQuestionDraft((prev) => ({ ...prev, explanation: e.target.value }))
                            }
                            placeholder="Answer explanation shown after submission"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Button type="submit" disabled={busy !== null} className="px-3 py-1.5 sm:py-1.5 text-xs">
                            {busy === `edit-q-${qIdx}` ? "Saving..." : "Save Question"}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            className="px-3 py-1.5 sm:py-1.5 text-xs"
                            onClick={() => setEditingSavedIdx(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </form>
                    );
                  }

                  return (
                    <div key={q.id || qIdx} className="p-4 rounded-xl bg-white border border-slate-200 space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="text-sm font-semibold text-[#0A2E2B] min-w-0">
                          Q{qIdx + 1}. <span className="font-medium text-slate-900">{q.prompt}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => startEditingSavedQuestion(qIdx, q)}
                          title={`Edit Question ${qIdx + 1}`}
                          aria-label={`Edit Question ${qIdx + 1}`}
                          className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-500 hover:text-[#04786E] hover:border-teal-300 hover:bg-emerald-50/50 cursor-pointer shrink-0 transition"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        {q.options.map((opt, optIdx) => {
                          const isCorrect = optIdx === q.correct_index;
                          return (
                            <div
                              key={optIdx}
                              className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-2 ${
                                isCorrect
                                  ? "bg-emerald-50 border-emerald-200 text-[#0A2E2B] font-medium"
                                  : "bg-slate-50/70 border-slate-200 text-slate-600"
                              }`}
                            >
                              <span className="truncate">
                                <span className="font-semibold mr-1.5">{String.fromCharCode(65 + optIdx)}.</span>
                                {opt}
                              </span>
                              {isCorrect && <Check className="w-3.5 h-3.5 text-[#04786E] shrink-0" />}
                            </div>
                          );
                        })}
                      </div>
                      {q.explanation && (
                        <div className="text-xs text-slate-600 bg-[#F6FAF8] border border-emerald-950/10 rounded-md px-3 py-2">
                          <span className="font-medium text-[#0A2E2B]">Explanation:</span> {q.explanation}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </WorkspaceLayout>
    );
  }

  if (activeView === "create-test") {
    return (
      <WorkspaceLayout navItems={TPO_NAV}>
        <PageHeader
          title="Create Mock Test"
          description="Build a timed aptitude, coding, or technical assessment and publish it to students."
          actions={
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                clear();
                setActiveView("directory");
              }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Mock Tests &amp; Notices
            </Button>
          }
        />

        <FeedbackBanners error={error} notice={notice} />

        <Card className="p-5 sm:p-6 max-w-3xl">
          <form onSubmit={handleCreateMockTest} className="space-y-4">
            <div className="p-4 rounded-xl bg-[#F6FAF8] border border-emerald-950/15 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-white border border-teal-200 text-[#04786E] flex items-center justify-center shrink-0 mt-0.5">
                    <FileUp className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#0A2E2B]">Upload Question PDF</span>
                      {pdfImportSummary && <Badge tone="success">{pdfImportSummary}</Badge>}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Upload a question paper PDF (Q1, A/B/C/D options, Answer / Answer Key) to auto-build the structured mock test ready to review and publish.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <label
                    className={`inline-flex items-center justify-center gap-1.5 h-8 px-3.5 rounded-md text-xs font-medium transition ${
                      busy !== null
                        ? "bg-slate-200 text-slate-500 cursor-not-allowed"
                        : "bg-[#0A2E2B] hover:bg-[#0F423E] text-white cursor-pointer shadow-2xs"
                    }`}
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    {busy === "import-pdf" ? "Reading PDF..." : "Upload Question PDF"}
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      disabled={busy !== null}
                      onChange={handleQuestionPdfUpload}
                      className="hidden"
                    />
                  </label>
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                    onClick={() => setShowPasteImport((v) => !v)}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {showPasteImport ? "Hide Paste" : "Paste Text"}
                  </Button>
                </div>
              </div>

              {showPasteImport && (
                <div className="pt-3 border-t border-emerald-950/10 space-y-2.5">
                  <textarea
                    rows={5}
                    value={pasteImportText}
                    onChange={(e) => setPasteImportText(e.target.value)}
                    placeholder={`Paste or adjust MCQ questions here:\n1. What is 25% of 200?\nA) 25  B) 50  C) 75  D) 100\nAnswer: B`}
                    className="w-full p-3 border border-slate-300 rounded-lg text-xs font-mono bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      className="h-8 px-3 py-0 sm:py-0 text-xs"
                      disabled={!pasteImportText.trim()}
                      onClick={() => applyStructuredText(pasteImportText)}
                    >
                      Convert Text to Questions
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-8 px-3 py-0 sm:py-0 text-xs"
                      onClick={() => setShowPasteImport(false)}
                    >
                      Close
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div>
              <FieldLabel>Test Title</FieldLabel>
              <Input
                required
                value={testTitle}
                onChange={(e) => setTestTitle(e.target.value)}
                placeholder="Aptitude & DSA Readiness Mock #1"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <FieldLabel>Topic</FieldLabel>
                <select
                  value={testTopic}
                  onChange={(e) => setTestTopic(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
                >
                  <option value="aptitude">Aptitude</option>
                  <option value="coding">Coding</option>
                  <option value="technical">Technical</option>
                  <option value="verbal">Verbal</option>
                  <option value="company_specific">Company Prep</option>
                </select>
              </div>
              <div>
                <FieldLabel>Duration (minutes)</FieldLabel>
                <Input
                  type="number"
                  min="5"
                  max="180"
                  value={testDuration}
                  onChange={(e) => setTestDuration(e.target.value)}
                />
              </div>
              <div>
                <FieldLabel>Pass Score (%)</FieldLabel>
                <Input
                  type="number"
                  min="1"
                  max="100"
                  value={testPassPct}
                  onChange={(e) => setTestPassPct(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Department (optional)</FieldLabel>
                <select
                  value={testDeptId}
                  onChange={(e) => setTestDeptId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Scheduled Date &amp; Time (optional)</FieldLabel>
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

            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Questions ({questions.length})
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    const nextIndex = questions.length;
                    setQuestions((prev) => [
                      ...prev,
                      { prompt: "", options: ["", "", "", ""], correct_index: 0, explanation: "" },
                    ]);
                    setEditingQuestionIdx(nextIndex);
                  }}
                >
                  <Plus className="w-3.5 h-3.5" /> Add Question
                </Button>
              </div>

              {questions.map((q, qIdx) => {
                const isEditing = editingQuestionIdx === qIdx || !q.prompt.trim();
                const filledOptions = q.options.map((opt) => opt.trim()).filter(Boolean);
                if (!isEditing) {
                  return (
                    <div
                      key={qIdx}
                      className="p-4 rounded-lg bg-slate-50/60 border border-slate-200/80 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold uppercase tracking-wide text-[#04786E]">
                            Question {qIdx + 1}
                          </div>
                          <div className="text-sm font-medium text-[#0A2E2B] mt-0.5 break-words">{q.prompt}</div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setEditingQuestionIdx(qIdx)}
                            title={`Edit Question ${qIdx + 1}`}
                            aria-label={`Edit Question ${qIdx + 1}`}
                            className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-[#04786E] hover:border-teal-300 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {questions.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                setQuestions((prev) => prev.filter((_, i) => i !== qIdx));
                                setEditingQuestionIdx((prev) =>
                                  prev === qIdx ? null : prev !== null && prev > qIdx ? prev - 1 : prev
                                );
                              }}
                              title={`Remove Question ${qIdx + 1}`}
                              aria-label={`Remove Question ${qIdx + 1}`}
                              className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-200 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                        {filledOptions.map((opt, optIdx) => {
                          const isCorrect = optIdx === q.correct_index;
                          return (
                            <div
                              key={optIdx}
                              className={`px-2.5 py-1.5 rounded-md border flex items-center justify-between gap-2 ${
                                isCorrect
                                  ? "bg-emerald-50 border-emerald-200 text-[#0A2E2B] font-medium"
                                  : "bg-white border-slate-200 text-slate-600"
                              }`}
                            >
                              <span className="truncate">
                                <span className="font-semibold mr-1.5">{String.fromCharCode(65 + optIdx)}.</span>
                                {opt}
                              </span>
                              {isCorrect && <Check className="w-3.5 h-3.5 text-[#04786E] shrink-0" />}
                            </div>
                          );
                        })}
                      </div>

                      {q.explanation.trim() && (
                        <div className="text-xs text-slate-600 bg-white/80 border border-slate-200/80 rounded-md px-2.5 py-1.5">
                          <span className="font-medium text-slate-700">Explanation:</span> {q.explanation}
                        </div>
                      )}
                    </div>
                  );
                }

                return (
                  <div key={qIdx} className="p-4 rounded-lg bg-white border border-[#04786E]/35 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#0A2E2B]">
                        Editing Question {qIdx + 1}
                      </span>
                      <div className="flex items-center gap-2">
                        {q.prompt.trim() && filledOptions.length >= 2 && (
                          <button
                            type="button"
                            onClick={() => setEditingQuestionIdx(null)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-teal-200 text-xs font-medium text-[#04786E] hover:bg-emerald-50 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Done &amp; View
                          </button>
                        )}
                        {questions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setQuestions((prev) => prev.filter((_, i) => i !== qIdx));
                              setEditingQuestionIdx(null);
                            }}
                            className="text-xs text-rose-600 hover:underline cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                    <Input
                      required
                      value={q.prompt}
                      onChange={(e) => updateQuestion(qIdx, { prompt: e.target.value })}
                      placeholder="Enter MCQ question prompt..."
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {q.options.map((opt, optIdx) => (
                        <div key={optIdx} className="flex items-center gap-2">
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
                );
              })}
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <Button type="submit" disabled={busy !== null}>
                {busy === "create-test" ? "Publishing Mock Test..." : "Publish Mock Test"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  clear();
                  setActiveView("directory");
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      </WorkspaceLayout>
    );
  }

  if (activeView === "create-announcement") {
    return (
      <WorkspaceLayout navItems={TPO_NAV}>
        <PageHeader
          title="Publish Announcement"
          description="Send a placement notice, deadline reminder, or shortlist update to your selected audience."
          actions={
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                clear();
                setActiveView("directory");
              }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Mock Tests &amp; Notices
            </Button>
          }
        />

        <FeedbackBanners error={error} notice={notice} />

        <Card className="p-5 sm:p-6 max-w-2xl">
          <form onSubmit={handleCreateAnnouncement} className="space-y-4">
            <div>
              <FieldLabel>Title</FieldLabel>
              <Input
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Resume Verification & Drive Prep Deadline"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Category</FieldLabel>
                <select
                  value={annCategory}
                  onChange={(e) => setAnnCategory(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input type="checkbox" checked={annPinned} onChange={(e) => setAnnPinned(e.target.checked)} />
              Pin this announcement at top of Student &amp; Staff notices
            </label>

            <div className="flex flex-wrap gap-2 pt-2">
              <Button type="submit" disabled={busy !== null}>
                {busy === "create-ann" ? "Publishing..." : "Publish Announcement"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  clear();
                  setActiveView("directory");
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      </WorkspaceLayout>
    );
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <div className="w-full">
      <PageHeader
        title="Mock Tests & Announcements"
        description="Publish practice mock tests and target placement announcements to students."
        actions={
          <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
            <Button
              type="button"
              variant="secondary"
              className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
              onClick={() => {
                clear();
                setActiveView("create-announcement");
              }}
            >
              <BellRing className="w-3.5 h-3.5" />
              New Announcement
            </Button>
            <Button
              type="button"
              className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
              onClick={() => {
                clear();
                setActiveView("create-test");
              }}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              Create Mock Test
            </Button>
          </div>
        }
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
        <Card className="overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Published &amp; Draft Mock Tests ({mockTests.length})
            </h2>
          </div>
          {loading && mockTests.length === 0 ? (
            <div className="p-4">
              <LoadingCard label="Loading mock tests..." rows={3} />
            </div>
          ) : mockTests.length === 0 ? (
            <EmptyState
              title="No mock tests created yet"
              description="Click Create Mock Test above to publish your first aptitude or technical mock test."
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {mockTests.map((t) => (
                <div key={t.id} className="p-4 sm:px-5 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-[#0A2E2B]">{t.title}</span>
                        <Badge tone={t.status === "published" ? "success" : "neutral"}>{formatLabel(t.status)}</Badge>
                      </div>
                      <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>{formatLabel(t.topic)}</span>
                        <span>&bull; {t.questionCount} {t.questionCount === 1 ? "Question" : "Questions"}</span>
                        <span>&bull; {t.durationMinutes} min</span>
                        <span>&bull; Pass: {t.passingScorePct}%</span>
                        <span>&bull; {t.departmentName || "All Departments"}</span>
                        {t.batchLabel && <span>&bull; {t.batchLabel}</span>}
                      </div>
                      {t.attempt_count > 0 && (
                        <div className="text-xs text-slate-600 mt-1">
                          Average Score: <span className="font-semibold text-[#0A2E2B]">{t.avg_percentage}%</span> &bull;{" "}
                          {t.pass_count}/{t.attempt_count} passed
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0 w-full md:w-auto pt-1 md:pt-0 [&>button:not(:first-child)]:flex-1 md:[&>button:not(:first-child)]:flex-initial">
                      <button
                        type="button"
                        title={`View Questions (${t.questionCount})`}
                        aria-label={`View Questions for ${t.title}`}
                        onClick={() => openViewQuestionsPage(t.id)}
                        className="h-9 w-9 sm:h-8 sm:w-8 rounded-md border border-slate-200 bg-white text-[#0A2E2B] hover:bg-slate-50 transition cursor-pointer inline-flex items-center justify-center shrink-0"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <Button
                        variant="secondary"
                        className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                        onClick={() => handleInspectAttempts(t.id)}
                      >
                        <Users className="w-3.5 h-3.5" />
                        {inspectTestId === t.id ? "Hide Attempts" : "Attempts"}
                      </Button>
                      {t.status !== "published" ? (
                        <Button
                          variant="primary"
                          className="h-9 sm:h-8 px-3.5 py-0 sm:py-0 text-xs whitespace-nowrap"
                          onClick={() => handleToggleTestStatus(t.id, "published")}
                        >
                          Publish
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          className="h-9 sm:h-8 px-3.5 py-0 sm:py-0 text-xs whitespace-nowrap"
                          onClick={() => handleToggleTestStatus(t.id, "archived")}
                        >
                          Archive
                        </Button>
                      )}
                    </div>
                  </div>

                  {inspectTestId === t.id && (
                    <div className="p-4 rounded-lg bg-[#F6FAF8] border border-emerald-950/10 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-emerald-950/10 text-xs">
                        <span className="font-semibold text-[#0A2E2B]">
                          Total Members Attempted: <span className="tabular-nums">{attempts.length}</span>
                        </span>
                        {attempts.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 text-slate-600 tabular-nums">
                            <span>
                              Passed: <strong className="text-[#04786E]">{attempts.filter((a) => a.attempt.passed).length}</strong>
                            </span>
                            <span>&bull;</span>
                            <span>
                              Average Score: <strong className="text-[#0A2E2B]">{t.avg_percentage}%</strong>
                            </span>
                          </div>
                        )}
                      </div>
                      {attempts.length === 0 ? (
                        <div className="text-xs text-slate-500">No students have attempted this mock test yet.</div>
                      ) : (
                        <div className="divide-y divide-emerald-950/10 text-xs">
                          {attempts.map((a) => (
                            <div key={a.attempt.id} className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2">
                              <span>
                                <span className="font-mono text-slate-500 mr-2">{a.rollNumber}</span>
                                <span className="font-medium text-[#0A2E2B]">{a.fullName}</span>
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
      )}

      {tab === "announcements" && (
        <Card className="overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Recent Announcements ({announcements.length})
            </h2>
          </div>
          {loading && announcements.length === 0 ? (
            <div className="p-4">
              <LoadingCard label="Loading announcements..." rows={3} />
            </div>
          ) : announcements.length === 0 ? (
            <EmptyState
              title="No announcements yet"
              description="Click New Announcement above to post drive notices, deadlines, and preparation updates."
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {announcements.map((a) => (
                <div key={a.id} className="p-4 sm:px-5 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-[#0A2E2B]">{a.title}</span>
                        {a.isPinned && <Badge tone="warn">Pinned</Badge>}
                        <Badge tone="info">{formatLabel(a.category)}</Badge>
                        <Badge tone="neutral">{formatLabel(a.audience)}</Badge>
                        <Badge tone="neutral">Read {a.telemetry?.read_count ?? 0}</Badge>
                        <Badge tone="success">Ack {a.telemetry?.acknowledged_count ?? 0}</Badge>
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        By {a.authorName} &bull; {formatDateTime(a.createdAt)}
                        {a.departmentName ? ` • Dept: ${a.departmentName}` : ""}
                        {a.batchLabel ? ` • Batch: ${a.batchLabel}` : ""}
                        {a.driveTitle ? ` • Drive: ${a.driveTitle}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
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
                        className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-xs font-medium text-[#04786E] hover:bg-teal-50 cursor-pointer"
                      >
                        {telemetryDetail?.announcement_id === a.id ? "Hide Telemetry" : "Telemetry"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteAnnouncement(a.id)}
                        className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Delete announcement"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap">{a.body}</p>
                  {telemetryDetail?.announcement_id === a.id && (
                    <div className="mt-2 p-3.5 rounded-lg bg-[#F6FAF8] border border-emerald-950/10 text-xs space-y-1.5">
                      <div className="font-semibold text-[#0A2E2B]">
                        Read &amp; Acknowledgement Telemetry ({telemetryDetail.read_count} read,{" "}
                        {telemetryDetail.acknowledged_count} acknowledged)
                      </div>
                      {telemetryDetail.readers.length === 0 ? (
                        <div className="text-slate-500">No students have opened this announcement yet.</div>
                      ) : (
                        <div className="divide-y divide-slate-200 max-h-40 overflow-y-auto">
                          {telemetryDetail.readers.map((r) => (
                            <div
                              key={r.user_id}
                              className="py-1.5 flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 sm:gap-2"
                            >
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
      )}
      </div>
    </WorkspaceLayout>
  );
}
