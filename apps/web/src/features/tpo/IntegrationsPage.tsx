import {
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  FolderSync,
  History,
  MailPlus,
  RefreshCw,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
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
  MonogramAvatar,
  PageHeader,
  StatusDot,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, apiRequestCached, peekCachedApiResponse } from "../../lib/api.js";
import { downloadCsv, formatDateTime, formatLabel, parseCsvRecords } from "../../lib/format.js";
import { TPO_NAV } from "./tpo-nav.js";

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

function looksLikeGoogleId(value: string | null): boolean {
  if (!value) return false;
  return /^[A-Za-z0-9_-]{24,}$/.test(value.trim());
}

export function IntegrationsPage() {
  const [params] = useSearchParams();
  const cachedStatus = peekCachedApiResponse<{ data: GoogleStatusData }>("/api/v1/integrations/google/status")?.data.data;
  const cachedDrives = peekCachedApiResponse<{ data: DriveOption[] }>("/api/v1/drives")?.data.data;
  const initialDrives = Array.isArray(cachedDrives) ? cachedDrives : [];

  const [tab, setTab] = useState<"hub" | "activity" | "utility-combine">("hub");
  const [activityFilter, setActivityFilter] = useState<string>("all");
  const [statusData, setStatusData] = useState<GoogleStatusData | null>(() => cachedStatus ?? null);
  const [loading, setLoading] = useState(() => !cachedStatus);
  const [drives, setDrives] = useState<DriveOption[]>(() => initialDrives);
  const [jumpDriveId, setJumpDriveId] = useState(() => initialDrives[0]?.id ?? "");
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
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/integrations/google/status"));
    setLoading(!hasCached);
    Promise.all([
      apiRequestCached<{ data: GoogleStatusData }>("/api/v1/integrations/google/status", undefined, { silent: hasCached }),
      apiRequestCached<{ data: DriveOption[] }>("/api/v1/drives", undefined, { silent: hasCached }),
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

  async function handleConnectGoogle(mode: "reconnect" | "add" = "add") {
    if (busy) return;
    setBusy(mode === "add" ? "add-google" : "connect-google");
    try {
      const res = await apiRequest<{ data: { auth_url: string } }>("/api/v1/integrations/google/connect-url");
      let targetUrl = res.data.auth_url;
      if (mode === "add") {
        try {
          const parsed = new URL(res.data.auth_url);
          parsed.searchParams.set("prompt", "select_account consent");
          targetUrl = parsed.toString();
        } catch {
          // Keep original OAuth URL if relative/custom in tests
        }
      }
      window.location.href = targetUrl;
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

  const driveById = useMemo(() => {
    const map = new Map<string, DriveOption>();
    for (const d of drives) map.set(d.id, d);
    return map;
  }, [drives]);

  const formById = useMemo(() => {
    const map = new Map<string, GoogleStatusData["form_links"][number]>();
    for (const link of statusData?.form_links ?? []) {
      map.set(link.formId, link);
    }
    return map;
  }, [statusData?.form_links]);

  const activityTypes = useMemo(() => {
    const set = new Set<string>();
    for (const log of statusData?.recent_logs ?? []) {
      set.add(log.operationType);
    }
    return Array.from(set);
  }, [statusData?.recent_logs]);

  const filteredLogs = useMemo(() => {
    const logs = statusData?.recent_logs ?? [];
    if (activityFilter === "all") return logs;
    return logs.filter((l) => l.operationType === activityFilter);
  }, [activityFilter, statusData?.recent_logs]);

  function resolveLogLabel(log: GoogleStatusData["recent_logs"][number]): string {
    const drive = log.driveId ? driveById.get(log.driveId) : undefined;
    if (drive) return `${drive.company_name} — ${drive.title}`;
    const linkedForm = log.sourceRef ? formById.get(log.sourceRef) : undefined;
    if (linkedForm) return linkedForm.driveTitle;
    if (log.sourceRef && !looksLikeGoogleId(log.sourceRef)) return log.sourceRef;
    return "Google Form";
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Google Workspace Hub"
        description="Connect your college Google account, sync drive registration forms, and review recent sync activity."
      />

      <FeedbackBanners error={error} notice={notice} />

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "hub", label: "Overview & Forms", count: statusData?.form_links.length ?? 0 },
          { id: "activity", label: "Sync Activity", count: statusData?.recent_logs.length ?? 0 },
          { id: "utility-combine", label: "Combine Sheets" },
        ]}
      />

      {tab === "hub" &&
        (loading && !statusData ? (
          <LoadingCard label="Loading Google Workspace..." rows={4} />
        ) : (
          <div className="space-y-4">
            {/* Compact Full-Width Google Account Strip */}
            <Card className="p-4 sm:px-5 sm:py-4 space-y-2.5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                      isGoogleConnected
                        ? "bg-emerald-50 border-emerald-200/80 text-[#04786E]"
                        : statusData?.connection
                          ? "bg-amber-50 border-amber-200/80 text-amber-700"
                          : "bg-slate-50 border-slate-200 text-slate-400"
                    }`}
                  >
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-sm sm:text-base font-semibold text-[#0A2E2B]">College Google Account</h2>
                      <StatusDot
                        tone={isGoogleConnected ? "success" : statusData?.connection ? "warn" : "neutral"}
                      >
                        {isGoogleConnected
                          ? "Connected"
                          : statusData?.connection
                            ? formatLabel(statusData.connection.status)
                            : "Not Connected"}
                      </StatusDot>
                    </div>
                    {statusData?.connection ? (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                        <span className="font-medium text-slate-900 break-all">
                          {statusData.connection.googleEmail}
                        </span>
                        <span className="text-slate-300 hidden sm:inline">&bull;</span>
                        <span>Updated {formatDateTime(statusData.connection.updatedAt)}</span>
                        {statusData.can_generate_forms === false && (
                          <>
                            <span className="text-slate-300 hidden sm:inline">&bull;</span>
                            <span className="text-amber-700 font-medium">Reconnect to enable auto form creation</span>
                          </>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Connect once to generate drive registration forms and sync student responses.
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 lg:justify-end">
                  {statusData?.connection ? (
                    <>
                      <Button
                        variant="secondary"
                        disabled={busy !== null || !statusData.oauth_configured}
                        onClick={() => void handleConnectGoogle("add")}
                        title="Connect another Google mail account"
                        className="h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                      >
                        <MailPlus className="w-3.5 h-3.5 text-[#04786E]" />
                        {busy === "add-google" ? "Redirecting..." : "Add Mail"}
                      </Button>
                      <Button
                        variant={!isGoogleConnected || statusData.can_generate_forms === false ? "primary" : "secondary"}
                        disabled={busy !== null || !statusData.oauth_configured}
                        onClick={() => void handleConnectGoogle("reconnect")}
                        className="h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                      >
                        {busy === "connect-google" ? "Redirecting..." : "Reconnect"}
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={busy !== null}
                        onClick={handleDisconnectGoogle}
                        className="h-8 px-2.5 py-0 sm:py-0 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 whitespace-nowrap"
                      >
                        Disconnect
                      </Button>
                    </>
                  ) : (
                    <Button
                      disabled={busy !== null || !statusData?.oauth_configured}
                      onClick={() => void handleConnectGoogle("add")}
                      className="h-9 px-4 py-0 sm:py-0 text-xs whitespace-nowrap"
                    >
                      <MailPlus className="w-4 h-4" />
                      {busy === "add-google" ? "Redirecting to Google..." : "Connect TPO Google Account"}
                    </Button>
                  )}
                </div>
              </div>

              {statusData && !statusData.oauth_configured && (
                <p className="text-xs text-slate-500 pt-1">
                  Google OAuth keys are not configured yet — CSV uploads and built-in drive forms still work normally.
                </p>
              )}
            </Card>

            <Card className="overflow-hidden">
              <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FolderSync className="w-4 h-4 text-[#04786E]" />
                  <h3 className="text-sm font-semibold text-[#0A2E2B]">
                    Linked Google Forms ({statusData?.form_links.length ?? 0})
                  </h3>
                </div>
                {(statusData?.recent_logs.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => setTab("activity")}
                    className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] inline-flex items-center gap-1 cursor-pointer"
                  >
                    View Sync Activity ({statusData?.recent_logs.length})
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {!statusData || statusData.form_links.length === 0 ? (
                <EmptyState
                  title="No Google Forms linked to drives yet"
                  description="Open any drive's Forms & Company Sheets tab in Drives & Offers to link a Google Form."
                />
              ) : (
                <div className="divide-y divide-slate-100 text-sm">
                  {statusData.form_links.map((l) => {
                    const matchedDrive = driveById.get(l.driveId);
                    const displayTitle = matchedDrive ? `${matchedDrive.company_name} — ${matchedDrive.title}` : l.driveTitle;
                    const showFormSubtitle = l.formTitle && !l.formTitle.toLowerCase().includes(l.driveTitle.toLowerCase());
                    return (
                      <div
                        key={l.id}
                        className="px-4 sm:px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-[#F6FAF8]/40 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <MonogramAvatar name={displayTitle} size="sm" />
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 truncate">{displayTitle}</div>
                            {showFormSubtitle && (
                              <div className="text-xs text-slate-600 truncate mt-0.5">{l.formTitle}</div>
                            )}
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                              <span>Match by {formatLabel(l.matchKey)}</span>
                              <span>&bull;</span>
                              <StatusDot tone={l.lastSyncedAt ? "success" : "neutral"}>
                                {l.lastSyncedAt ? `Synced ${formatDateTime(l.lastSyncedAt)}` : "Not synced yet"}
                              </StatusDot>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 sm:justify-end">
                          <Link
                            to={`/tpo/drives?driveId=${l.driveId}&tab=forms-sheets`}
                            className="inline-flex items-center h-8 px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-[#0A2E2B] hover:bg-emerald-50/60 whitespace-nowrap"
                          >
                            Open in Drive
                          </Link>
                          <Button
                            variant="secondary"
                            disabled={busy !== null || !isGoogleConnected}
                            onClick={() => handleSyncExistingLink(l.id)}
                            className="h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${busy === `sync-${l.id}` ? "animate-spin" : ""}`} />
                            {busy === `sync-${l.id}` ? "Syncing..." : "Sync Now"}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            {/* Quick Contextual Navigation Strip — flush divided two-column footer */}
            <Card className="overflow-hidden">
              <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <h2 className="text-sm font-semibold text-[#0A2E2B]">Where Workflows Live Now</h2>
                <p className="text-xs text-slate-500">
                  Manage forms and spreadsheets directly inside a drive or student roster.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 text-xs">
                <div className="p-4 sm:px-5 flex flex-col justify-between gap-2.5">
                  <div>
                    <div className="font-semibold text-slate-900">Drive Forms &amp; HR Sheet Matching</div>
                    <p className="text-slate-600 mt-0.5">
                      Reconcile shortlists and sync forms inside <span className="font-medium">Drives &amp; Offers</span>.
                    </p>
                  </div>
                  {drives.length > 0 ? (
                    <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                      <select
                        value={jumpDriveId}
                        onChange={(e) => setJumpDriveId(e.target.value)}
                        className="flex-1 min-w-0 h-8 px-2.5 border border-slate-300 rounded-md bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
                      >
                        {drives.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.company_name} — {d.title}
                          </option>
                        ))}
                      </select>
                      <Link
                        to={`/tpo/drives?driveId=${jumpDriveId}&tab=forms-sheets`}
                        className="inline-flex items-center justify-center gap-1 h-8 px-3 rounded-md bg-[#0A2E2B] text-white font-medium hover:bg-[#0F423E] whitespace-nowrap shrink-0"
                      >
                        Open Drive Forms &amp; Sheets &rarr;
                      </Link>
                    </div>
                  ) : (
                    <Link to="/tpo/drives" className="text-[#04786E] hover:text-[#0A2E2B] font-medium underline inline-block">
                      Go to Drives &amp; Offers &rarr;
                    </Link>
                  )}
                </div>

                <div className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div>
                    <div className="font-semibold text-slate-900">Student Directory Import</div>
                    <p className="text-slate-600 mt-0.5">Import or validate student batches via CSV or Google Sheets.</p>
                  </div>
                  <Link
                    to="/tpo/students"
                    className="inline-flex items-center justify-center gap-1 h-8 px-3 rounded-md border border-slate-300 bg-white font-medium text-[#0A2E2B] hover:bg-emerald-50/60 whitespace-nowrap shrink-0"
                  >
                    Open Students
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            </Card>
          </div>
        ))}

      {tab === "activity" && (
        <Card className="overflow-hidden">
          <div className="px-4 sm:px-5 py-3 border-b border-slate-200/80 bg-[#F6FAF8]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#04786E]" />
              <h3 className="text-sm font-semibold text-[#0A2E2B]">Recent Sync &amp; Sheet Activity</h3>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={activityFilter}
                onChange={(e) => setActivityFilter(e.target.value)}
                aria-label="Filter sync activity"
                className="px-3 py-1.5 border border-slate-300 rounded-md text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
              >
                <option value="all">All Activity ({statusData?.recent_logs.length ?? 0})</option>
                {activityTypes.map((op) => (
                  <option key={op} value={op}>
                    {formatLabel(op)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!statusData || filteredLogs.length === 0 ? (
            <EmptyState
              title="No sync activity recorded yet"
              description="Form creation, response syncs, and sheet merges will appear here."
            />
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {filteredLogs.map((l) => (
                <li
                  key={l.id}
                  className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#F6FAF8]/40 transition-colors"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Badge tone={l.createdCount > 0 || l.matchedCount > 0 ? "success" : "neutral"}>
                      {formatLabel(l.operationType)}
                    </Badge>
                    <span className="font-medium text-slate-900 truncate" title={l.sourceRef ?? undefined}>
                      {resolveLogLabel(l)}
                    </span>
                    {l.driveId && (
                      <Link
                        to={`/tpo/drives?driveId=${l.driveId}&tab=forms-sheets`}
                        className="text-[#04786E] hover:text-[#0A2E2B] font-medium underline shrink-0"
                      >
                        Open Drive
                      </Link>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-slate-500 tabular-nums shrink-0">
                    <span>Matched {l.matchedCount}</span>
                    <span>&bull;</span>
                    <span>Created {l.createdCount}</span>
                    <span>&bull;</span>
                    <span>Skipped {l.skippedCount}</span>
                    <span>&bull;</span>
                    <span className="text-slate-600">{formatDateTime(l.createdAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tab === "utility-combine" && (
        <div className="space-y-5">
          <Alert tone="info">
            Working on a specific drive? Use{" "}
            <Link to="/tpo/drives" className="underline font-medium">
              Drives &amp; Offers &rarr; Manage Drive &rarr; Forms &amp; Company Sheets
            </Link>{" "}
            instead so verified drive applicants load automatically. Use this tool only for combining two external spreadsheets.
          </Alert>

          <Card className="p-5 sm:p-6">
            <div className="flex items-start gap-3 mb-5">
              <div className="w-9 h-9 rounded-lg bg-teal-50 border border-teal-200 text-[#04786E] flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#0A2E2B]">Combine Two Sheets</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Match two CSV files or Google Sheets by Email or Roll Number and optionally include verified college roster details.
                </p>
              </div>
            </div>

            <form onSubmit={handleCombineSheets} className="space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 border border-slate-200/80 rounded-lg overflow-hidden">
                <div className="p-4 sm:p-5 space-y-3 bg-white">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#04786E]">1. First Sheet</div>
                  <div>
                    <FieldLabel>Sheet Name</FieldLabel>
                    <Input value={leftLabel} onChange={(e) => setLeftLabel(e.target.value)} />
                  </div>
                  <div>
                    <FieldLabel>Upload CSV File</FieldLabel>
                    <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-md border border-dashed border-slate-300 bg-white text-xs text-slate-600 cursor-pointer hover:border-[#04786E]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#0A2E2B]">
                        <Upload className="w-3.5 h-3.5" />
                        Choose CSV file
                      </span>
                      <span>{leftRows.length} row(s)</span>
                      <input type="file" accept=".csv,text/csv" onChange={(e) => handleCsvFile("left", e)} className="hidden" />
                    </label>
                  </div>
                  {isGoogleConnected && (
                    <div className="pt-2 border-t border-emerald-950/10 space-y-2">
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
                  <div>
                    <FieldLabel>Match Column Name</FieldLabel>
                    <Input value={leftKeyCol} onChange={(e) => setLeftKeyCol(e.target.value)} placeholder="Email or Roll Number" />
                  </div>
                </div>

                <div className="p-4 sm:p-5 space-y-3 bg-white">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#04786E]">2. Second Sheet</div>
                  <div>
                    <FieldLabel>Sheet Name</FieldLabel>
                    <Input value={rightLabel} onChange={(e) => setRightLabel(e.target.value)} />
                  </div>
                  <div>
                    <FieldLabel>Upload CSV File</FieldLabel>
                    <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-md border border-dashed border-slate-300 bg-white text-xs text-slate-600 cursor-pointer hover:border-[#04786E]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#0A2E2B]">
                        <Upload className="w-3.5 h-3.5" />
                        Choose CSV file
                      </span>
                      <span>{rightRows.length} row(s)</span>
                      <input type="file" accept=".csv,text/csv" onChange={(e) => handleCsvFile("right", e)} className="hidden" />
                    </label>
                  </div>
                  {isGoogleConnected && (
                    <div className="pt-2 border-t border-emerald-950/10 space-y-2">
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
                  <div>
                    <FieldLabel>Match Column Name</FieldLabel>
                    <Input value={rightKeyCol} onChange={(e) => setRightKeyCol(e.target.value)} placeholder="Email or Roll Number" />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <FieldLabel>Match By</FieldLabel>
                  <select
                    value={matchOn}
                    onChange={(e) => setMatchOn(e.target.value as "email" | "roll_number")}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
                  >
                    <option value="outer">Include All Rows</option>
                    <option value="inner">Only Matched in Both</option>
                    <option value="left">All First Sheet + Matches</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 pb-2.5 cursor-pointer">
                  <input type="checkbox" checked={enrichRoster} onChange={(e) => setEnrichRoster(e.target.checked)} />
                  Add Verified Roster Details (Dept, Batch, CGPA)
                </label>
              </div>

              {isGoogleConnected && (
                <div className="max-w-md">
                  <FieldLabel>Save Output to Google Sheets (optional)</FieldLabel>
                  <Input
                    value={pushGoogleTitle}
                    onChange={(e) => setPushGoogleTitle(e.target.value)}
                    placeholder="e.g. Combined External Sheet Export"
                  />
                </div>
              )}

              <div className="pt-2 border-t border-slate-100">
                <Button type="submit" disabled={busy !== null}>
                  {busy === "combine" ? "Combining Sheets..." : "Combine & Preview"}
                </Button>
              </div>
            </form>
          </Card>

          {combineResult && (
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-[#0A2E2B]">
                  Combined Result ({combineResult.stats.combined_count} rows &bull; {combineResult.stats.matched_count} matched across sheets &bull;{" "}
                  {combineResult.stats.roster_matched_count} verified in roster)
                </div>
                <div className="flex gap-2">
                  {combineResult.pushed_sheet && (
                    <a
                      href={combineResult.pushed_sheet.spreadsheet_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] underline self-center mr-2"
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
                    className="px-3 py-1.5 sm:py-1.5 text-xs"
                  >
                    Download CSV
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
