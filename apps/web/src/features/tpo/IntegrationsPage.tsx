import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  FeedbackBanners,
  FieldLabel,
  Input,
  PageHeader,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { downloadCsv, formatDateTime, formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface GoogleStatusData {
  oauth_configured: boolean;
  callback_url: string;
  connection: {
    id: string;
    googleEmail: string;
    status: string;
    scopes: string[];
    lastError: string | null;
    updatedAt: string;
  } | null;
  form_links: Array<{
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
  }>;
  recent_logs: Array<{
    id: string;
    operationType: string;
    sourceRef: string | null;
    targetRef: string | null;
    matchedCount: number;
    createdCount: number;
    skippedCount: number;
    createdAt: string;
  }>;
}

interface DriveOption {
  id: string;
  title: string;
  company_name: string;
}

interface CombineResult {
  headers: string[];
  rows: Array<Record<string, string>>;
  stats: {
    left_count: number;
    right_count: number;
    matched_count: number;
    combined_count: number;
    roster_matched_count: number;
  };
  pushed_sheet: { spreadsheet_id: string; spreadsheet_url: string } | null;
}

function parseCsvRecords(raw: string): Array<Record<string, string>> {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0]!.split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  return lines.slice(1).map((line) => {
    const cols = line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? "";
    });
    return obj;
  });
}

export function IntegrationsPage() {
  const [params] = useSearchParams();
  const [tab, setTab] = useState<"account" | "combine" | "import" | "forms">("combine");
  const [statusData, setStatusData] = useState<GoogleStatusData | null>(null);
  const [drives, setDrives] = useState<DriveOption[]>([]);
  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  // Sheet Combiner state (supports CSV uploads OR connected Google Sheets)
  const [leftLabel, setLeftLabel] = useState("Form 1 (Registration)");
  const [rightLabel, setRightLabel] = useState("Form 2 (Company Confirmation)");
  const [leftRows, setLeftRows] = useState<Array<Record<string, string>>>([]);
  const [rightRows, setRightRows] = useState<Array<Record<string, string>>>([]);
  const [leftSheetUrl, setLeftSheetUrl] = useState("");
  const [rightSheetUrl, setRightSheetUrl] = useState("");
  const [leftRange, setLeftRange] = useState("Form Responses 1!A1:Z2000");
  const [rightRange, setRightRange] = useState("Form Responses 1!A1:Z2000");
  const [matchOn, setMatchOn] = useState<"email" | "roll_number">("email");
  const [leftKeyCol, setLeftKeyCol] = useState("Email");
  const [rightKeyCol, setRightKeyCol] = useState("Email");
  const [joinType, setJoinType] = useState<"outer" | "inner" | "left">("outer");
  const [enrichRoster, setEnrichRoster] = useState(true);
  const [pushGoogleTitle, setPushGoogleTitle] = useState("");
  const [combineResult, setCombineResult] = useState<CombineResult | null>(null);

  // Google Sheet Student Import state
  const [importSheetUrl, setImportSheetUrl] = useState("");
  const [importTabs, setImportTabs] = useState<string[]>([]);
  const [importSelectedTab, setImportSelectedTab] = useState("");
  const [importCols, setImportCols] = useState<string[]>([]);
  const [colRoll, setColRoll] = useState("roll_number");
  const [colName, setColName] = useState("full_name");
  const [colEmail, setColEmail] = useState("email");
  const [colDept, setColDept] = useState("department_code");
  const [colYear, setColYear] = useState("graduation_year");
  const [colCgpa, setColCgpa] = useState("current_cgpa");
  const [colBacklogs, setColBacklogs] = useState("active_backlogs");
  const [importReport, setImportReport] = useState<{
    dry_run: boolean;
    created_or_valid_count: number;
    skipped_count: number;
    results: Array<{ roll_number: string; email: string; status: string; reason?: string }>;
  } | null>(null);

  // Google Form Link state
  const [selectedDriveId, setSelectedDriveId] = useState("");
  const [formUrl, setFormUrl] = useState("");
  const [formQuestions, setFormQuestions] = useState<
    Array<{ question_id: string; title: string; type: string; required: boolean }>
  >([]);
  const [formMatchKey, setFormMatchKey] = useState<"email" | "roll_number">("email");
  const [identityQuestionId, setIdentityQuestionId] = useState("");
  const [autoConfirmExternal, setAutoConfirmExternal] = useState(false);

  const load = useCallback(() => {
    Promise.all([
      apiRequest<{ data: GoogleStatusData }>("/api/v1/integrations/google/status"),
      apiRequest<{ data: DriveOption[] }>("/api/v1/drives"),
    ])
      .then(([st, dr]) => {
        setStatusData(st.data);
        setDrives(dr.data);
        setSelectedDriveId((prev) => prev || dr.data[0]?.id || "");
      })
      .catch((err) => showError(err, "Failed to load integration status."));
  }, [showError]);

  useEffect(() => {
    load();
    if (params.get("google") === "connected") {
      showNotice("Google account connected cleanly with least-privilege permissions.");
      setTab("account");
    } else if (params.get("google_error")) {
      showError(new Error(params.get("google_error")!), `Google sign-in returned: ${params.get("google_error")}`);
      setTab("account");
    }
  }, [load, params, showError, showNotice]);

  async function handleConnectGoogle() {
    if (busy) return;
    setBusy("connect-google");
    try {
      const res = await apiRequest<{ data: { auth_url: string } }>("/api/v1/integrations/google/connect-url");
      window.location.href = res.data.auth_url;
    } catch (err) {
      showError(err, "Unable to start Google OAuth connection.");
      setBusy(null);
    }
  }

  async function handleDisconnectGoogle() {
    if (busy) return;
    setBusy("disconnect-google");
    try {
      await apiRequest("/api/v1/integrations/google/disconnect", { method: "POST" });
      showNotice("Google account disconnected and encrypted tokens removed.");
      load();
    } catch (err) {
      showError(err, "Failed to disconnect Google account.");
    } finally {
      setBusy(null);
    }
  }

  function handleCsvFile(side: "left" | "right", e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCsvRecords(String(reader.result ?? ""));
      const cols = parsed[0] ? Object.keys(parsed[0]) : [];
      if (side === "left") {
        setLeftRows(parsed);
        const matchCol = cols.find((c) => /email|roll/i.test(c)) ?? cols[0] ?? "Email";
        setLeftKeyCol(matchCol);
      } else {
        setRightRows(parsed);
        const matchCol = cols.find((c) => /email|roll/i.test(c)) ?? cols[0] ?? "Email";
        setRightKeyCol(matchCol);
      }
      showNotice(`Loaded ${parsed.length} row(s) from ${file.name}.`);
    };
    reader.readAsText(file);
  }

  async function handleCombineSheets(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("combine");
    try {
      const res = await apiRequest<{ data: CombineResult }>("/api/v1/integrations/sheets/combine", {
        method: "POST",
        body: JSON.stringify({
          left_label: leftLabel,
          right_label: rightLabel,
          left_rows: leftSheetUrl ? undefined : leftRows,
          right_rows: rightSheetUrl ? undefined : rightRows,
          left_google_sheet: leftSheetUrl ? { spreadsheet_id: leftSheetUrl, range: leftRange } : undefined,
          right_google_sheet: rightSheetUrl ? { spreadsheet_id: rightSheetUrl, range: rightRange } : undefined,
          match_on: matchOn,
          left_key_column: leftKeyCol,
          right_key_column: rightKeyCol,
          join_type: joinType,
          enrich_from_roster: enrichRoster,
          push_to_google_title: pushGoogleTitle.trim() || undefined,
        }),
      });
      setCombineResult(res.data);
      showNotice(
        res.data.pushed_sheet
          ? `Combined ${res.data.stats.combined_count} row(s) and exported to Google Sheets!`
          : `Combined ${res.data.stats.combined_count} row(s) (${res.data.stats.matched_count} matched across sheets).`
      );
      load();
    } catch (err) {
      showError(err, "Failed to combine sheets.");
    } finally {
      setBusy(null);
    }
  }

  async function handleInspectImportSheet() {
    if (busy || !importSheetUrl.trim()) return;
    setBusy("inspect-import");
    try {
      const encoded = encodeURIComponent(importSheetUrl.trim());
      const res = await apiRequest<{
        data: { tabs: string[]; sample_rows: Array<Record<string, string>> };
      }>(`/api/v1/integrations/google/spreadsheets/${encoded}`);
      setImportTabs(res.data.tabs);
      setImportSelectedTab(res.data.tabs[0] ?? "Sheet1");
      const cols = res.data.sample_rows[0] ? Object.keys(res.data.sample_rows[0]) : [];
      setImportCols(cols);
      showNotice(`Loaded ${res.data.tabs.length} tab(s) from Google Sheet.`);
    } catch (err) {
      showError(err, "Unable to inspect Google Sheet.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRunGoogleImport(dryRun: boolean) {
    if (busy || !importSheetUrl.trim() || !importSelectedTab) return;
    setBusy(dryRun ? "dry-import" : "commit-import");
    try {
      const res = await apiRequest<{ data: typeof importReport }>(
        `/api/v1/integrations/sheets/import-students?dry_run=${dryRun ? "true" : "false"}`,
        {
          method: "POST",
          body: JSON.stringify({
            spreadsheet_id: importSheetUrl.trim(),
            range: `${importSelectedTab}!A1:Z2000`,
            mapping: {
              roll_number: colRoll,
              full_name: colName,
              email: colEmail,
              department_code: colDept,
              graduation_year: colYear,
              current_cgpa: colCgpa || undefined,
              active_backlogs: colBacklogs || undefined,
            },
          }),
        }
      );
      setImportReport(res.data);
      showNotice(
        dryRun
          ? `Dry run checked: ${res.data?.created_or_valid_count ?? 0} valid, ${res.data?.skipped_count ?? 0} skipped.`
          : `Imported ${res.data?.created_or_valid_count ?? 0} students into college directory.`
      );
      if (!dryRun) load();
    } catch (err) {
      showError(err, "Google Sheet student import failed.");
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
      showNotice(`Loaded ${res.data.questions.length} question(s) from Google Form.`);
    } catch (err) {
      showError(err, "Unable to inspect Google Form.");
    } finally {
      setBusy(null);
    }
  }

  async function handleLinkAndSyncForm(e: FormEvent) {
    e.preventDefault();
    if (busy || !selectedDriveId || !formUrl.trim()) return;
    setBusy("link-form");
    try {
      const linkRes = await apiRequest<{ data: { id: string } }>("/api/v1/integrations/google/forms/link", {
        method: "POST",
        body: JSON.stringify({
          drive_id: selectedDriveId,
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
      showNotice(
        `Linked & synced form: ${syncRes.data.matched} matched, ${syncRes.data.created} applications created, ${syncRes.data.skipped} skipped.`
      );
      load();
    } catch (err) {
      showError(err, "Failed to link or sync Google Form.");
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
      showNotice(`Synced responses: ${res.data.matched} matched, ${res.data.created} created, ${res.data.skipped} skipped.`);
      load();
    } catch (err) {
      showError(err, "Form sync failed.");
    } finally {
      setBusy(null);
    }
  }

  const isGoogleConnected = statusData?.connection?.status === "active";

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Google Sheets, Forms & Combiner"
        description="Combine multiple registration/company sheets, enrich with verified college records, and sync Google Sheets/Forms using least-privilege college OAuth."
      />

      <FeedbackBanners error={error} notice={notice} />

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "combine", label: "Combine Sheets" },
          { id: "account", label: isGoogleConnected ? "Google Account (Connected)" : "Google Account" },
          { id: "import", label: "Import Students from Sheet" },
          { id: "forms", label: "Sync Google Forms", count: statusData?.form_links.length ?? 0 },
        ]}
      />

      {tab === "combine" && (
        <div className="space-y-6">
          <Card className="p-6">
            <h2 className="text-base font-semibold text-slate-900 mb-1">Combine Form / Company Sheets</h2>
            <p className="text-sm text-slate-500 mb-4">
              Merge two CSV exports or connected Google Sheets (for example, Student Registration Form + Company HR Confirmation Sheet) and enrich with your verified Dept, Batch, CGPA, and Offer data.
            </p>

            <form onSubmit={handleCombineSheets} className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-2.5">
                  <FieldLabel>Sheet A Name</FieldLabel>
                  <Input value={leftLabel} onChange={(e) => setLeftLabel(e.target.value)} />
                  <FieldLabel>Upload CSV File (Zero OAuth)</FieldLabel>
                  <input type="file" accept=".csv,text/csv" onChange={(e) => handleCsvFile("left", e)} className="text-xs" />
                  <div className="text-xs text-slate-500">{leftRows.length} CSV row(s) loaded</div>
                  {isGoogleConnected && (
                    <div className="pt-2 border-t border-slate-200 space-y-2">
                      <FieldLabel>Or Google Sheet URL / ID</FieldLabel>
                      <Input
                        value={leftSheetUrl}
                        onChange={(e) => setLeftSheetUrl(e.target.value)}
                        placeholder="https://docs.google.com/spreadsheets/d/..."
                      />
                      {leftSheetUrl && (
                        <Input value={leftRange} onChange={(e) => setLeftRange(e.target.value)} placeholder="Sheet1!A1:Z2000" />
                      )}
                    </div>
                  )}
                  <FieldLabel>Match Column in Sheet A</FieldLabel>
                  <Input value={leftKeyCol} onChange={(e) => setLeftKeyCol(e.target.value)} placeholder="Email or Roll Number" />
                </div>

                <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-2.5">
                  <FieldLabel>Sheet B Name</FieldLabel>
                  <Input value={rightLabel} onChange={(e) => setRightLabel(e.target.value)} />
                  <FieldLabel>Upload CSV File (Zero OAuth)</FieldLabel>
                  <input type="file" accept=".csv,text/csv" onChange={(e) => handleCsvFile("right", e)} className="text-xs" />
                  <div className="text-xs text-slate-500">{rightRows.length} CSV row(s) loaded</div>
                  {isGoogleConnected && (
                    <div className="pt-2 border-t border-slate-200 space-y-2">
                      <FieldLabel>Or Google Sheet URL / ID</FieldLabel>
                      <Input
                        value={rightSheetUrl}
                        onChange={(e) => setRightSheetUrl(e.target.value)}
                        placeholder="https://docs.google.com/spreadsheets/d/..."
                      />
                      {rightSheetUrl && (
                        <Input value={rightRange} onChange={(e) => setRightRange(e.target.value)} placeholder="Sheet1!A1:Z2000" />
                      )}
                    </div>
                  )}
                  <FieldLabel>Match Column in Sheet B</FieldLabel>
                  <Input value={rightKeyCol} onChange={(e) => setRightKeyCol(e.target.value)} placeholder="Email or Roll Number" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <FieldLabel>Match Key Type</FieldLabel>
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
                  <FieldLabel>Combine Mode</FieldLabel>
                  <select
                    value={joinType}
                    onChange={(e) => setJoinType(e.target.value as "outer" | "inner" | "left")}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="outer">Include All Rows (Highlight Missing)</option>
                    <option value="inner">Only Matched in Both Sheets</option>
                    <option value="left">All from Sheet A + Matches from B</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 pb-2">
                  <input type="checkbox" checked={enrichRoster} onChange={(e) => setEnrichRoster(e.target.checked)} />
                  Enrich with Verified College Roster (Dept, Batch, CGPA)
                </label>
              </div>

              {isGoogleConnected && (
                <div className="max-w-md">
                  <FieldLabel>Optional: Push Combined Output to New Google Sheet Title</FieldLabel>
                  <Input
                    value={pushGoogleTitle}
                    onChange={(e) => setPushGoogleTitle(e.target.value)}
                    placeholder="e.g. Acme Drive Combined Final List"
                  />
                </div>
              )}

              <Button type="submit" disabled={busy !== null}>
                {busy === "combine" ? "Combining Sheets..." : "Combine & Preview"}
              </Button>
            </form>
          </Card>

          {combineResult && (
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-slate-900">
                  Combined Result ({combineResult.stats.combined_count} rows • {combineResult.stats.matched_count} matched across sheets •{" "}
                  {combineResult.stats.roster_matched_count} verified in roster)
                </div>
                <div className="flex gap-2">
                  {combineResult.pushed_sheet && (
                    <a
                      href={combineResult.pushed_sheet.spreadsheet_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-medium text-blue-900 underline self-center mr-2"
                    >
                      Open in Google Sheets &rarr;
                    </a>
                  )}
                  <Button
                    variant="secondary"
                    onClick={() =>
                      downloadCsv(
                        "combined-sheets.csv",
                        combineResult.headers,
                        combineResult.rows.map((r) => combineResult.headers.map((h) => r[h] ?? ""))
                      )
                    }
                  >
                    Download Combined CSV
                  </Button>
                </div>
              </div>
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                    <tr>
                      {combineResult.headers.slice(0, 12).map((h) => (
                        <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {combineResult.rows.slice(0, 50).map((row, idx) => (
                      <tr key={idx}>
                        {combineResult.headers.slice(0, 12).map((h) => (
                          <td key={h} className="px-3 py-2 whitespace-nowrap text-slate-700">
                            {row[h] || "—"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {tab === "account" && (
        <div className="space-y-6 max-w-3xl">
          <Card className="p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">College Google OAuth Connection</h2>
                <p className="text-sm text-slate-500 mt-1">
                  Uses least-privilege scopes (<span className="font-mono text-xs">drive.file</span>,{" "}
                  <span className="font-mono text-xs">spreadsheets.readonly</span>,{" "}
                  <span className="font-mono text-xs">forms.responses.readonly</span>). CampusSphere never accesses unrelated Google Drive files, and tokens are AES-GCM encrypted per college.
                </p>
              </div>
              <Badge tone={isGoogleConnected ? "success" : "neutral"}>
                {isGoogleConnected ? "Connected" : "Not Connected"}
              </Badge>
            </div>

            {statusData && !statusData.oauth_configured && (
              <Alert tone="info">
                Google Cloud OAuth client credentials (<span className="font-mono text-xs">GOOGLE_CLIENT_ID</span> &amp;{" "}
                <span className="font-mono text-xs">GOOGLE_CLIENT_SECRET</span>) are not set on the API Worker yet. CSV Sheet Combiner and Native Shareable Drive Forms work without them; add those two Worker secrets to enable live Google Sign-In. Redirect URI to register:{" "}
                <span className="font-mono text-xs">{statusData.callback_url}</span>
              </Alert>
            )}

            {statusData?.connection ? (
              <div className="p-4 rounded-md bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <div className="font-medium text-slate-900">{statusData.connection.googleEmail}</div>
                  <div className="text-xs text-slate-500">
                    Status: {formatLabel(statusData.connection.status)} &bull; Updated {formatDateTime(statusData.connection.updatedAt)}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={busy !== null || !statusData.oauth_configured} onClick={handleConnectGoogle}>
                    Reconnect
                  </Button>
                  <Button variant="danger" disabled={busy !== null} onClick={handleDisconnectGoogle}>
                    Disconnect
                  </Button>
                </div>
              </div>
            ) : (
              <Button disabled={busy !== null || !statusData?.oauth_configured} onClick={handleConnectGoogle}>
                {busy === "connect-google" ? "Redirecting to Google..." : "Connect TPO Google Account"}
              </Button>
            )}
          </Card>

          <Card className="p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Recent Sync Activity</h3>
            {!statusData || statusData.recent_logs.length === 0 ? (
              <EmptyState title="No integration runs recorded yet" />
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {statusData.recent_logs.map((l) => (
                  <li key={l.id} className="py-2.5 flex justify-between gap-2">
                    <div>
                      <span className="font-medium text-slate-900">{formatLabel(l.operationType)}</span>{" "}
                      <span className="text-slate-500">{l.sourceRef ?? ""}</span>
                    </div>
                    <div className="text-slate-600 tabular-nums">
                      Matched {l.matchedCount} &bull; Created {l.createdCount} &bull; Skipped {l.skippedCount}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {tab === "import" && (
        <Card className="p-6 max-w-3xl space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Import Students from Google Sheet</h2>
          {!isGoogleConnected ? (
            <Alert tone="info">Connect your TPO Google Account in the Google Account tab first (or use CSV Bulk Import in Students).</Alert>
          ) : (
            <div className="space-y-4">
              <div className="flex gap-2 items-end">
                <div className="flex-1">
                  <FieldLabel>Google Sheet URL or Spreadsheet ID</FieldLabel>
                  <Input
                    value={importSheetUrl}
                    onChange={(e) => setImportSheetUrl(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                  />
                </div>
                <Button variant="secondary" disabled={busy !== null || !importSheetUrl.trim()} onClick={handleInspectImportSheet}>
                  {busy === "inspect-import" ? "Loading..." : "Load Tabs & Columns"}
                </Button>
              </div>

              {importTabs.length > 0 && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <FieldLabel>Sheet Tab</FieldLabel>
                      <select
                        value={importSelectedTab}
                        onChange={(e) => setImportSelectedTab(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                      >
                        {importTabs.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <FieldLabel>Roll No Column</FieldLabel>
                      <Input value={colRoll} onChange={(e) => setColRoll(e.target.value)} list="gs-cols" />
                    </div>
                    <div>
                      <FieldLabel>Full Name Column</FieldLabel>
                      <Input value={colName} onChange={(e) => setColName(e.target.value)} list="gs-cols" />
                    </div>
                    <div>
                      <FieldLabel>Email Column</FieldLabel>
                      <Input value={colEmail} onChange={(e) => setColEmail(e.target.value)} list="gs-cols" />
                    </div>
                    <div>
                      <FieldLabel>Dept Code Column</FieldLabel>
                      <Input value={colDept} onChange={(e) => setColDept(e.target.value)} list="gs-cols" />
                    </div>
                    <div>
                      <FieldLabel>Grad Year Column</FieldLabel>
                      <Input value={colYear} onChange={(e) => setColYear(e.target.value)} list="gs-cols" />
                    </div>
                    <div>
                      <FieldLabel>CGPA Column</FieldLabel>
                      <Input value={colCgpa} onChange={(e) => setColCgpa(e.target.value)} list="gs-cols" />
                    </div>
                    <div>
                      <FieldLabel>Backlogs Column</FieldLabel>
                      <Input value={colBacklogs} onChange={(e) => setColBacklogs(e.target.value)} list="gs-cols" />
                    </div>
                    <datalist id="gs-cols">
                      {importCols.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>

                  <div className="flex gap-2">
                    <Button variant="secondary" disabled={busy !== null} onClick={() => handleRunGoogleImport(true)}>
                      Dry-Run Preview
                    </Button>
                    <Button disabled={busy !== null} onClick={() => handleRunGoogleImport(false)}>
                      Commit Student Import
                    </Button>
                  </div>
                </>
              )}

              {importReport && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-1">
                  <div className="font-semibold text-slate-900">
                    {importReport.dry_run ? "Dry Run" : "Committed"}: {importReport.created_or_valid_count} valid/created,{" "}
                    {importReport.skipped_count} skipped
                  </div>
                  {importReport.results
                    .filter((r) => r.status === "skipped")
                    .slice(0, 15)
                    .map((r, i) => (
                      <div key={i} className="text-rose-700">
                        {r.roll_number} ({r.email}): {r.reason}
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {tab === "forms" && (
        <div className="space-y-6 max-w-3xl">
          <Card className="p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Link Existing Google Form to a Campus Drive</h2>
            <p className="text-sm text-slate-500">
              Responses are matched to verified college students and routed into the TPO Dashboard and Department-scoped Coordinator views automatically.
            </p>
            {!isGoogleConnected ? (
              <Alert tone="info">Connect your TPO Google Account in the Google Account tab to pull Google Form responses.</Alert>
            ) : (
              <form onSubmit={handleLinkAndSyncForm} className="space-y-3.5">
                <div>
                  <FieldLabel>Target CampusSphere Drive</FieldLabel>
                  <select
                    value={selectedDriveId}
                    onChange={(e) => setSelectedDriveId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    {drives.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.company_name} — {d.title}
                      </option>
                    ))}
                  </select>
                </div>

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
                        <FieldLabel>Identity Question (if not using Google verified email)</FieldLabel>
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
                      Also mark External Company Form Confirmed when a response matches
                    </label>
                    <Button type="submit" disabled={busy !== null}>
                      {busy === "link-form" ? "Linking & Syncing..." : "Link Form & Sync Responses Now"}
                    </Button>
                  </div>
                )}
              </form>
            )}
          </Card>

          <Card className="p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Linked Google Forms</h3>
            {!statusData || statusData.form_links.length === 0 ? (
              <EmptyState title="No Google Forms linked yet" />
            ) : (
              <div className="divide-y divide-slate-100 text-sm">
                {statusData.form_links.map((l) => (
                  <div key={l.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-slate-900">
                        {l.formTitle} &rarr; <span className="text-slate-600">{l.driveTitle}</span>
                      </div>
                      <div className="text-xs text-slate-500">
                        Match by {l.matchKey} &bull; Last synced:{" "}
                        {l.lastSyncedAt ? formatDateTime(l.lastSyncedAt) : "Never"}
                      </div>
                    </div>
                    <Button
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
          </Card>
        </div>
      )}
    </WorkspaceLayout>
  );
}
