import { ArrowLeft, ArrowRight, GripVertical, Plus, Trash2 } from "lucide-react";
import { useState, type DragEvent, type FormEvent } from "react";
import { Badge, Button, Input } from "./ui/primitives.js";
import { apiRequest } from "../lib/api.js";
import { formatLabel } from "../lib/format.js";

export interface KanbanStage {
  id: string;
  sequenceOrder: number;
  stageName: string;
  stageCategory: string;
}

export interface KanbanApplicant {
  applicationId: string;
  rollNumber: string;
  fullName: string;
  email: string;
  status: string;
  currentStageId?: string | null;
  current_stage_name: string | null;
  resumeFileId: string | null;
  currentCgpa: string | null;
  activeBacklogs?: number | null;
}

const STAGE_CATEGORY_OPTIONS = [
  { value: "registered", label: "Registered / Verification" },
  { value: "pre_placement_talk", label: "Pre-Placement Talk" },
  { value: "aptitude_assessment", label: "Aptitude Assessment" },
  { value: "coding_assessment", label: "Coding Test" },
  { value: "group_discussion", label: "Group Discussion" },
  { value: "technical_interview", label: "Technical Interview" },
  { value: "hr_interview", label: "HR Interview" },
  { value: "final_interview", label: "Final Round" },
  { value: "selected", label: "Selected / Offer Ready" },
  { value: "rejected", label: "Rejected" },
] as const;

export function RecruitmentKanbanBoard({
  driveId,
  stages,
  applicants,
  canEditStages,
  selectedAppIds,
  onToggleSelect,
  onOpenResume,
  onRefresh,
  onNotice,
  onError,
}: {
  driveId: string;
  stages: KanbanStage[];
  applicants: KanbanApplicant[];
  canEditStages: boolean;
  selectedAppIds: string[];
  onToggleSelect: (appId: string) => void;
  onOpenResume: (fileId: string) => void;
  onRefresh: () => Promise<void> | void;
  onNotice: (msg: string) => void;
  onError: (err: unknown, fallback: string) => void;
}) {
  const [newStageName, setNewStageName] = useState("");
  const [newStageCategory, setNewStageCategory] = useState<string>("technical_interview");
  const [draggedAppId, setDraggedAppId] = useState<string | null>(null);
  const [hoverStageId, setHoverStageId] = useState<string | null>(null);
  const [dropOutcome, setDropOutcome] = useState<"passed" | "on_hold" | "failed">("passed");
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const sortedStages = [...stages].sort((a, b) => a.sequenceOrder - b.sequenceOrder);
  const firstStageId = sortedStages[0]?.id ?? null;

  async function handleAddStage(e: FormEvent) {
    e.preventDefault();
    if (!canEditStages || busyAction || !newStageName.trim()) return;
    setBusyAction("add-stage");
    try {
      await apiRequest(`/api/v1/drives/${driveId}/stages`, {
        method: "POST",
        body: JSON.stringify({
          stage_name: newStageName.trim(),
          stage_category: newStageCategory,
          is_mandatory: true,
        }),
      });
      setNewStageName("");
      onNotice("Recruitment round added.");
      await onRefresh();
    } catch (err) {
      onError(err, "Failed to add round.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReorder(stageId: string, direction: -1 | 1) {
    if (!canEditStages || busyAction) return;
    const idx = sortedStages.findIndex((s) => s.id === stageId);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sortedStages.length) return;
    const reordered = [...sortedStages];
    const [item] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, item!);

    setBusyAction(`reorder-${stageId}`);
    try {
      await apiRequest(`/api/v1/drives/${driveId}/stages/reorder`, {
        method: "PATCH",
        body: JSON.stringify({ stage_ids: reordered.map((s) => s.id) }),
      });
      await onRefresh();
    } catch (err) {
      onError(err, "Failed to reorder rounds.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteStage(stageId: string) {
    if (!canEditStages || busyAction) return;
    setBusyAction(`delete-${stageId}`);
    try {
      await apiRequest(`/api/v1/drives/${driveId}/stages/${stageId}`, { method: "DELETE" });
      onNotice("Unused round removed.");
      await onRefresh();
    } catch (err) {
      onError(err, "Failed to delete round.");
    } finally {
      setBusyAction(null);
    }
  }

  async function moveApplicantToStage(appId: string, targetStage: KanbanStage, explicitOutcome?: "passed" | "failed" | "on_hold") {
    if (!canEditStages || busyAction) return;
    const resolvedOutcome =
      explicitOutcome ?? (targetStage.stageCategory === "rejected" ? "failed" : dropOutcome);

    setBusyAction(`move-${appId}`);
    try {
      await apiRequest(`/api/v1/applications/drives/${driveId}/stages/advance`, {
        method: "POST",
        body: JSON.stringify({
          application_ids: [appId],
          target_stage_id: targetStage.id,
          outcome: resolvedOutcome,
          remarks: `Moved via Kanban to ${targetStage.stageName}`,
        }),
      });
      onNotice(`Moved candidate to "${targetStage.stageName}" (${formatLabel(resolvedOutcome)}).`);
      await onRefresh();
    } catch (err) {
      onError(err, "Failed to move candidate to target round.");
    } finally {
      setBusyAction(null);
    }
  }

  function handleDragStart(e: DragEvent<HTMLDivElement>, appId: string) {
    if (!canEditStages) return;
    setDraggedAppId(appId);
    e.dataTransfer.setData("text/plain", appId);
    e.dataTransfer.effectAllowed = "move";
  }

  async function handleDrop(e: DragEvent<HTMLDivElement>, targetStage: KanbanStage) {
    e.preventDefault();
    setHoverStageId(null);
    const appId = e.dataTransfer.getData("text/plain") || draggedAppId;
    setDraggedAppId(null);
    if (!appId || !canEditStages) return;
    const app = applicants.find((a) => a.applicationId === appId);
    if (!app || app.status === "withdrawn") return;
    await moveApplicantToStage(appId, targetStage);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
        {canEditStages ? (
          <form onSubmit={handleAddStage} className="flex flex-wrap items-center gap-2 flex-1">
            <Input
              value={newStageName}
              onChange={(e) => setNewStageName(e.target.value)}
              placeholder="New round name (e.g. System Design Round)"
              className="w-full sm:w-60 bg-white"
            />
            <select
              value={newStageCategory}
              onChange={(e) => setNewStageCategory(e.target.value)}
              className="px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white text-slate-800"
            >
              {STAGE_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <Button type="submit" disabled={busyAction !== null || !newStageName.trim()}>
              <Plus className="w-3.5 h-3.5" />
              {busyAction === "add-stage" ? "Adding..." : "Add Round"}
            </Button>
          </form>
        ) : (
          <div className="text-xs text-slate-600">
            Read-only pipeline view. Stage modifications require TPO authorization.
          </div>
        )}

        {canEditStages && (
          <div className="flex items-center gap-2 text-xs text-slate-600 shrink-0">
            <span>Drop outcome:</span>
            <select
              value={dropOutcome}
              onChange={(e) => setDropOutcome(e.target.value as "passed" | "on_hold" | "failed")}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-slate-800"
            >
              <option value="passed">Passed</option>
              <option value="on_hold">On Hold</option>
              <option value="failed">Rejected</option>
            </select>
          </div>
        )}
      </div>

      {sortedStages.length === 0 ? (
        <div className="text-sm text-slate-500 p-6 border border-dashed border-slate-300 rounded-lg text-center">
          No rounds configured yet. Add your first round above to start tracking candidates.
        </div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-3">
          {sortedStages.map((stage, stageIdx) => {
            const stageApps = applicants.filter((a) => {
              if (a.currentStageId) return a.currentStageId === stage.id;
              if (a.current_stage_name) return a.current_stage_name === stage.stageName;
              return firstStageId === stage.id;
            });
            const nextStage = sortedStages[stageIdx + 1] ?? null;
            const isOver = hoverStageId === stage.id;

            return (
              <div
                key={stage.id}
                onDragOver={(e) => {
                  if (!canEditStages) return;
                  e.preventDefault();
                  if (hoverStageId !== stage.id) setHoverStageId(stage.id);
                }}
                onDragLeave={() => {
                  if (hoverStageId === stage.id) setHoverStageId(null);
                }}
                onDrop={(e) => handleDrop(e, stage)}
                className={`w-72 shrink-0 rounded-lg border flex flex-col max-h-[540px] transition ${
                  isOver ? "border-[#00B87C] bg-emerald-50/50" : "border-slate-200 bg-slate-50/70"
                }`}
              >
                <div className="p-3 border-b border-slate-200 bg-white rounded-t-lg">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                        Round {stage.sequenceOrder} &bull; {formatLabel(stage.stageCategory)}
                      </div>
                      <div className="text-sm font-semibold text-slate-900 truncate">{stage.stageName}</div>
                    </div>
                    <Badge tone="neutral">{stageApps.length}</Badge>
                  </div>

                  {canEditStages && (
                    <div className="flex items-center justify-end gap-1 mt-2">
                      <button
                        type="button"
                        disabled={stageIdx === 0 || busyAction !== null}
                        onClick={() => handleReorder(stage.id, -1)}
                        title="Move round earlier"
                        className="p-1 rounded text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={stageIdx === sortedStages.length - 1 || busyAction !== null}
                        onClick={() => handleReorder(stage.id, 1)}
                        title="Move round later"
                        className="p-1 rounded text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      {stageApps.length === 0 && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleDeleteStage(stage.id)}
                          title="Delete unused round"
                          className="p-1 rounded text-rose-500 hover:bg-rose-50 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                  {stageApps.length === 0 ? (
                    <div className="text-xs text-slate-400 text-center py-6 border border-dashed border-slate-200 rounded-md">
                      {canEditStages ? "Drag candidate here" : "No candidates"}
                    </div>
                  ) : (
                    stageApps.map((app) => {
                      const isWithdrawn = app.status === "withdrawn";
                      const isChecked = selectedAppIds.includes(app.applicationId);

                      return (
                        <div
                          key={app.applicationId}
                          draggable={canEditStages && !isWithdrawn}
                          onDragStart={(e) => handleDragStart(e, app.applicationId)}
                          onDragEnd={() => {
                            setDraggedAppId(null);
                            setHoverStageId(null);
                          }}
                          className={`p-3 rounded-md bg-white border shadow-2xs space-y-2 ${
                            draggedAppId === app.applicationId
                              ? "opacity-50 border-[#00B87C]"
                              : "border-slate-200 hover:border-slate-300"
                          } ${canEditStages && !isWithdrawn ? "cursor-grab active:cursor-grabbing" : ""}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              <input
                                type="checkbox"
                                disabled={isWithdrawn}
                                checked={isChecked}
                                onChange={() => onToggleSelect(app.applicationId)}
                                className="mt-1 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900 truncate">{app.fullName}</div>
                                <div className="text-[11px] font-mono text-slate-500">{app.rollNumber}</div>
                              </div>
                            </div>
                            {canEditStages && !isWithdrawn && (
                              <GripVertical className="w-3.5 h-3.5 text-slate-300 shrink-0 mt-0.5" />
                            )}
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-slate-600">
                            <span className="tabular-nums">CGPA {app.currentCgpa ?? "0.00"}</span>
                            <Badge
                              tone={
                                app.status === "selected" || app.status === "provisional_selected"
                                  ? "success"
                                  : app.status === "rejected" || app.status === "withdrawn"
                                    ? "danger"
                                    : "info"
                              }
                            >
                              {formatLabel(app.status)}
                            </Badge>
                          </div>

                          <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-slate-100">
                            {app.resumeFileId ? (
                              <button
                                type="button"
                                onClick={() => onOpenResume(app.resumeFileId!)}
                                className="text-[11px] font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                              >
                                Resume PDF
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">No resume</span>
                            )}

                            {canEditStages && !isWithdrawn && (
                              <div className="flex items-center gap-1">
                                {nextStage && (
                                  <button
                                    type="button"
                                    disabled={busyAction !== null}
                                    onClick={() => moveApplicantToStage(app.applicationId, nextStage, "passed")}
                                    className="px-2 py-0.5 rounded bg-[#0A2E2B] text-white text-[11px] font-medium hover:bg-[#0F423E] cursor-pointer"
                                  >
                                    Next &rarr;
                                  </button>
                                )}
                                {app.status !== "rejected" && (
                                  <button
                                    type="button"
                                    disabled={busyAction !== null}
                                    onClick={() => moveApplicantToStage(app.applicationId, stage, "failed")}
                                    className="px-1.5 py-0.5 rounded border border-rose-200 text-rose-700 text-[11px] hover:bg-rose-50 cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
