import { Check, Copy, ExternalLink, FileSpreadsheet, Link2, RefreshCw } from "lucide-react";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  createEmptyFormFieldDraft,
  DriveFormFieldBuilder,
  serializeFormFieldDrafts,
  toFormFieldDrafts,
  type DriveFormField,
  type DriveFormFieldDraft,
} from "./DriveFormFieldBuilder.js";
import { ActionMenu, Alert, Badge, Button, Card, EmptyState, FieldLabel, Input, StatusDot } from "./ui/primitives.js";
import { apiRequest } from "../lib/api.js";
import { downloadCsv, formatDateTime, parseCsvRecords } from "../lib/format.js";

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
  formSchema?: DriveFormField[];
  externalFormUrl?: string | null;
  google_form_url?: string | null;
  requiresExternalConfirmation?: boolean;
  stages: DriveStageOption[];
}

interface GoogleIntegrationStatus {
  oauth_configured: boolean;
  can_generate_forms?: boolean;
  connection: { googleEmail: string; status: string; scopes?: string[] } | null;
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
  const [activePanelSection, setActivePanelSection] = useState<"registration" | "reconcile" | "external">("registration");
  const [lastSheetUrl, setLastSheetUrl] = useState<string | null>(null);
  const [lastSheetTab, setLastSheetTab] = useState<string | null>(null);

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
  const [sheetSource, setSheetSource] = useState<"csv" | "gsheet">("csv");
  const [driveScope, setDriveScope] = useState<"applicants" | "eligible_and_applicants">("applicants");
  const [companyLabel, setCompanyLabel] = useState(`${drive.company_name} HR Sheet`);
  const [companyRows, setCompanyRows] = useState<Array<Record<string, string>>>([]);
  const [companyFileName, setCompanyFileName] = useState("");
  const [companySheetUrl, setCompanySheetUrl] = useState("");
  const [sheetTabs, setSheetTabs] = useState<string[]>([]);
  const [selectedSheetTab, setSelectedSheetTab] = useState("");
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
    setFormFieldsDraft(toFormFieldDrafts(drive.formSchema));
    setExtUrlDraft(drive.externalFormUrl ?? "");
    setReqExtConfirmDraft(Boolean(drive.requiresExternalConfirmation));
    setCompanyLabel(`${drive.company_name} HR Sheet`);
    setReconcileResult(null);
    setActivePanelSection("registration");
  }, [drive]);

  function loadGoogleStatus() {
    apiRequest<{ data: GoogleIntegrationStatus }>("/api/v1/integrations/google/status")
      .then((res) => setGoogleStatus(res.data))
      .catch(() => undefined);
  }

  useEffect(() => {
    loadGoogleStatus();
    apiRequest<{
      data: { spreadsheet_url: string; tab_name: string } | null;
    }>(`/api/v1/integrations/drives/${drive.id}/sheet-destination`)
      .then((res) => {
        setLastSheetUrl(res.data?.spreadsheet_url ?? null);
        setLastSheetTab(res.data?.tab_name ?? null);
      })
      .catch(() => {
        setLastSheetUrl(null);
        setLastSheetTab(null);
      });
  }, [drive.id]);

  const isGoogleConnected = googleStatus?.connection?.status === "active";
  const canGenerateForms = Boolean(googleStatus?.can_generate_forms);
  const driveFormLinks = (googleStatus?.form_links ?? []).filter(
    (l) => l.driveId === drive.id && l.syncStatus === "active"
  );
  const otherWorkspaceLinks = (googleStatus?.form_links ?? []).filter(
    (l) => l.driveId !== drive.id && l.syncStatus === "active"
  );
  const activeFormLink = driveFormLinks[0] ?? null;
  const googleFormUrl = activeFormLink?.responderUri || drive.google_form_url || null;
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const myDriveLinksCount =
    (googleFormUrl ? 1 : 0) +
    (drive.externalFormUrl ? 1 : 0) +
    (lastSheetUrl ? 1 : 0) +
    driveFormLinks.filter((l) => l.id !== activeFormLink?.id).length;

  async function handleCopyUrl(key: string, url: string, label: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopiedKey(key);
        setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
        onSuccess(`Copied ${label} to clipboard.`);
        return;
      }
      window.prompt(`Copy ${label}`, url);
    } catch {
      window.prompt(`Copy ${label}`, url);
    }
  }

  async function handleSaveFormConfig(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("form-config");
    try {
      const payload = {
        form_schema: serializeFormFieldDrafts(formFieldsDraft),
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
      const res = await apiRequest<{
        data: { spreadsheet_url: string; exported_rows: number; tab_name?: string; updated_existing_destination?: boolean };
      }>(`/api/v1/integrations/drives/${drive.id}/export-sheet`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setLastSheetUrl(res.data.spreadsheet_url);
      setLastSheetTab(res.data.tab_name ?? null);
      onSuccess(
        `${res.data.updated_existing_destination ? "Updated" : "Created"} the placement workbook with ${res.data.exported_rows} applicant row(s).`
      );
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

  async function handleInspectCompanyGoogleSheet() {
    if (busy || !companySheetUrl.trim()) return;
    setBusy("inspect-company-sheet");
    try {
      const res = await apiRequest<{
        data: { tabs: string[]; sample_rows: Array<Record<string, string>> };
      }>(`/api/v1/integrations/google/spreadsheets/${encodeURIComponent(companySheetUrl.trim())}`);
      setSheetTabs(res.data.tabs);
      const firstTab = res.data.tabs[0] ?? "Sheet1";
      setSelectedSheetTab(firstTab);
      setCompanyRange(`${firstTab}!A1:Z2000`);
      const cols = res.data.sample_rows[0] ? Object.keys(res.data.sample_rows[0]) : [];
      setCompanyCols(cols);
      const detected = cols.find((c) => /email|roll/i.test(c)) ?? cols[0] ?? "Email";
      setCompanyKeyCol(detected);
      if (/roll/i.test(detected)) setMatchOn("roll_number");
      else if (/email/i.test(detected)) setMatchOn("email");
      onSuccess(`Loaded ${res.data.tabs.length} tab(s) from Google Sheet.`);
    } catch (err) {
      onError(err, "Unable to inspect Google Sheet.");
    } finally {
      setBusy(null);
    }
  }

  async function handleReconcileCompanySheet(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const useGoogleSheet = sheetSource === "gsheet" && companySheetUrl.trim().length > 0;
    if (!useGoogleSheet && companyRows.length === 0) {
      onError(
        new Error("Upload a CSV file or switch to Google Sheet and enter a sheet URL first."),
        "Upload a company CSV or select a Google Sheet first."
      );
      return;
    }
    setBusy("reconcile");
    try {
      const hasActions = confirmExternalAction || Boolean(advanceStageId);
      const rangeToUse =
        companyRange.trim() || `${selectedSheetTab || "Form Responses 1"}!A1:Z2000`;
      const res = await apiRequest<{ data: ReconcileResult }>(`/api/v1/integrations/drives/${drive.id}/reconcile`, {
        method: "POST",
        body: JSON.stringify({
          drive_scope: driveScope,
          company_label: companyLabel.trim() || `${drive.company_name} HR Sheet`,
          company_rows: useGoogleSheet ? undefined : companyRows,
          company_google_sheet: useGoogleSheet
            ? { spreadsheet_id: companySheetUrl.trim(), range: rangeToUse }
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

  async function handleGenerateGoogleForm(forceRegenerate = false) {
    if (busy) return;
    setBusy(forceRegenerate ? "regen-gform" : "gen-gform");
    try {
      const res = await apiRequest<{
        data: { responder_uri: string | null; already_existed?: boolean };
      }>(`/api/v1/integrations/drives/${drive.id}/generate-google-form`, {
        method: "POST",
        body: JSON.stringify({ force_regenerate: forceRegenerate }),
      });
      onSuccess(
        forceRegenerate
          ? `Generated updated Google Form: ${res.data.responder_uri ?? ""}`
          : res.data.already_existed
            ? "Google Form link is already ready."
            : `Google Form generated: ${res.data.responder_uri ?? ""}`
      );
      loadGoogleStatus();
      await onReloadDrive();
    } catch (err) {
      onError(err, "Unable to generate Google Form.");
    } finally {
      setBusy(null);
    }
  }

  async function handleConnectGoogleOAuth() {
    if (busy) return;
    setBusy("connect-google");
    try {
      const res = await apiRequest<{ data: { auth_url: string } }>("/api/v1/integrations/google/connect-url");
      window.location.href = res.data.auth_url;
    } catch (err) {
      onError(err, "Unable to start Google Workspace OAuth.");
      setBusy(null);
    }
  }

  async function handleShareLink(url: string, label: string) {
    try {
      if (navigator.share) {
        await navigator.share({ title: `${drive.company_name} — ${drive.title}`, url });
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        onSuccess(`${label} copied.`);
        return;
      }
      window.prompt(`Copy ${label}`, url);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      onError(err, `Unable to share ${label}.`);
    }
  }

  return (
    <div className="space-y-5">
      <div
        className="flex sm:inline-flex flex-nowrap sm:flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 border border-slate-200/80 max-w-full overflow-x-auto no-scrollbar"
        role="tablist"
        aria-label="Drive registration and Google integrations"
      >
        {(
          [
            ["registration", "1. Share Form & Sheet"],
            ["reconcile", "2. Match Company Sheet"],
            ["external", `3. My Drive Links (${myDriveLinksCount})`],
          ] as const
        ).map(([section, label]) => (
          <button
            key={section}
            type="button"
            role="tab"
            aria-selected={activePanelSection === section}
            onClick={() => setActivePanelSection(section)}
            className={`rounded-lg px-3.5 py-2 text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
              activePanelSection === section
                ? "bg-white text-[#0A2E2B] shadow-xs border border-emerald-950/10"
                : "text-slate-600 hover:text-[#0A2E2B] border border-transparent"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {activePanelSection === "registration" && (
        <div className="space-y-4">
          {/* 1A. Real Shareable Google Form (auto-generated on Drive creation/publish or on-demand) */}
          <Card className="p-5 space-y-4 bg-white">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="text-sm font-semibold text-slate-900">Shareable Google Form Link</h3>
                  <StatusDot tone={googleFormUrl ? "success" : "warn"}>
                    {googleFormUrl ? "Form Ready" : "Not Generated"}
                  </StatusDot>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Share this form link with students or let eligible students 1-click apply inside CampusSphere.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                {googleFormUrl ? (
                  <>
                    <Button
                      type="button"
                      className="flex-1 sm:flex-initial h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                      onClick={() => handleShareLink(googleFormUrl, "Google Form link")}
                    >
                      Share Google Form Link
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="flex-1 sm:flex-initial h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                      onClick={() => window.open(googleFormUrl, "_blank", "noopener,noreferrer")}
                    >
                      Open Form
                    </Button>
                    {activeFormLink && (
                      <Button
                        type="button"
                        variant="secondary"
                        className="flex-1 sm:flex-initial h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                        disabled={busy !== null || !isGoogleConnected}
                        onClick={() => handleSyncExistingLink(activeFormLink.id)}
                      >
                        {busy === `sync-${activeFormLink.id}` ? "Syncing..." : "Sync Responses"}
                      </Button>
                    )}
                    <ActionMenu
                      label="More"
                      buttonClassName="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                      items={[
                        ...(activeFormLink
                          ? [
                              {
                                label: "Edit in Google Forms (Enable File Upload)",
                                onClick: () =>
                                  window.open(
                                    `https://docs.google.com/forms/d/${encodeURIComponent(activeFormLink.formId)}/edit`,
                                    "_blank",
                                    "noopener,noreferrer"
                                  ),
                              },
                            ]
                          : []),
                        ...(canGenerateForms
                          ? [
                              {
                                label: busy === "regen-gform" ? "Regenerating..." : "Regenerate Google Form",
                                disabled: busy !== null,
                                onClick: () => handleGenerateGoogleForm(true),
                              },
                            ]
                          : []),
                        {
                          label: showBuilder ? "Close Form Builder" : `Configure Questions (${drive.formSchema?.length ?? 0})`,
                          onClick: () => setShowBuilder((v) => !v),
                        },
                        {
                          label: busy === "export-gsheet" ? "Syncing Sheet..." : "Sync Placement Workbook",
                          disabled: busy !== null || !isGoogleConnected,
                          onClick: handlePushDriveToGoogleSheet,
                        },
                      ]}
                    />
                  </>
                ) : !isGoogleConnected ? (
                  <>
                    <Button
                      type="button"
                      disabled={busy !== null || !googleStatus?.oauth_configured}
                      onClick={handleConnectGoogleOAuth}
                    >
                      {busy === "connect-google" ? "Redirecting..." : "Connect Google Workspace"}
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setShowBuilder((v) => !v)}>
                      {showBuilder ? "Close Form Builder" : `Configure Questions (${drive.formSchema?.length ?? 0})`}
                    </Button>
                  </>
                ) : !canGenerateForms ? (
                  <>
                    <Button type="button" disabled={busy !== null} onClick={handleConnectGoogleOAuth}>
                      {busy === "connect-google" ? "Redirecting..." : "Reconnect Google to Auto-Generate Form"}
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setShowBuilder((v) => !v)}>
                      {showBuilder ? "Close Form Builder" : `Configure Questions (${drive.formSchema?.length ?? 0})`}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button type="button" disabled={busy !== null} onClick={() => handleGenerateGoogleForm(false)}>
                      {busy === "gen-gform" ? "Generating..." : "Generate Google Form"}
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setShowBuilder((v) => !v)}>
                      {showBuilder ? "Close Form Builder" : `Configure Questions (${drive.formSchema?.length ?? 0})`}
                    </Button>
                  </>
                )}
              </div>
            </div>

            {googleFormUrl ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
                  <span className="font-medium text-slate-900">Google Form URL:</span>
                  <a
                    href={googleFormUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-[#04786E] hover:text-[#0A2E2B] underline break-all"
                  >
                    {googleFormUrl}
                  </a>
                  {drive.externalFormUrl && <Badge tone="info">External Company Link Attached</Badge>}
                  {drive.requiresExternalConfirmation && (
                    <Badge tone="warn">External Confirmation Tracked</Badge>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  Students can submit this Google Form or apply directly on CampusSphere. Click <span className="font-medium text-slate-700">More</span> to customize questions, enable Drive file uploads, or sync to Google Sheets.
                </p>
              </div>
            ) : !isGoogleConnected ? (
              <Alert tone="info">
                Connect your TPO Google Workspace account so every new drive automatically generates a real Google Form URL (
                <code className="font-mono">https://docs.google.com/forms/...</code>).
              </Alert>
            ) : !canGenerateForms ? (
              <Alert tone="info">
                Your existing Google Workspace session has read-only Forms permission. Click{" "}
                <span className="font-semibold">Reconnect Google to Auto-Generate Form</span> once to grant Google Form creation access (<code className="font-mono">forms.body</code>).
              </Alert>
            ) : (
              <Alert tone="info">
                Click <span className="font-semibold">Generate Google Form</span> to create a shareable Google Form for this drive with standard Roll No/Email/CGPA + any custom drive questions.
              </Alert>
            )}
            {lastSheetUrl && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                <span className="font-medium text-emerald-900">
                  Placement workbook synced{lastSheetTab ? ` · ${lastSheetTab}` : ""}
                </span>
                <a
                  href={lastSheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-emerald-800 underline"
                >
                  Open Google Sheet
                </a>
              </div>
            )}

            {showBuilder && (
              <form onSubmit={handleSaveFormConfig} className="p-4 rounded-md bg-white border border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-slate-900">
                    Extra Drive Questions &amp; External Portal URL
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      setFormFieldsDraft((prev) => [...prev, createEmptyFormFieldDraft(prev.length)])
                    }
                  >
                    + Add Question
                  </Button>
                </div>
                <DriveFormFieldBuilder
                  fields={formFieldsDraft}
                  onChange={setFormFieldsDraft}
                  variant="muted"
                />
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
        </div>
      )}

      {activePanelSection === "reconcile" && (
        <div className="space-y-4">
          {/* 2. Company HR Sheet Reconciliation */}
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
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      2. {drive.company_name} Sheet
                    </div>
                    <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setSheetSource("csv")}
                        className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                          sheetSource === "csv" ? "bg-[#0A2E2B] text-white" : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Upload CSV
                      </button>
                      <button
                        type="button"
                        onClick={() => setSheetSource("gsheet")}
                        className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                          sheetSource === "gsheet" ? "bg-[#0A2E2B] text-white" : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Google Sheet
                      </button>
                    </div>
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

                  {sheetSource === "csv" ? (
                    <div>
                      <FieldLabel>Upload Company CSV (Zero OAuth)</FieldLabel>
                      <input type="file" accept=".csv,text/csv" onChange={handleCompanyCsvUpload} className="text-xs block" />
                      {companyFileName && (
                        <div className="text-xs text-emerald-700 mt-1">
                          Loaded {companyRows.length} row(s) from {companyFileName}
                        </div>
                      )}
                    </div>
                  ) : !isGoogleConnected ? (
                    <Alert tone="info">
                      Connect your Google account in{" "}
                      <Link to="/tpo/integrations" className="underline font-medium">
                        Google Workspace
                      </Link>{" "}
                      to inspect live Google Sheets, or switch to Upload CSV.
                    </Alert>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex gap-2 items-end">
                        <div className="flex-1">
                          <FieldLabel>Google Sheet URL or ID</FieldLabel>
                          <Input
                            value={companySheetUrl}
                            onChange={(e) => setCompanySheetUrl(e.target.value)}
                            placeholder="https://docs.google.com/spreadsheets/d/..."
                          />
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy !== null || !companySheetUrl.trim()}
                          onClick={handleInspectCompanyGoogleSheet}
                        >
                          {busy === "inspect-company-sheet" ? "Loading..." : "Load Tabs"}
                        </Button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {sheetTabs.length > 0 && (
                          <div>
                            <FieldLabel>Select Tab</FieldLabel>
                            <select
                              value={selectedSheetTab}
                              onChange={(e) => {
                                const tab = e.target.value;
                                setSelectedSheetTab(tab);
                                setCompanyRange(`${tab}!A1:Z2000`);
                              }}
                              className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs bg-white"
                            >
                              {sheetTabs.map((t) => (
                                <option key={t} value={t}>
                                  {t}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div className={sheetTabs.length > 0 ? "" : "sm:col-span-2"}>
                          <FieldLabel>Range</FieldLabel>
                          <Input value={companyRange} onChange={(e) => setCompanyRange(e.target.value)} />
                        </div>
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
                        className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] underline self-center mr-2"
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
        </div>
      )}

      {activePanelSection === "external" && (
        <div className="space-y-4">
          {/* 3A. All Active Links for This Drive */}
          <Card className="overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#0A2E2B]">My Links for {drive.title}</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  All registration forms, external portals, and synced sheets attached to this drive.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                className="h-8 px-3 py-0 sm:py-0 text-xs"
                onClick={() => {
                  setActivePanelSection("registration");
                  setShowBuilder(true);
                }}
              >
                {drive.externalFormUrl ? "Edit External URL" : "+ Attach External URL"}
              </Button>
            </div>

            {myDriveLinksCount === 0 ? (
              <EmptyState
                title="No links attached to this drive yet"
                description="Generate a Google Form in Tab 1, attach an external portal link, or link an existing Google Form below."
              />
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {googleFormUrl && (
                  <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 text-[#04786E] flex items-center justify-center shrink-0">
                        <Link2 className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-[#0A2E2B]">
                            {activeFormLink?.formTitle || `${drive.company_name} — Registration Form`}
                          </span>
                          <StatusDot tone="success">Drive Form</StatusDot>
                        </div>
                        <a
                          href={googleFormUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-xs text-[#04786E] hover:underline break-all mt-0.5 inline-block"
                        >
                          {googleFormUrl}
                        </a>
                        {activeFormLink && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Match by {activeFormLink.matchKey} &bull;{" "}
                            {activeFormLink.lastSyncedAt ? `Last synced ${formatDateTime(activeFormLink.lastSyncedAt)}` : "Not synced yet"}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0 sm:justify-end">
                      <Button
                        type="button"
                        variant="secondary"
                        className="h-8 px-2.5 py-0 sm:py-0 text-xs"
                        onClick={() => void handleCopyUrl("drive-form", googleFormUrl, "Google Form link")}
                      >
                        {copiedKey === "drive-form" ? <Check className="w-3.5 h-3.5 text-[#04786E]" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedKey === "drive-form" ? "Copied" : "Copy"}
                      </Button>
                      <a
                        href={googleFormUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-[#0A2E2B] hover:bg-slate-50 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open
                      </a>
                      {activeFormLink && (
                        <Button
                          type="button"
                          variant="secondary"
                          className="h-8 px-2.5 py-0 sm:py-0 text-xs"
                          disabled={busy !== null || !isGoogleConnected}
                          onClick={() => handleSyncExistingLink(activeFormLink.id)}
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${busy === `sync-${activeFormLink.id}` ? "animate-spin" : ""}`} />
                          {busy === `sync-${activeFormLink.id}` ? "Syncing..." : "Sync"}
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                {drive.externalFormUrl && (
                  <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 text-slate-600 flex items-center justify-center shrink-0">
                        <ExternalLink className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-[#0A2E2B]">External Company Application Portal</span>
                          <StatusDot tone="info">
                            {drive.requiresExternalConfirmation ? "Confirmation Tracked" : "External Link"}
                          </StatusDot>
                        </div>
                        <a
                          href={drive.externalFormUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-xs text-[#04786E] hover:underline break-all mt-0.5 inline-block"
                        >
                          {drive.externalFormUrl}
                        </a>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0 sm:justify-end">
                      <Button
                        type="button"
                        variant="secondary"
                        className="h-8 px-2.5 py-0 sm:py-0 text-xs"
                        onClick={() => void handleCopyUrl("ext-form", drive.externalFormUrl!, "External application link")}
                      >
                        {copiedKey === "ext-form" ? <Check className="w-3.5 h-3.5 text-[#04786E]" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedKey === "ext-form" ? "Copied" : "Copy"}
                      </Button>
                      <a
                        href={drive.externalFormUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-[#0A2E2B] hover:bg-slate-50 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open
                      </a>
                    </div>
                  </div>
                )}

                {lastSheetUrl && (
                  <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/70 text-[#04786E] flex items-center justify-center shrink-0">
                        <FileSpreadsheet className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-[#0A2E2B]">
                            Placement Workbook{lastSheetTab ? ` (${lastSheetTab})` : ""}
                          </span>
                          <StatusDot tone="success">Google Sheet</StatusDot>
                        </div>
                        <a
                          href={lastSheetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-xs text-[#04786E] hover:underline break-all mt-0.5 inline-block"
                        >
                          {lastSheetUrl}
                        </a>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0 sm:justify-end">
                      <Button
                        type="button"
                        variant="secondary"
                        className="h-8 px-2.5 py-0 sm:py-0 text-xs"
                        onClick={() => void handleCopyUrl("sheet-url", lastSheetUrl, "Google Sheet link")}
                      >
                        {copiedKey === "sheet-url" ? <Check className="w-3.5 h-3.5 text-[#04786E]" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedKey === "sheet-url" ? "Copied" : "Copy"}
                      </Button>
                      <a
                        href={lastSheetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-[#0A2E2B] hover:bg-slate-50 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open
                      </a>
                    </div>
                  </div>
                )}

                {driveFormLinks
                  .filter((l) => l.id !== activeFormLink?.id)
                  .map((l) => {
                    const linkTarget = l.responderUri || `https://docs.google.com/forms/d/${encodeURIComponent(l.formId)}/viewform`;
                    return (
                      <div key={l.id} className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 text-[#04786E] flex items-center justify-center shrink-0">
                            <Link2 className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-[#0A2E2B]">{l.formTitle}</div>
                            <a
                              href={linkTarget}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-mono text-xs text-[#04786E] hover:underline break-all mt-0.5 inline-block"
                            >
                              {linkTarget}
                            </a>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Match by {l.matchKey} &bull; {l.lastSyncedAt ? `Last synced ${formatDateTime(l.lastSyncedAt)}` : "Never synced"}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0 sm:justify-end">
                          <Button
                            type="button"
                            variant="secondary"
                            className="h-8 px-2.5 py-0 sm:py-0 text-xs"
                            onClick={() => void handleCopyUrl(`link-${l.id}`, linkTarget, "Google Form link")}
                          >
                            {copiedKey === `link-${l.id}` ? <Check className="w-3.5 h-3.5 text-[#04786E]" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedKey === `link-${l.id}` ? "Copied" : "Copy"}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            className="h-8 px-2.5 py-0 sm:py-0 text-xs"
                            disabled={busy !== null || !isGoogleConnected}
                            onClick={() => handleSyncExistingLink(l.id)}
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${busy === `sync-${l.id}` ? "animate-spin" : ""}`} />
                            {busy === `sync-${l.id}` ? "Syncing..." : "Sync"}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </Card>

          {/* 3B. Link Another Google Form + Quick-Pick From Workspace Links */}
          <Card className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#0A2E2B]">Link Existing Google Form</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Paste any college Google Form link or pick one of your existing Google Workspace forms below.
                </p>
              </div>
              {!isGoogleConnected && (
                <Link
                  to="/tpo/integrations"
                  className="inline-flex items-center gap-1 h-8 px-3 rounded-md bg-[#0A2E2B] text-white text-xs font-medium hover:bg-[#0F423E] whitespace-nowrap"
                >
                  {googleStatus?.connection ? "Reconnect Google Account" : "Connect Google Workspace"}
                </Link>
              )}
            </div>

            {otherWorkspaceLinks.length > 0 && (
              <div className="border border-slate-200/85 rounded-lg overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50/80 border-b border-slate-200/75 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Other Google Forms in Your Workspace ({otherWorkspaceLinks.length})
                </div>
                <div className="divide-y divide-slate-100 text-xs max-h-56 overflow-y-auto">
                  {otherWorkspaceLinks.map((l) => {
                    const targetUrl =
                      l.responderUri || `https://docs.google.com/forms/d/${encodeURIComponent(l.formId)}/edit`;
                    return (
                      <div key={l.id} className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/60">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{l.driveTitle}</div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">{targetUrl}</div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            type="button"
                            variant="secondary"
                            className="h-7 px-2.5 py-0 sm:py-0 text-[11px]"
                            onClick={() => void handleCopyUrl(`ws-${l.id}`, targetUrl, "Google Form link")}
                          >
                            {copiedKey === `ws-${l.id}` ? "Copied" : "Copy"}
                          </Button>
                          <a
                            href={targetUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center h-7 px-2.5 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-[#0A2E2B] hover:bg-slate-50"
                          >
                            Open
                          </a>
                          {isGoogleConnected && (
                            <Button
                              type="button"
                              variant="secondary"
                              className="h-7 px-2.5 py-0 sm:py-0 text-[11px]"
                              onClick={() => setFormUrl(targetUrl)}
                            >
                              Select
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {isGoogleConnected && (
              <form onSubmit={handleLinkAndSyncForm} className="space-y-3 pt-1">
                <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
                  <div className="flex-1">
                    <FieldLabel>Google Form Edit URL or Form ID</FieldLabel>
                    <Input
                      value={formUrl}
                      onChange={(e) => setFormUrl(e.target.value)}
                      placeholder="https://docs.google.com/forms/d/..."
                    />
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy !== null || !formUrl.trim()}
                    onClick={handleInspectForm}
                  >
                    {busy === "inspect-form" ? "Loading..." : "Inspect Questions"}
                  </Button>
                </div>

                {formQuestions.length > 0 && (
                  <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-lg space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <FieldLabel>Match Students By</FieldLabel>
                        <select
                          value={formMatchKey}
                          onChange={(e) => setFormMatchKey(e.target.value as "email" | "roll_number")}
                          className="w-full px-3 py-2 border border-slate-200 rounded-md text-sm bg-white"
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
                          className="w-full px-3 py-2 border border-slate-200 rounded-md text-sm bg-white"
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
      )}
    </div>
  );
}
