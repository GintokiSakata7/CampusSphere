import type { AtsAnalysisResult } from "@campusbridge/shared";
import { FileCheck2, Sparkles, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api.js";
import { Alert, Badge, Button, Card, FieldLabel, Input } from "./ui/primitives.js";

export interface AtsDriveOption {
  drive_id: string;
  title: string;
  company_name: string;
  required_skills?: string[];
}

interface AtsAnalyzeResponse {
  data: {
    source_filename: string | null;
    extracted_text: string;
    extraction_warning: string | null;
    drive_summary: {
      id: string;
      label: string;
      required_skills: string[];
    } | null;
    analysis: AtsAnalysisResult | null;
  };
}

function getScoreTone(score: number): "success" | "warn" | "danger" {
  if (score >= 75) return "success";
  if (score >= 50) return "warn";
  return "danger";
}

function getSeverityTone(severity: "high" | "medium" | "low"): "danger" | "warn" | "info" {
  if (severity === "high") return "danger";
  if (severity === "medium") return "warn";
  return "info";
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = value.indexOf(",");
      resolve(commaIdx >= 0 ? value.slice(commaIdx + 1) : value);
    };
    reader.onerror = () => reject(new Error("Could not read selected PDF file."));
    reader.readAsDataURL(file);
  });
}

export function ResumeAtsAnalyzerCard({
  hasPrimaryResume,
  drives,
}: {
  hasPrimaryResume: boolean;
  drives: AtsDriveOption[];
}) {
  const [resumeSource, setResumeSource] = useState<"primary_resume" | "uploaded_pdf">(
    hasPrimaryResume ? "primary_resume" : "uploaded_pdf"
  );
  const [resumeSourceTouched, setResumeSourceTouched] = useState(false);
  const [selectedPdfFile, setSelectedPdfFile] = useState<File | null>(null);
  const [jdMode, setJdMode] = useState<"existing_drive" | "manual_jd">(
    drives.length > 0 ? "existing_drive" : "manual_jd"
  );
  const [jdModeTouched, setJdModeTouched] = useState(false);
  const [selectedDriveId, setSelectedDriveId] = useState(drives[0]?.drive_id ?? "");
  const [targetRole, setTargetRole] = useState("");
  const [manualJd, setManualJd] = useState("");

  useEffect(() => {
    if (!resumeSourceTouched && hasPrimaryResume) {
      setResumeSource("primary_resume");
    }
  }, [hasPrimaryResume, resumeSourceTouched]);

  useEffect(() => {
    if (!jdModeTouched && drives.length > 0) {
      setJdMode("existing_drive");
      setSelectedDriveId((prev) => prev || drives[0]!.drive_id);
    }
  }, [drives, jdModeTouched]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [result, setResult] = useState<AtsAnalyzeResponse["data"] | null>(null);
  const [showExtracted, setShowExtracted] = useState(false);

  async function handleAnalyze() {
    if (busy) return;
    setError(null);
    setWarning(null);

    if (resumeSource === "uploaded_pdf" && !selectedPdfFile) {
      setError("Please select a PDF resume file to scan.");
      return;
    }

    setBusy(true);
    try {
      const activeDriveId =
        jdMode === "existing_drive" ? selectedDriveId || drives[0]?.drive_id || undefined : undefined;
      const pdfPayload =
        resumeSource === "uploaded_pdf" && selectedPdfFile
          ? {
              pdf_base64: await readFileAsBase64(selectedPdfFile),
              pdf_filename: selectedPdfFile.name,
            }
          : {};

      const res = await apiRequest<AtsAnalyzeResponse>("/api/v1/students/me/ats-analyze", {
        method: "POST",
        body: JSON.stringify({
          source: resumeSource,
          ...pdfPayload,
          ...(activeDriveId ? { drive_id: activeDriveId } : {}),
          ...(jdMode === "manual_jd"
            ? {
                target_role: targetRole.trim() || undefined,
                job_description: manualJd.trim() || undefined,
              }
            : {}),
        }),
      });
      setResult(res.data);
      if (res.data.extraction_warning) {
        setWarning(res.data.extraction_warning);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to analyze resume.");
    } finally {
      setBusy(false);
    }
  }

  const analysis = result?.analysis ?? null;
  const canSubmit =
    !busy &&
    ((resumeSource === "primary_resume" && hasPrimaryResume) ||
      (resumeSource === "uploaded_pdf" && selectedPdfFile !== null));

  return (
    <Card className="p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">Resume ATS &amp; Job Match Analyzer</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Scan your PDF resume for ATS readability, match it against a campus drive or pasted job description, and get actionable fixes.
          </p>
        </div>
        <Badge tone="info">Advisory Check</Badge>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Column 1: Resume PDF Source */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel>1. Resume (PDF)</FieldLabel>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!hasPrimaryResume}
                onClick={() => {
                  setResumeSourceTouched(true);
                  setResumeSource("primary_resume");
                }}
                className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition disabled:opacity-40 disabled:cursor-not-allowed ${
                  resumeSource === "primary_resume"
                    ? "bg-[#0A2E2B] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                Primary PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  setResumeSourceTouched(true);
                  setResumeSource("uploaded_pdf");
                }}
                className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition ${
                  resumeSource === "uploaded_pdf"
                    ? "bg-[#0A2E2B] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                Upload PDF File
              </button>
            </div>
          </div>

          {resumeSource === "primary_resume" ? (
            <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
              {hasPrimaryResume ? (
                <>
                  <div className="font-medium text-slate-900">Using your Primary Resume (PDF) from Document Vault</div>
                  <div className="text-slate-500">
                    Selectable text is extracted directly from your uploaded PDF to score structure, metrics, and JD keywords.
                  </div>
                </>
              ) : (
                <div className="text-amber-800 font-medium">
                  No Primary PDF uploaded yet. Switch to Upload PDF File or add one in Profile &amp; Security.
                </div>
              )}
            </div>
          ) : (
            <label className="flex flex-col items-center justify-center gap-1.5 p-4 rounded-md border border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-50 cursor-pointer transition text-center">
              <Upload className="w-4 h-4 text-slate-600" />
              <span className="text-xs font-medium text-slate-800">
                {selectedPdfFile ? selectedPdfFile.name : "Choose a PDF resume to test (max 5 MB)"}
              </span>
              <span className="text-[11px] text-slate-500">
                {selectedPdfFile
                  ? `${Math.max(1, Math.round(selectedPdfFile.size / 1024))} KB • Does not overwrite your Primary Resume`
                  : "PDF files only — ideal for testing an updated draft before saving to Document Vault"}
              </span>
              <input
                type="file"
                aria-label="Upload PDF resume for ATS scan"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  if (file && file.size > 5 * 1024 * 1024) {
                    setError("Resume PDF must be 5 MB or smaller.");
                    setSelectedPdfFile(null);
                    return;
                  }
                  setError(null);
                  setSelectedPdfFile(file);
                }}
              />
            </label>
          )}
        </div>

        {/* Column 2: Target Job Description */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel>2. Target Job Description</FieldLabel>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={drives.length === 0}
                onClick={() => {
                  setJdModeTouched(true);
                  setJdMode("existing_drive");
                }}
                className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition disabled:opacity-40 disabled:cursor-not-allowed ${
                  jdMode === "existing_drive"
                    ? "bg-[#0A2E2B] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                Select Drive ({drives.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setJdModeTouched(true);
                  setJdMode("manual_jd");
                }}
                className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition ${
                  jdMode === "manual_jd"
                    ? "bg-[#0A2E2B] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                Paste JD Manually
              </button>
            </div>
          </div>

          {jdMode === "existing_drive" && drives.length > 0 ? (
            <div className="space-y-2">
              <select
                aria-label="Select drive for JD match"
                value={selectedDriveId || drives[0]?.drive_id || ""}
                onChange={(e) => setSelectedDriveId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                {drives.map((d) => (
                  <option key={d.drive_id} value={d.drive_id}>
                    {d.company_name} — {d.title}
                    {d.required_skills?.length ? ` (${d.required_skills.length} skills)` : ""}
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-500">
                Matches your PDF resume against this drive&apos;s title, required skills, and attached job description.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <Input
                aria-label="Target role"
                value={targetRole}
                onChange={(e) => setTargetRole(e.target.value)}
                placeholder="Target role (e.g. Full Stack Engineer)"
              />
              <textarea
                rows={4}
                aria-label="Paste job description"
                value={manualJd}
                onChange={(e) => setManualJd(e.target.value)}
                placeholder="Paste the full job description, required skills, and responsibilities here..."
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
              />
            </div>
          )}
        </div>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}
      {warning && <Alert tone="info">{warning}</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <span className="text-xs text-slate-500">
          {analysis ? analysis.advisory_notice : "Deterministic ATS & keyword check — never affects drive eligibility."}
        </span>
        <Button type="button" disabled={!canSubmit} onClick={handleAnalyze}>
          <Sparkles className="w-3.5 h-3.5" />
          {busy ? "Analyzing Resume..." : "Analyze ATS & JD Match"}
        </Button>
      </div>

      {analysis && (
        <div className="pt-5 border-t border-slate-200 space-y-5">
          {/* Top Scores */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">ATS Readiness Score</span>
                <Badge tone={getScoreTone(analysis.ats_score)}>
                  {analysis.ats_score >= 75 ? "Strong" : analysis.ats_score >= 50 ? "Needs Polish" : "Needs Work"}
                </Badge>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-3xl font-semibold text-slate-900 tabular-nums">{analysis.ats_score}</span>
                <span className="text-xs text-slate-500">/ 100 &bull; {analysis.word_count} words</span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div className="h-full bg-[#0A2E2B] transition-all" style={{ width: `${analysis.ats_score}%` }} />
              </div>
            </div>

            <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">
                  JD Match Score{result?.drive_summary ? ` (${result.drive_summary.label})` : ""}
                </span>
                {analysis.jd_match_score !== null ? (
                  <Badge tone={getScoreTone(analysis.jd_match_score)}>
                    {analysis.jd_match_score >= 75
                      ? "High Fit"
                      : analysis.jd_match_score >= 50
                        ? "Moderate Fit"
                        : "Low Overlap"}
                  </Badge>
                ) : (
                  <Badge tone="neutral">No JD Selected</Badge>
                )}
              </div>
              {analysis.jd_match_score !== null ? (
                <>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-semibold text-slate-900 tabular-nums">
                      {analysis.jd_match_score}%
                    </span>
                    <span className="text-xs text-slate-500">
                      {analysis.matched_skills.length + analysis.matched_keywords.length} matched &bull;{" "}
                      {analysis.missing_skills.length + analysis.missing_keywords.length} missing
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#00B87C] transition-all"
                      style={{ width: `${analysis.jd_match_score}%` }}
                    />
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-500 pt-1">
                  Select a campus drive or paste a job description to see keyword &amp; skill overlap.
                </div>
              )}
            </div>
          </div>

          {/* 5-Dimension Breakdown */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {analysis.dimensions.map((dim) => (
              <div key={dim.key} className="p-3 rounded-md border border-slate-200 bg-white space-y-1.5">
                <div className="flex items-center justify-between gap-1 text-xs">
                  <span className="font-medium text-slate-700">{dim.label}</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {dim.score}/{dim.max}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-slate-800"
                    style={{ width: `${Math.round((dim.score / dim.max) * 100)}%` }}
                  />
                </div>
                <div className="text-[11px] text-slate-500">{dim.summary}</div>
              </div>
            ))}
          </div>

          {/* Matched vs Missing Keywords & Skills */}
          {(analysis.matched_skills.length > 0 ||
            analysis.missing_skills.length > 0 ||
            analysis.matched_keywords.length > 0 ||
            analysis.missing_keywords.length > 0) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-md border border-emerald-200 bg-emerald-50/40 space-y-2">
                <div className="font-semibold text-emerald-950">Matched Skills &amp; Keywords</div>
                {analysis.matched_skills.length === 0 && analysis.matched_keywords.length === 0 ? (
                  <div className="text-slate-500">No target skills/keywords detected yet.</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(new Set([...analysis.matched_skills, ...analysis.matched_keywords])).map((kw) => (
                      <Badge key={kw} tone="success">
                        {kw}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-4 rounded-md border border-rose-200 bg-rose-50/40 space-y-2">
                <div className="font-semibold text-rose-950">Missing from Resume (Add if applicable)</div>
                {analysis.missing_skills.length === 0 && analysis.missing_keywords.length === 0 ? (
                  <div className="text-emerald-800 font-medium">All tracked JD skills &amp; keywords are present!</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(new Set([...analysis.missing_skills, ...analysis.missing_keywords])).map((kw) => (
                      <Badge key={kw} tone="danger">
                        {kw}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Actionable Fix Suggestions */}
          <div className="space-y-2.5">
            <h3 className="text-sm font-semibold text-slate-900">
              Actionable Suggestions to Improve ({analysis.suggestions.length})
            </h3>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-md bg-white">
              {analysis.suggestions.map((sug, idx) => (
                <div key={idx} className="p-3.5 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={getSeverityTone(sug.severity)}>{sug.severity.toUpperCase()}</Badge>
                    <span className="text-xs font-medium text-slate-500">{sug.category}</span>
                    <span className="text-sm font-medium text-slate-900">{sug.title}</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{sug.fix}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Toggle Extracted Resume Text */}
          {result?.extracted_text && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowExtracted((v) => !v)}
                className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
              >
                {showExtracted ? "Hide Extracted Resume Text" : "Preview Extracted Resume Text"}
              </button>
              {showExtracted && (
                <pre className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700 whitespace-pre-wrap max-h-60 overflow-y-auto font-mono">
                  {result.extracted_text}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
