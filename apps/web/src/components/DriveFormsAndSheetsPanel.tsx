import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Alert, Badge, Button, Card, EmptyState, FieldLabel, Input } from "./ui/primitives.js";
import { apiRequest } from "../lib/api.js";
import { downloadCsv, formatDateTime, parseCsvRecords } from "../lib/format.js";

export interface DriveFormFieldDraft {
  id: string;
  key: string;
  label: string;
  type: "text" | "textarea" | "number" | "select" | "checkbox" | "url";
  required: boolean;
  optionsText: string;
}

export interface GoogleFormLinkRow {
  id: string;
  driveId: string;
  driveTitle: string;
  formId: string;
  formTitle: string;
  responderUri: string | null;
  matchKey: string;
  syncStatus: string;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
}

export interface ReconcileResult {
  headers: string[];
  rows: Array<Record<string, string>>;
  stats: {
    drive_count: number;
    company_count: number;
    matched_count: number;
    company_only_count: number;
    drive_only_count: number;
    combined_count: number;
  };
  applied: { confirmed_count: number; advanced_count: number };
  pushed_sheet: { spreadsheet_id: string; spreadsheet_url: string } | null;
}

interface DriveStageOption {
  id: string;
  sequenceOrder: number;
  stageName: string;
}

interface PanelDriveInfo {
  id: string;
  title: string;
  company_name: string;
  applicants_count: number;
  eligible_count: number;
  formSchema?: Array<{
    id: string;
    key: string;
    label: string;
    type: "text" | "textarea" | "number" | "select" | "checkbox" | "url";
    required: boolean;
    options?: string[];
  }>;
  externalFormUrl?: string | null;
  requiresExternalConfirmation?: boolean;
  stages: DriveStageOption[];
}

interface GoogleIntegrationStatus {
  oauth_configured: boolean;
  connection: { googleEmail: string; status: string } | null;
  form_links: GoogleFormLinkRow[];
}

export function DriveFormsAndSheetsPanel({
  drive,
  busy,
  setBusy,
  onSuccess,
  onError,
  onReloadDrive,
}: {
  drive: PanelDriveInfo;
  busy: string | null;
  setBusy: (b: string | null) => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown, fallback: string) => void;
  onReloadDrive: () => Promise<void>;
}) {
  const [googleStatus, setGoogleStatus] = useState<GoogleIntegrationStatus | null>(null);

  // 1. Registration Form Builder & External Company Link
  const [showBuilder, setShowBuilder] = useState(false);
  const [formFieldsDraft, setFormFieldsDraft] = useState<DriveFormFieldDraft[]>([]);
  const [extUrlDraft, setExtUrlDraft] = useState("");
  const [reqExtConfirmDraft, setReqExtConfirmDraft] = useState(false);

  // 2. Drive-scoped Google Form Sync
  const [formUrl, setFormUrl] = useState("");
  const [formQuestions, setFormQuestions] = useState<
    Array<{ question_id: string; title: string; type: string; required: boolean }>
  >([]);
  const [formMatchKey, setFormMatchKey] = useState<"email" | "roll_number">("email");
  const [identityQuestionId, setIdentityQuestionId] = useState("");
  const [autoConfirmExternal, setAutoConfirmExternal] = useState(false);

  // 3. Company Sheet Reconciliation (Drive Live Roster + Company HR CSV/Google Sheet)
  const [driveScope, setDriveScope] = useState<"applicants" | "eligible_and_applicants">("applicants");
  const [companyLabel, setCompanyLabel] = useState(`${drive.company_name} HR Sheet`);
  const [companyRows, setCompanyRows] = useState<Array<Record<string, string>>>([]);
  const [companyFileName, setCompanyFileName] = useState("");
  const [companySheetUrl, setCompanySheetUrl] = useState("");
  const [companyRange, setCompanyRange] = useState("Form Responses 1!A1:Z2000");
  const [companyCols, setCompanyCols] = useState<string[]>([]);
  const [matchOn, setMatchOn] = useState<"email" | "roll_number">("email");
  const [companyKeyCol, setCompanyKeyCol] = useState("Email");
  const [joinType, setJoinType] = useState<"outer" | "inner" | "left">("outer");
  const [confirmExternalAction, setConfirmExternalAction] = useState(false);
  const [confirmRefNote, setConfirmRefNote] = useState("");
  const [advanceStageId, setAdvanceStageId] = useState("");
  const [stageOutcome, setStageOutcome] = useState<"passed" | "failed" | "on_hold">("passed");
  const [pushGoogleTitle, setPushGoogleTitle] = useState("");
  const [reconcileResult, setReconcileResult] = useState<ReconcileResult | null>(null);

  useEffect(() => {
    setFormFieldsDraft(
      (drive.formSchema ?? []).map((f) => ({
        id: f.id,
        key: f.key,
        label: f.label,
        type: f.type,
        required: f.required,
        optionsText: (f.options ?? []).join(", "),
      }))
    );
    setExtUrlDraft(drive.externalFormUrl ?? "");
    setReqExtConfirmDraft(Boolean(drive.requiresExternalConfirmation));
    setCompanyLabel(`${drive.company_name} HR Sheet`);
    setReconcileResult(null);
  }, [drive]);

  function loadGoogleStatus() {
    apiRequest<{ data: GoogleIntegrationStatus }>("/api/v1/integrations/google/status")
      .then((res) => setGoogleStatus(res.data))
      .catch(() => undefined);
  }

  useEffect(() => {
    loadGoogleStatus();
  }, [drive.id]);

  const isGoogleConnected = googleStatus?.connection?.status === "active";
  const driveFormLinks = (googleStatus?.form_links ?? []).filter((l) => l.driveId === drive.id);
  const shareUrl = `${window.location.origin}/apply/${drive.id}`;

  async function handleSaveFormConfig(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("form-config");
    try {
      const payload = {
        form_schema: formFieldsDraft
          .filter((f) => f.label.trim().length > 0)
          .map((f, idx) => ({
            id: f.id || `q_${idx + 1}`,
            key:
              f.key ||
              f.label
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "_")
                .slice(0, 48) ||
              `q_${idx + 1}`,
            label: f.label.trim(),
            type: f.type,
            required: f.required,
            options:
              f.type === "select"
                ? f.optionsText
                    .split(",")
                    .map((o) => o.trim())
                    .filter(Boolean)
                : undefined,
          })),
        external_form_url: extUrlDraft.trim() || "",
        requires_external_confirmation: reqExtConfirmDraft,
      };
      await apiRequest(`/api/v1/drives/${drive.id}/form-config`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      onSuccess("Drive registration form & external confirmation link saved.");
      setShowBuilder(false);
      await onReloadDrive();
    } catch (err) {
      onError(err, "Failed to update drive form settings.");
    } finally {
      setBusy(null);
    }
  }

  async function handlePushDriveToGoogleSheet() {
    if (busy) return;
    setBusy("export-gsheet");
    try {
      const res = await apiRequest<{ data: { spreadsheet_url: string; exported_rows: number } }>(
        `/api/v1/integrations/drives/${drive.id}/export-sheet`,
        { method: "POST", body: JSON.stringify({}) }
      );
      onSuccess(`Exported ${res.data.exported_rows} applicant row(s) to Google Sheets: ${res.data.spreadsheet_url}`);
    } catch (err) {
      onError(err, "Connect Google Workspace first to push directly to Google Sheets.");
    } finally {
      setBusy(null);
    }
  }

  async function handleInspectForm() {
    if (busy || !formUrl.trim()) return;
    setBusy("inspect-form");
    try {
      const res = await apiRequest<{
        data: { questions: Array<{ question_id: string; title: string; type: string; required: boolean }> };
      }>(`/api/v1/integrations/google/forms/${encodeURIComponent(formUrl.trim())}`);
      setFormQuestions(res.data.questions);
      onSuccess(`Loaded ${res.data.questions.length} question(s) from Google Form.`);
    } catch (err) {
      onError(err, "Unable to inspect Google Form.");
    } finally {
      setBusy(null);
    }
  }

  async function handleLinkAndSyncForm(e: FormEvent) {
    e.preventDefault();
    if (busy || !formUrl.trim()) return;
    setBusy("link-form");
    try {
      const linkRes = await apiRequest<{ data: { id: string } }>("/api/v1/integrations/google/forms/link", {
        method: "POST",
        body: JSON.stringify({
          drive_id: drive.id,
          form_id_or_url: formUrl.trim(),
          match_key: formMatchKey,
          identity_question_id: identityQuestionId || undefined,
          auto_confirm_external: autoConfirmExternal,
          question_mappings: formQuestions
            .filter((q) => q.question_id !== identityQuestionId)
            .map((q) => ({
              question_id: q.question_id,
              target_key: q.title.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 48) || q.question_id,
              label: q.title,
            })),
        }),
      });
      const syncRes = await apiRequest<{ data: { matched: number; created: number; skipped: number } }>(
        `/api/v1/integrations/google/forms/links/${linkRes.data.id}/sync`,
        { method: "POST" }
      );
      onSuccess(
        `Linked & synced form: ${syncRes.data.matched} matched, ${syncRes.data.created} applications created, ${syncRes.data.skipped} skipped.`
      );
      setFormUrl("");
      setFormQuestions([]);
      loadGoogleStatus();
      await onReloadDrive();
    } catch (err) {
      onError(err, "Failed to link or sync Google Form.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncExistingLink(linkId: string) {
    if (busy) return;
    setBusy(`sync-${linkId}`);
    try {
      const res = await apiRequest<{ data: { matched: number; created: number; skipped: number } }>(
        `/api/v1/integrations/google/forms/links/${linkId}/sync`,
        { method: "POST" }
      );
      onSuccess(
        `Synced form responses: ${res.data.matched} matched, ${res.data.created} created, ${res.data.skipped} skipped.`
      );
      loadGoogleStatus();
      await onReloadDrive();
    } catch (err) {
      onError(err, "Form sync failed.");
    } finally {
      setBusy(null);
    }
  }

  function handleCompanyCsvUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCsvRecords(String(reader.result ?? ""));
      const cols = parsed[0] ? Object.keys(parsed[0]) : [];
      setCompanyRows(parsed);
      setCompanyFileName(file.name);
      setCompanyCols(cols);
      const detected = cols.find((c) => /email|roll/i.test(c)) ?? cols[0] ?? "Email";
      setCompanyKeyCol(detected);
      if (/roll/i.test(detected)) setMatchOn("roll_number");
      else if (/email/i.test(detected)) setMatchOn("email");
      onSuccess(`Loaded ${parsed.length} row(s) from ${file.name}.`);
    };
    reader.readAsText(file);
  }

  async function handleReconcileCompanySheet(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("reconcile");
    try {
      const hasActions = confirmExternalAction || Boolean(advanceStageId);
      const res = await apiRequest<{ data: ReconcileResult }>(`/api/v1/integrations/drives/${drive.id}/reconcile`, {
        method: "POST",
        body: JSON.stringify({
          drive_scope: driveScope,
          company_label: companyLabel.trim() || `${drive.company_name} HR Sheet`,
          company_rows: companySheetUrl.trim() ? undefined : companyRows,
          company_google_sheet: companySheetUrl.trim()
            ? { spreadsheet_id: companySheetUrl.trim(), range: companyRange.trim() || "Form Responses 1!A1:Z2000" }
            : undefined,
          match_on: matchOn,
          company_key_column: companyKeyCol.trim() || "Email",
          join_type: joinType,
          apply_actions: hasActions
            ? {
                confirm_external: confirmExternalAction,
                external_confirmation_ref: confirmRefNote.trim() || undefined,
                advance_stage_id: advanceStageId || undefined,
                stage_outcome: stageOutcome,
              }
            : undefined,
          push_to_google_title: pushGoogleTitle.trim() || undefined,
        }),
      });
      setReconcileResult(res.data);
      const actionNotes: string[] = [];
      if (res.data.applied.confirmed_count > 0) {
        actionNotes.push(`${res.data.applied.confirmed_count} external confirmed`);
      }
      if (res.data.applied.advanced_count > 0) {
        actionNotes.push(`${res.data.applied.advanced_count} stage-updated`);
      }
      if (res.data.pushed_sheet) {
        actionNotes.push("pushed to Google Sheets");
      }
      onSuccess(
        `Reconciled ${res.data.stats.matched_count} matched / ${res.data.stats.company_only_count} company-only / ${res.data.stats.drive_only_count} drive-only.${actionNotes.length ? ` Applied: ${actionNotes.join(", ")}.` : ""}`
      );
      if (hasActions) {
        await onReloadDrive();
      }
    } catch (err) {
      onError(err, "Failed to reconcile drive with company sheet.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* 1. Native Shareable Registration Form & Live Sheet Export */}
      <Card className="p-5 space-y-4 bg-slate-50/60">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Registration Link &amp; Instant Export</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Share CampusSphere&apos;s native form link (students&apos; verified academic profile &amp; resume attach automatically) or export registered applicants to Google Sheets.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard?.writeText(shareUrl).catch(() => undefined);
                onSuccess(`Shareable form link copied: ${shareUrl}`);
              }}
            >
              Copy Share Link
            </Button>
            <Button type="button" variant="secondary" onClick={() => setShowBuilder((v) => !v)}>
              {showBuilder ? "Close Form Builder" : `Configure Questions (${drive.formSchema?.length ?? 0})`}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy !== null || !isGoogleConnected}
              onClick={handlePushDriveToGoogleSheet}
              title={isGoogleConnected ? "Create a formatted Google Sheet with all drive applicants" : "Connect Google Workspace first"}
            >
              {busy === "export-gsheet" ? "Exporting..." : "Push Applicants to Google Sheet"}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 bg-white border border-slate-200 rounded-md px-3 py-2">
          <span className="font-medium text-slate-800">Student Apply URL:</span>
          <code className="font-mono text-blue-900 break-all">{shareUrl}</code>
          {drive.externalFormUrl && (
            <Badge tone="info">External Company Link Attached</Badge>
          )}
          {drive.requiresExternalConfirmation && (
            <Badge tone="warn">External Confirmation Tracked</Badge>
          )}
        </div>

        {showBuilder && (
          <form onSubmit={handleSaveFormConfig} className="p-4 rounded-md bg-white border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-semibold text-slate-900">Extra Drive Questions &amp; External Portal URL</div>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  setFormFieldsDraft((prev) => [
                    ...prev,
                    {
                      id: `q_${Date.now()}_${prev.length}`,
                      key: "",
                      label: "",
                      type: "text",
                      required: false,
                      optionsText: "",
                    },
                  ])
                }
              >
                + Add Question
              </Button>
            </div>
            {formFieldsDraft.map((f, idx) => (
              <div key={f.id} className="p-3 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                <div className="sm:col-span-2">
                  <FieldLabel>Question Label</FieldLabel>
                  <Input
                    required
                    value={f.label}
                    onChange={(e) => {
                      const v = e.target.value;
                      setFormFieldsDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, label: v } : x)));
                    }}
                    placeholder="e.g. Preferred Work Location or GitHub URL"
                  />
                </div>
                <div>
                  <FieldLabel>Field Type</FieldLabel>
                  <select
                    value={f.type}
                    onChange={(e) => {
                      const v = e.target.value as DriveFormFieldDraft["type"];
                      setFormFieldsDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, type: v } : x)));
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
                  >
                    <option value="text">Short Text</option>
                    <option value="textarea">Long Text</option>
                    <option value="number">Number</option>
                    <option value="url">URL</option>
                    <option value="select">Dropdown</option>
                    <option value="checkbox">Checkbox</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2 pb-1.5">
                  <label className="flex items-center gap-1.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={f.required}
                      onChange={(e) => {
                        const c = e.target.checked;
                        setFormFieldsDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, required: c } : x)));
                      }}
                    />
                    Required
                  </label>
                  <button
                    type="button"
                    onClick={() => setFormFieldsDraft((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-xs text-rose-700 hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
                {f.type === "select" && (
                  <div className="sm:col-span-4">
                    <FieldLabel>Dropdown Options (comma-separated)</FieldLabel>
                    <Input
                      value={f.optionsText}
                      onChange={(e) => {
                        const v = e.target.value;
                        setFormFieldsDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, optionsText: v } : x)));
                      }}
                      placeholder="Bengaluru, Hyderabad, Pune"
                    />
                  </div>
                )}
              </div>
            ))}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200">
              <div>
                <FieldLabel>External Company Form URL (Workday / Superset / Google Form)</FieldLabel>
                <Input
                  type="url"
                  value={extUrlDraft}
                  onChange={(e) => setExtUrlDraft(e.target.value)}
                  placeholder="https://company.wd1.myworkdayjobs.com/..."
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-800 pt-5">
                <input
                  type="checkbox"
                  checked={reqExtConfirmDraft}
                  onChange={(e) => setReqExtConfirmDraft(e.target.checked)}
                />
                Require students to confirm External Company Form inside CampusSphere
              </label>
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={busy !== null}>
                {busy === "form-config" ? "Saving..." : "Save Form Settings"}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setShowBuilder(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* 2. Company HR Sheet Reconciliation (Replaces Floating Sheet Combiner!) */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Company Sheet Reconciliation &amp; Bulk Stage Sync
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Compare {drive.company_name}&apos;s HR shortlist or external form export directly against{" "}
              <span className="font-medium text-slate-700">{drive.title}</span>&apos;s verified college data—no manual CampusSphere export needed.
            </p>
          </div>
          <Badge tone="info">
            Base: {drive.applicants_count} Applied / {drive.eligible_count} Eligible
          </Badge>
        </div>

        <form onSubmit={handleReconcileCompanySheet} className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                1. CampusSphere Drive Cohort (Auto-Loaded)
              </div>
              <FieldLabel>Which Drive Cohort to Include</FieldLabel>
              <select
                value={driveScope}
                onChange={(e) => setDriveScope(e.target.value as "applicants" | "eligible_and_applicants")}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="applicants">Registered Drive Applicants Only ({drive.applicants_count})</option>
                <option value="eligible_and_applicants">
                  Registered + All Eligible Students ({drive.eligible_count} eligible)
                </option>
              </select>
              <p className="text-xs text-slate-500">
                Verified Roll No, Name, Email, Department, Batch, CGPA, Backlogs, Resume status, and Custom Form answers are attached automatically from PostgreSQL.
              </p>
            </div>

            <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                2. {drive.company_name} Sheet (CSV or Google Sheet)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <FieldLabel>Sheet Label</FieldLabel>
                  <Input value={companyLabel} onChange={(e) => setCompanyLabel(e.target.value)} />
                </div>
                <div>
                  <FieldLabel>Match Column in Sheet</FieldLabel>
                  <Input
                    value={companyKeyCol}
                    onChange={(e) => setCompanyKeyCol(e.target.value)}
                    list="reconcile-cols"
                    placeholder="Email or Roll Number"
                  />
                  <datalist id="reconcile-cols">
                    {companyCols.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
              </div>
              <div>
                <FieldLabel>Upload Company CSV (Zero OAuth)</FieldLabel>
                <input type="file" accept=".csv,text/csv" onChange={handleCompanyCsvUpload} className="text-xs" />
                {companyFileName && (
                  <div className="text-xs text-emerald-700 mt-0.5">
                    Loaded {companyRows.length} row(s) from {companyFileName}
                  </div>
                )}
              </div>
              {isGoogleConnected && (
                <div className="pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="sm:col-span-2">
                    <FieldLabel>Or Google Sheet URL / ID</FieldLabel>
                    <Input
                      value={companySheetUrl}
                      onChange={(e) => setCompanySheetUrl(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                    />
                  </div>
                  <div>
                    <FieldLabel>Range</FieldLabel>
                    <Input value={companyRange} onChange={(e) => setCompanyRange(e.target.value)} />
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-md bg-white border border-slate-200 items-end">
            <div>
              <FieldLabel>Match By</FieldLabel>
              <select
                value={matchOn}
                onChange={(e) => setMatchOn(e.target.value as "email" | "roll_number")}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="email">Student Email</option>
                <option value="roll_number">Roll Number</option>
              </select>
            </div>
            <div>
              <FieldLabel>Reconcile View</FieldLabel>
              <select
                value={joinType}
                onChange={(e) => setJoinType(e.target.value as "outer" | "inner" | "left")}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="outer">All Rows (Spot Missing &amp; Unregistered)</option>
                <option value="inner">Matched Candidates Only</option>
                <option value="left">All Drive Students + Company Columns</option>
              </select>
            </div>
            {isGoogleConnected && (
              <div>
                <FieldLabel>Push Result to New Google Sheet (optional)</FieldLabel>
                <Input
                  value={pushGoogleTitle}
                  onChange={(e) => setPushGoogleTitle(e.target.value)}
                  placeholder={`${drive.company_name} - ${drive.title} Shortlist`}
                />
              </div>
            )}
          </div>

          <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="text-xs font-semibold text-slate-800">
              Optional 1-Click Actions on Matched Drive Applicants
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <label className="flex items-center gap-2 text-xs text-slate-800 pb-2">
                <input
                  type="checkbox"
                  checked={confirmExternalAction}
                  onChange={(e) => setConfirmExternalAction(e.target.checked)}
                />
                Mark Matched as External Confirmed
              </label>
              <div>
                <FieldLabel>Advance Matched Candidates to Stage</FieldLabel>
                <select
                  value={advanceStageId}
                  onChange={(e) => setAdvanceStageId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs bg-white"
                >
                  <option value="">Preview Only (no stage change)</option>
                  {drive.stages.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.sequenceOrder}. {st.stageName}
                    </option>
                  ))}
                </select>
              </div>
              {advanceStageId ? (
                <div>
                  <FieldLabel>Stage Outcome</FieldLabel>
                  <select
                    value={stageOutcome}
                    onChange={(e) => setStageOutcome(e.target.value as "passed" | "failed" | "on_hold")}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs bg-white"
                  >
                    <option value="passed">Passed / Shortlisted</option>
                    <option value="on_hold">On Hold</option>
                    <option value="failed">Rejected</option>
                  </select>
                </div>
              ) : confirmExternalAction ? (
                <div>
                  <FieldLabel>Confirmation Ref Note (optional)</FieldLabel>
                  <Input
                    value={confirmRefNote}
                    onChange={(e) => setConfirmRefNote(e.target.value)}
                    placeholder="e.g. Company HR Sheet 08 Dec"
                  />
                </div>
              ) : null}
            </div>
          </div>

          <Button type="submit" disabled={busy !== null}>
            {busy === "reconcile"
              ? "Reconciling..."
              : advanceStageId || confirmExternalAction
                ? "Reconcile & Apply to Drive"
                : "Reconcile & Preview Matches"}
          </Button>
        </form>

        {reconcileResult && (
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone="success">{reconcileResult.stats.matched_count} Matched</Badge>
                <Badge tone="warn">{reconcileResult.stats.company_only_count} Only in Company Sheet</Badge>
                <Badge tone="neutral">{reconcileResult.stats.drive_only_count} Only in Drive</Badge>
              </div>
              <div className="flex gap-2">
                {reconcileResult.pushed_sheet && (
                  <a
                    href={reconcileResult.pushed_sheet.spreadsheet_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-medium text-blue-900 underline self-center mr-2"
                  >
                    Open in Google Sheets &rarr;
                  </a>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    downloadCsv(
                      `${drive.company_name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-reconciled.csv`,
                      reconcileResult.headers,
                      reconcileResult.rows.map((r) => reconcileResult.headers.map((h) => r[h] ?? ""))
                    )
                  }
                >
                  Download Reconciled CSV
                </Button>
              </div>
            </div>

            {reconcileResult.rows.length === 0 ? (
              <EmptyState title="No rows matched the chosen view" />
            ) : (
              <div className="overflow-x-auto max-h-80 border border-slate-200 rounded-md">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                    <tr>
                      {reconcileResult.headers.slice(0, 12).map((h) => (
                        <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reconcileResult.rows.slice(0, 60).map((row, idx) => (
                      <tr key={idx}>
                        {reconcileResult.headers.slice(0, 12).map((h) => (
                          <td key={h} className="px-3 py-2 whitespace-nowrap text-slate-700">
                            {h === "_reconciliation_status" ? (
                              <Badge
                                tone={
                                  row[h]?.startsWith("Matched")
                                    ? "success"
                                    : row[h]?.startsWith("Company Only")
                                      ? "warn"
                                      : "neutral"
                                }
                              >
                                {row[h]}
                              </Badge>
                            ) : (
                              row[h] || "—"
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* 3. Linked Google Forms for This Drive */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Google Form Auto-Sync for {drive.title}</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Pull responses from an existing college Google Form directly into this drive&apos;s verified applicant list.
            </p>
          </div>
          {!isGoogleConnected && (
            <Link to="/tpo/integrations" className="text-xs font-medium text-blue-900 hover:underline">
              Connect Google Workspace &rarr;
            </Link>
          )}
        </div>

        {driveFormLinks.length > 0 && (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-md px-3 bg-slate-50/60 text-xs">
            {driveFormLinks.map((l) => (
              <div key={l.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">{l.formTitle}</div>
                  <div className="text-slate-500">
                    Match by {l.matchKey} &bull; Last synced: {l.lastSyncedAt ? formatDateTime(l.lastSyncedAt) : "Never"}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy !== null || !isGoogleConnected}
                  onClick={() => handleSyncExistingLink(l.id)}
                >
                  {busy === `sync-${l.id}` ? "Syncing..." : "Sync Now"}
                </Button>
              </div>
            ))}
          </div>
        )}

        {!isGoogleConnected ? (
          <Alert tone="info">
            Connect your TPO Google Account in{" "}
            <Link to="/tpo/integrations" className="underline font-medium">
              Google Workspace
            </Link>{" "}
            to link and sync live Google Forms into this drive. (CSV Reconciliation above and Native Share Link work without OAuth.)
          </Alert>
        ) : (
          <form onSubmit={handleLinkAndSyncForm} className="space-y-3">
            <div className="flex gap-2 items-end">
              <div className="flex-1">
                <FieldLabel>Google Form Edit URL or Form ID</FieldLabel>
                <Input
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  placeholder="https://docs.google.com/forms/d/..."
                />
              </div>
              <Button type="button" variant="secondary" disabled={busy !== null || !formUrl.trim()} onClick={handleInspectForm}>
                {busy === "inspect-form" ? "Loading..." : "Inspect Questions"}
              </Button>
            </div>

            {formQuestions.length > 0 && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <FieldLabel>Match Students By</FieldLabel>
                    <select
                      value={formMatchKey}
                      onChange={(e) => setFormMatchKey(e.target.value as "email" | "roll_number")}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      <option value="email">Email Address</option>
                      <option value="roll_number">Roll Number</option>
                    </select>
                  </div>
                  <div>
                    <FieldLabel>Identity Question</FieldLabel>
                    <select
                      value={identityQuestionId}
                      onChange={(e) => setIdentityQuestionId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      <option value="">Use Google Form respondent email</option>
                      {formQuestions.map((q) => (
                        <option key={q.question_id} value={q.question_id}>
                          {q.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={autoConfirmExternal}
                    onChange={(e) => setAutoConfirmExternal(e.target.checked)}
                  />
                  Mark External Company Form Confirmed when response matches
                </label>
                <Button type="submit" disabled={busy !== null}>
                  {busy === "link-form" ? "Linking & Syncing..." : "Link Form & Sync Responses"}
                </Button>
              </div>
            )}
          </form>
        )}
      </Card>
    </div>
  );
}
