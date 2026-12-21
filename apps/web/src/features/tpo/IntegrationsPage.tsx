import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Alert,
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
import { downloadCsv, formatDateTime, formatLabel, parseCsvRecords } from "../../lib/format.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface GoogleStatusData {
  oauth_configured: boolean;
  callback_url: string;
  can_generate_forms?: boolean;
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
    driveId?: string | null;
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

export function IntegrationsPage() {
  const [params] = useSearchParams();
  const [tab, setTab] = useState<"hub" | "utility-combine">("hub");
  const [statusData, setStatusData] = useState<GoogleStatusData | null>(null);
  const [loading, setLoading] = useState(true);
  const [drives, setDrives] = useState<DriveOption[]>([]);
  const [jumpDriveId, setJumpDriveId] = useState("");
  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  // Standalone 2-sheet ad-hoc merge state
  const [leftLabel, setLeftLabel] = useState("Sheet A");
  const [rightLabel, setRightLabel] = useState("Sheet B");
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

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiRequest<{ data: GoogleStatusData }>("/api/v1/integrations/google/status"),
      apiRequest<{ data: DriveOption[] }>("/api/v1/drives"),
    ])
      .then(([st, dr]) => {
        const driveList = Array.isArray(dr?.data) ? dr.data : [];
        setStatusData(st?.data ?? null);
        setDrives(driveList);
        setJumpDriveId((prev) => prev || driveList[0]?.id || "");
      })
      .catch((err) => showError(err, "Failed to load Google Workspace status."))
      .finally(() => setLoading(false));
  }, [showError]);

  useEffect(() => {
    load();
    if (params.get("google") === "connected") {
      showNotice("Google account connected cleanly with least-privilege permissions.");
      setTab("hub");
    } else if (params.get("google_error")) {
      showError(new Error(params.get("google_error")!), `Google sign-in returned: ${params.get("google_error")}`);
      setTab("hub");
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

  const isGoogleConnected = statusData?.connection?.status === "active";

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Google Workspace Hub"
        description="Manage college Google OAuth credentials, monitor Google Form syncs across placement drives, and inspect sync audit logs."
      />

      <FeedbackBanners error={error} notice={notice} />

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "hub", label: isGoogleConnected ? "Workspace Connection & Syncs (Active)" : "Workspace Connection & Syncs" },
          { id: "utility-combine", label: "Ad-hoc 2-Sheet Merge" },
        ]}
      />

      {tab === "hub" &&
        (loading && !statusData ? (
          <LoadingCard label="Loading Google Workspace connection & sync logs..." rows={4} />
        ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">College Google OAuth Connection</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    OAuth scopes (<span className="font-mono">drive.file</span>,{" "}
                    <span className="font-mono">spreadsheets.readonly</span>,{" "}
                    <span className="font-mono">forms.body</span>,{" "}
                    <span className="font-mono">forms.responses.readonly</span>). Tokens are AES-GCM encrypted and strictly isolated per college.
                  </p>
                </div>
                <Badge tone={isGoogleConnected ? "success" : "neutral"}>
                  {isGoogleConnected ? "Connected" : "Not Connected"}
                </Badge>
              </div>

              {statusData && !statusData.oauth_configured && (
                <Alert tone="info">
                  Add <span className="font-mono text-xs">GOOGLE_CLIENT_ID</span> &amp;{" "}
                  <span className="font-mono text-xs">GOOGLE_CLIENT_SECRET</span> secrets to enable OAuth. CSV Sheet Reconciliation and Native Shareable Drive Forms work without OAuth.
                </Alert>
              )}

              {statusData?.connection ? (
                <div className="space-y-3">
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
                  {statusData.can_generate_forms === false && (
                    <Alert tone="info">
                      Click <span className="font-semibold">Reconnect</span> to grant Google Form creation permission (<code className="font-mono text-xs">forms.body</code>) so new drives automatically generate a shareable Google Form URL.
                    </Alert>
                  )}
                </div>
              ) : (
                <Button disabled={busy !== null || !statusData?.oauth_configured} onClick={handleConnectGoogle}>
                  {busy === "connect-google" ? "Redirecting to Google..." : "Connect TPO Google Account"}
                </Button>
              )}
            </Card>

            <Card className="p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Where Workflows Live Now</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Sheets, forms, and exports run directly inside the placement workflows they belong to:
                </p>
              </div>

              <div className="space-y-3 text-xs">
                <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-2">
                  <div className="font-semibold text-slate-900">Drive Forms, Exports &amp; Company Sheet Reconciliation</div>
                  <p className="text-slate-600">
                    Reconcile a Company HR shortlist directly against a Drive&apos;s live applicants &amp; verified roster inside{" "}
                    <span className="font-medium">Drives &amp; Offers</span>.
                  </p>
                  {drives.length > 0 ? (
                    <div className="flex flex-wrap gap-2 items-center pt-1">
                      <select
                        value={jumpDriveId}
                        onChange={(e) => setJumpDriveId(e.target.value)}
                        className="flex-1 min-w-44 px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-xs"
                      >
                        {drives.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.company_name} — {d.title}
                          </option>
                        ))}
                      </select>
                      <Link
                        to={`/tpo/drives?driveId=${jumpDriveId}&tab=forms-sheets`}
                        className="px-3 py-1.5 rounded-md bg-slate-900 text-white font-medium hover:bg-slate-800 whitespace-nowrap"
                      >
                        Open Drive Forms &amp; Sheets &rarr;
                      </Link>
                    </div>
                  ) : (
                    <Link to="/tpo/drives" className="text-blue-900 font-medium underline inline-block">
                      Go to Drives &amp; Offers &rarr;
                    </Link>
                  )}
                </div>

                <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">Student Directory Import (CSV or Google Sheet)</div>
                    <p className="text-slate-600 mt-0.5">Import or validate batches directly from CSV or Google Sheets.</p>
                  </div>
                  <Link
                    to="/tpo/students"
                    className="px-3 py-1.5 rounded-md border border-slate-300 bg-white font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    Open Students &rarr;
                  </Link>
                </div>
              </div>
            </Card>
          </div>

          <Card className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Linked Google Forms Across Drives ({statusData?.form_links.length ?? 0})
              </h3>
            </div>
            {!statusData || statusData.form_links.length === 0 ? (
              <EmptyState
                title="No Google Forms linked to drives yet"
                description="Open any drive's Forms & Company Sheets tab in Drives & Offers to link a Google Form."
              />
            ) : (
              <div className="divide-y divide-slate-100 text-sm">
                {statusData.form_links.map((l) => (
                  <div key={l.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 break-words">
                        {l.formTitle} &rarr; <span className="text-slate-600">{l.driveTitle}</span>
                      </div>
                      <div className="text-xs text-slate-500">
                        Match by {l.matchKey} &bull; Last synced:{" "}
                        {l.lastSyncedAt ? formatDateTime(l.lastSyncedAt) : "Never"}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <Link
                        to={`/tpo/drives?driveId=${l.driveId}&tab=forms-sheets`}
                        className="px-3 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Open in Drive
                      </Link>
                      <Button
                        variant="secondary"
                        disabled={busy !== null || !isGoogleConnected}
                        onClick={() => handleSyncExistingLink(l.id)}
                      >
                        {busy === `sync-${l.id}` ? "Syncing..." : "Sync Now"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-4 sm:p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Recent Sync &amp; Reconciliation Audit Log</h3>
            {!statusData || statusData.recent_logs.length === 0 ? (
              <EmptyState title="No integration runs recorded yet" />
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {statusData.recent_logs.map((l) => (
                  <li key={l.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3">
                    <div className="min-w-0 break-words">
                      <span className="font-medium text-slate-900">{formatLabel(l.operationType)}</span>{" "}
                      <span className="text-slate-500">{l.sourceRef ?? ""}</span>
                      {l.driveId && (
                        <>
                          {" "}
                          &bull;{" "}
                          <Link to={`/tpo/drives?driveId=${l.driveId}&tab=forms-sheets`} className="text-blue-900 underline">
                            View Drive
                          </Link>
                        </>
                      )}
                    </div>
                    <div className="text-slate-600 tabular-nums whitespace-nowrap shrink-0">
                      Matched {l.matchedCount} &bull; Applied/Created {l.createdCount} &bull; Skipped {l.skippedCount} &bull;{" "}
                      {formatDateTime(l.createdAt)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        ))}

      {tab === "utility-combine" && (
        <div className="space-y-6">
          <Alert tone="info">
            Working on a specific drive? Use{" "}
            <Link to="/tpo/drives" className="underline font-medium">
              Drives &amp; Offers &rarr; Manage Drive &rarr; Forms &amp; Company Sheets
            </Link>{" "}
            instead so your verified drive applicants load automatically and matched rows can advance stages in one click. Use this tab only for standalone external sheets.
          </Alert>

          <Card className="p-6">
            <h2 className="text-base font-semibold text-slate-900 mb-1">Ad-hoc 2-Sheet CSV / Google Sheet Merge</h2>
            <p className="text-sm text-slate-500 mb-4">
              Merge two arbitrary spreadsheets by Email or Roll Number and optionally enrich with your college roster.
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
                    placeholder="e.g. Combined External Sheet Export"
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
                  Combined Result ({combineResult.stats.combined_count} rows &bull; {combineResult.stats.matched_count} matched across sheets &bull;{" "}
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
    </WorkspaceLayout>
  );
}
