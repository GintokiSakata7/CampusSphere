import { useState, type FormEvent } from "react";
import { Badge, Button, FieldLabel, Input } from "./ui/primitives.js";
import { apiRequest } from "../lib/api.js";
import { formatDateTime, formatLabel } from "../lib/format.js";

export interface ScheduleItem {
  id: string;
  applicationId: string;
  rollNumber: string;
  studentName: string;
  stageName: string | null;
  slotType: string;
  title: string;
  scheduledStart: string;
  scheduledEnd: string;
  mode: string;
  locationOrLink: string | null;
  interviewerName: string | null;
  status: string;
  feedback: string | null;
  rating: number | null;
}

interface ApplicantOption {
  applicationId: string;
  rollNumber: string;
  fullName: string;
  status: string;
}

interface StageOption {
  id: string;
  sequenceOrder: number;
  stageName: string;
}

export function DriveSchedulePanel({
  driveId,
  canSchedule,
  schedules,
  applicants,
  stages,
  busy,
  setBusy,
  onSuccess,
  onError,
  onReload,
}: {
  driveId: string;
  canSchedule: boolean;
  schedules: ScheduleItem[];
  applicants: ApplicantOption[];
  stages: StageOption[];
  busy: string | null;
  setBusy: (b: string | null) => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown, fallback: string) => void;
  onReload: () => Promise<void>;
}) {
  const [applicationId, setApplicationId] = useState("");
  const [stageId, setStageId] = useState("");
  const [slotType, setSlotType] = useState<"interview" | "assessment">("interview");
  const [title, setTitle] = useState("");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");
  const [mode, setMode] = useState<"in_person" | "online">("in_person");
  const [locationOrLink, setLocationOrLink] = useState("");
  const [interviewerName, setInterviewerName] = useState("");

  const [editId, setEditId] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState<"scheduled" | "completed" | "cancelled" | "no_show">("completed");
  const [editFeedback, setEditFeedback] = useState("");
  const [editRating, setEditRating] = useState("4");

  const activeApplicants = applicants.filter((a) => a.status !== "withdrawn");

  async function handleCreateSchedule(e: FormEvent) {
    e.preventDefault();
    if (busy || !applicationId || !startAt || !endAt) return;
    setBusy("schedule-create");
    try {
      await apiRequest(`/api/v1/schedules/drives/${driveId}`, {
        method: "POST",
        body: JSON.stringify({
          application_id: applicationId,
          drive_stage_id: stageId || undefined,
          slot_type: slotType,
          title: title.trim(),
          scheduled_start: new Date(startAt).toISOString(),
          scheduled_end: new Date(endAt).toISOString(),
          mode,
          location_or_link: locationOrLink.trim() || undefined,
          interviewer_name: interviewerName.trim() || undefined,
        }),
      });
      onSuccess("Interview / assessment slot scheduled and candidate notified.");
      setTitle("");
      setLocationOrLink("");
      setInterviewerName("");
      await onReload();
    } catch (err) {
      onError(err, "Failed to schedule slot.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveFeedback(e: FormEvent) {
    e.preventDefault();
    if (busy || !editId) return;
    setBusy(`schedule-${editId}`);
    try {
      await apiRequest(`/api/v1/schedules/${editId}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: editStatus,
          feedback: editFeedback.trim() || undefined,
          rating: editRating ? Number(editRating) : undefined,
        }),
      });
      onSuccess("Schedule status & feedback saved.");
      setEditId(null);
      setEditFeedback("");
      await onReload();
    } catch (err) {
      onError(err, "Failed to update schedule.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="border-t border-slate-200 pt-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900">Interviews &amp; Assessments ({schedules.length})</h3>
        {!canSchedule && (
          <span className="text-xs text-slate-500">Read-only view (interview scheduling permission not enabled)</span>
        )}
      </div>

      {canSchedule && activeApplicants.length > 0 && (
        <form onSubmit={handleCreateSchedule} className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-800 uppercase tracking-wide">Schedule New Slot</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <FieldLabel>Candidate</FieldLabel>
              <select
                required
                value={applicationId}
                onChange={(e) => setApplicationId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="">Select applicant...</option>
                {activeApplicants.map((a) => (
                  <option key={a.applicationId} value={a.applicationId}>
                    {a.rollNumber} — {a.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <FieldLabel>Session Type</FieldLabel>
              <select
                value={slotType}
                onChange={(e) => setSlotType(e.target.value as "interview" | "assessment")}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="interview">Interview</option>
                <option value="assessment">Assessment / Test</option>
              </select>
            </div>
            <div>
              <FieldLabel>Stage (optional)</FieldLabel>
              <select
                value={stageId}
                onChange={(e) => setStageId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="">Any / General</option>
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.sequenceOrder}. {s.stageName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <FieldLabel>Title</FieldLabel>
              <Input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Technical Round 1"
              />
            </div>
            <div>
              <FieldLabel>Start Time</FieldLabel>
              <Input type="datetime-local" required value={startAt} onChange={(e) => setStartAt(e.target.value)} />
            </div>
            <div>
              <FieldLabel>End Time</FieldLabel>
              <Input type="datetime-local" required value={endAt} onChange={(e) => setEndAt(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <FieldLabel>Mode</FieldLabel>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as "in_person" | "online")}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="in_person">In-person (Campus)</option>
                <option value="online">Online (Video / Test Link)</option>
              </select>
            </div>
            <div>
              <FieldLabel>{mode === "online" ? "Meeting / Test Link" : "Room / Venue"}</FieldLabel>
              <Input
                value={locationOrLink}
                onChange={(e) => setLocationOrLink(e.target.value)}
                placeholder={mode === "online" ? "https://meet.google.com/..." : "Seminar Hall B"}
              />
            </div>
            <div>
              <FieldLabel>Interviewer / Proctor</FieldLabel>
              <Input
                value={interviewerName}
                onChange={(e) => setInterviewerName(e.target.value)}
                placeholder="Panel A / Hiring Manager"
              />
            </div>
          </div>

          <Button type="submit" disabled={busy !== null}>
            {busy === "schedule-create" ? "Scheduling..." : "Schedule & Notify Candidate"}
          </Button>
        </form>
      )}

      {schedules.length === 0 ? (
        <div className="text-xs text-slate-500">No interviews or assessments scheduled for this drive yet.</div>
      ) : (
        <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
          {schedules.map((s) => (
            <div key={s.id} className="p-3.5 space-y-2 bg-white">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-slate-900">
                    {s.studentName} ({s.rollNumber}) &mdash; {s.title}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {formatLabel(s.slotType)} &bull; {formatDateTime(s.scheduledStart)} &bull; {formatLabel(s.mode)}
                    {s.locationOrLink ? ` (${s.locationOrLink})` : ""}
                    {s.interviewerName ? ` • ${s.interviewerName}` : ""}
                  </div>
                  {s.feedback && (
                    <div className="text-xs text-slate-700 mt-1">
                      Feedback{s.rating ? ` (${s.rating}/5)` : ""}: {s.feedback}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    tone={
                      s.status === "completed" ? "success" : s.status === "cancelled" || s.status === "no_show" ? "danger" : "info"
                    }
                  >
                    {formatLabel(s.status)}
                  </Badge>
                  {canSchedule && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setEditId(s.id);
                        setEditStatus((s.status as "scheduled" | "completed" | "cancelled" | "no_show") || "completed");
                        setEditFeedback(s.feedback ?? "");
                        setEditRating(String(s.rating ?? 4));
                      }}
                    >
                      Feedback
                    </Button>
                  )}
                </div>
              </div>

              {editId === s.id && (
                <form
                  onSubmit={handleSaveFeedback}
                  className="bg-slate-50 p-3 rounded-md border border-slate-200 flex flex-col sm:flex-row sm:items-end gap-2"
                >
                  <div>
                    <FieldLabel>Status</FieldLabel>
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as "scheduled" | "completed" | "cancelled" | "no_show")}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      <option value="scheduled">Scheduled</option>
                      <option value="completed">Completed</option>
                      <option value="no_show">No Show</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                  <div>
                    <FieldLabel>Rating (1-5)</FieldLabel>
                    <Input
                      type="number"
                      min="1"
                      max="5"
                      className="w-20"
                      value={editRating}
                      onChange={(e) => setEditRating(e.target.value)}
                    />
                  </div>
                  <div className="flex-1">
                    <FieldLabel>Structured Feedback</FieldLabel>
                    <Input
                      value={editFeedback}
                      onChange={(e) => setEditFeedback(e.target.value)}
                      placeholder="Strong DSA fundamentals; clear communication"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" disabled={busy !== null}>
                      Save
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setEditId(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
