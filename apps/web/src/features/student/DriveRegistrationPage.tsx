import { ArrowLeft, CheckCircle2, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../../app/AuthContext.js";
import type { DriveFormField } from "../../components/DriveFormFieldBuilder.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  FeedbackBanners,
  FieldLabel,
  Input,
  LoadingCard,
  PageHeader,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { AuthLayout } from "../../layouts/AuthLayout.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { formatCtcRange, formatDateTime, formatInr, formatLabel } from "../../lib/format.js";
import { openStudentAsset, uploadStudentAsset, uploadStudentDriveAttachment } from "../../lib/student-files.js";
import { TPO_NAV } from "../tpo/TpoDashboard.js";
import { buildStudentNavItems } from "./student-nav.js";

interface RegistrationFormResponse {
  drive: {
    id: string;
    title: string;
    company_name: string;
    status: string;
    job_type: string;
    work_mode: string;
    location: string | null;
    ctc_min: string | null;
    ctc_max: string | null;
    stipend_monthly: string | null;
    compensation_details: string | null;
    jd_markdown: string | null;
    required_skills: string[];
    registration_end_at: string | null;
    form_schema: DriveFormField[];
    external_form_url: string | null;
    google_form_url?: string | null;
    requires_external_confirmation: boolean;
    require_resume?: boolean;
    allowed_departments?: Array<{ id: string; code: string; name: string }>;
  };
  prefill: {
    roll_number: string;
    full_name: string;
    email: string;
    phone?: string;
    department: string;
    department_name?: string;
    branch_id?: string;
    batch: string;
    current_cgpa: string;
    active_backlogs: number;
    has_resume: boolean;
    primary_resume_file_id?: string | null;
    photo_file_id?: string | null;
  } | null;
  eligibility: {
    is_eligible: boolean;
    unmet_reasons: string[];
    overridden: boolean;
  } | null;
  existing_application: {
    id: string;
    status: string;
    applied_at: string;
    custom_answers: Record<string, string | number | boolean>;
    external_confirmed_at: string | null;
    external_confirmation_ref: string | null;
  } | null;
}

export function DriveRegistrationPage() {
  const { driveId } = useParams<{ driveId: string }>();
  const { session } = useAuth();
  const [data, setData] = useState<RegistrationFormResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState("");
  const [answers, setAnswers] = useState<Record<string, string | number | boolean>>({});
  const [externalConfirmed, setExternalConfirmed] = useState(false);
  const [externalRef, setExternalRef] = useState("");
  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    if (!session || !driveId) return;
    setLoading(true);
    apiRequest<{ data: RegistrationFormResponse }>(`/api/v1/drives/${driveId}/registration-form`)
      .then((res) => {
        setData(res.data);
        setPhoneDraft(res.data.prefill?.phone ?? "");
        if (res.data.existing_application) {
          setAnswers(res.data.existing_application.custom_answers ?? {});
          setExternalConfirmed(Boolean(res.data.existing_application.external_confirmed_at));
          setExternalRef(res.data.existing_application.external_confirmation_ref ?? "");
        }
      })
      .catch((err) => showError(err, "Unable to load drive registration form."))
      .finally(() => setLoading(false));
  }, [driveId, session, showError]);

  useEffect(() => {
    load();
  }, [load]);

  if (!session) {
    const redirectTarget = encodeURIComponent(`/apply/${driveId ?? ""}`);
    return (
      <AuthLayout
        title="Placement Drive Registration"
        subtitle="Sign in with your college CampusSphere student account to access this form. Your verified academic details will be pre-filled automatically."
      >
        <div className="space-y-4">
          <Alert tone="info">
            For multi-college privacy, drive details and registration questions are only shown to verified students of the host institution.
          </Alert>
          <Link to={`/login?redirect=${redirectTarget}`} className="block">
            <Button className="w-full">Sign In with College Email to Continue</Button>
          </Link>
        </div>
      </AuthLayout>
    );
  }

  async function handleSubmitApply(e: FormEvent) {
    e.preventDefault();
    if (busy || !driveId || !data) return;
    if (phoneDraft.trim().length < 8) {
      showError(null, "Please enter a valid contact phone number (at least 8 digits) before submitting.");
      return;
    }
    const missingChoices = data.drive.form_schema.filter((f) => {
      if (!f.required) return false;
      if (f.type === "checkbox" && (f.options?.length ?? 0) > 1) {
        return !String(answers[f.key] ?? "").trim();
      }
      return false;
    });
    if (missingChoices.length > 0) {
      showError(null, `Please select at least one option for: ${missingChoices.map((m) => m.label).join(", ")}`);
      return;
    }
    setBusy("apply");
    try {
      await apiRequest(`/api/v1/applications/drives/${driveId}/apply`, {
        method: "POST",
        body: JSON.stringify({
          phone: phoneDraft.trim(),
          custom_answers: answers,
          external_confirmed: externalConfirmed,
          external_confirmation_ref: externalRef.trim() || undefined,
        }),
      });
      showNotice("Application submitted! Your verified profile and responses have been recorded.");
      load();
    } catch (err) {
      showError(err, "Failed to submit registration.");
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmExternal(e: FormEvent) {
    e.preventDefault();
    if (busy || !data?.existing_application) return;
    setBusy("confirm-ext");
    try {
      await apiRequest(`/api/v1/applications/${data.existing_application.id}/confirm-external`, {
        method: "POST",
        body: JSON.stringify({
          confirmation_ref: externalRef.trim() || undefined,
        }),
      });
      showNotice("Company portal registration confirmed.");
      load();
    } catch (err) {
      showError(err, "Failed to confirm external registration.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAssetUpload(category: "resume" | "photo", file: File | undefined) {
    if (!file || busy) return;
    setBusy(`upload-${category}`);
    try {
      await uploadStudentAsset({ file, category });
      showNotice(category === "resume" ? "Resume PDF uploaded and attached." : "Passport photo uploaded and verified.");
      load();
    } catch (err) {
      showError(err, category === "resume" ? "Resume upload failed." : "Photo upload failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCustomFileUpload(fieldKey: string, label: string, file: File | undefined) {
    if (!file || busy) return;
    setBusy(`upload-field-${fieldKey}`);
    try {
      const refValue = await uploadStudentDriveAttachment(file);
      setAnswers((prev) => ({ ...prev, [fieldKey]: refValue }));
      showNotice(`${label} uploaded and attached.`);
    } catch (err) {
      showError(err, `Failed to upload ${label}.`);
    } finally {
      setBusy(null);
    }
  }

  const navItems = session.role === "student" ? buildStudentNavItems() : TPO_NAV;
  const backPath = session.role === "student" ? "/student/drives" : "/tpo/drives";
  const ctcDisplay = data ? formatCtcRange(data.drive.ctc_min, data.drive.ctc_max) : null;
  const missingResumeOnly = Boolean(
    data?.eligibility &&
      !data.eligibility.is_eligible &&
      !data.eligibility.overridden &&
      data.eligibility.unmet_reasons.length === 1 &&
      data.eligibility.unmet_reasons[0]!.toLowerCase().includes("resume")
  );

  return (
    <WorkspaceLayout navItems={navItems}>
      <PageHeader
        title={data ? `${data.drive.company_name} — ${data.drive.title}` : "Drive Registration"}
        description="Review your verified academic profile, confirm attached documents, and submit your application."
        actions={
          <>
            {data && (
              <Badge tone={data.drive.status === "registration_open" ? "success" : "warn"}>
                {formatLabel(data.drive.status)}
              </Badge>
            )}
            <Link to={backPath}>
              <Button type="button" variant="secondary">
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Drives
              </Button>
            </Link>
          </>
        }
      />

      <FeedbackBanners error={error} notice={notice} />

      {loading && !data ? (
        <LoadingCard label="Loading drive registration form..." rows={4} />
      ) : !data ? (
        <Card className="p-6">
          <Alert tone="danger">
            Drive registration form could not be loaded. Verify you are signed in with the correct institution account.
          </Alert>
        </Card>
      ) : (
        <div className="space-y-6 max-w-4xl">
          {/* Drive Overview Strip */}
          <Card className="p-5 space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 rounded-md bg-slate-50 border border-slate-200/80 p-3.5 text-xs">
              <div>
                <div className="text-slate-500">Compensation</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {ctcDisplay
                    ? `CTC ${ctcDisplay}`
                    : data.drive.stipend_monthly
                      ? `Stipend ${formatInr(data.drive.stipend_monthly)}/mo`
                      : "As per company"}
                </div>
                {ctcDisplay && data.drive.stipend_monthly && (
                  <div className="text-slate-500 mt-0.5">Stipend {formatInr(data.drive.stipend_monthly)}/mo</div>
                )}
              </div>
              <div>
                <div className="text-slate-500">Role &amp; Location</div>
                <div className="font-medium text-slate-900 mt-0.5">
                  {formatLabel(data.drive.job_type)} &bull; {formatLabel(data.drive.work_mode)}
                </div>
                {data.drive.location && <div className="text-slate-500 mt-0.5">{data.drive.location}</div>}
              </div>
              <div>
                <div className="text-slate-500">Participating Cohorts</div>
                <div className="font-medium text-slate-900 mt-0.5">
                  {data.drive.allowed_departments && data.drive.allowed_departments.length > 0
                    ? data.drive.allowed_departments.map((d) => d.code).join(", ")
                    : "All Departments"}
                </div>
                <div className="text-slate-500 mt-0.5">
                  {data.drive.require_resume === false ? "Resume optional" : "PDF Resume required"}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Registration Deadline</div>
                <div className="font-medium text-slate-900 mt-0.5">
                  {data.drive.registration_end_at ? formatDateTime(data.drive.registration_end_at) : "Rolling / Open"}
                </div>
              </div>
            </div>

            {(data.drive.jd_markdown || data.drive.compensation_details) && (
              <div className="pt-1 space-y-2 text-xs text-slate-700">
                {data.drive.compensation_details && (
                  <div>
                    <span className="font-semibold text-slate-900">Compensation &amp; Terms: </span>
                    {data.drive.compensation_details}
                  </div>
                )}
                {data.drive.jd_markdown && (
                  <div className="whitespace-pre-wrap leading-relaxed">{data.drive.jd_markdown}</div>
                )}
              </div>
            )}
          </Card>

          {session.role === "tpo" && (
            <Alert tone="info">
              Previewing shareable registration form as TPO. Share link:{" "}
              <span className="font-mono text-xs">{window.location.href}</span>
            </Alert>
          )}

          {data.prefill && (
            <Card className="p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Verified Student Profile &amp; Documents</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Attached automatically from your institutional record.
                  </p>
                </div>
                <Badge tone="info">
                  <CheckCircle2 className="w-3 h-3 mr-1" />
                  Synced Profile
                </Badge>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-2.5 rounded-md bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">Full Name</div>
                  <div className="font-medium text-slate-900 mt-0.5">{data.prefill.full_name}</div>
                </div>
                <div className="p-2.5 rounded-md bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">Roll Number</div>
                  <div className="font-mono font-medium text-slate-900 mt-0.5">{data.prefill.roll_number}</div>
                </div>
                <div className="p-2.5 rounded-md bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">Institutional Email</div>
                  <div className="font-medium text-slate-900 mt-0.5 break-all">{data.prefill.email}</div>
                </div>
                <div className="p-2.5 rounded-md bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">Verified Academics</div>
                  <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {data.prefill.current_cgpa} CGPA &bull; {data.prefill.active_backlogs} backlogs
                  </div>
                </div>
                <div className="p-2.5 rounded-md bg-slate-50 border border-slate-100 col-span-2">
                  <div className="text-slate-500">Department &amp; Batch</div>
                  <div className="font-medium text-slate-900 mt-0.5">
                    {data.prefill.department_name ?? data.prefill.department} &bull; {data.prefill.batch}
                  </div>
                </div>
                <div className="col-span-2">
                  <FieldLabel htmlFor="apply-phone">Contact Phone Number *</FieldLabel>
                  {session.role === "student" && !data.existing_application ? (
                    <Input
                      id="apply-phone"
                      type="tel"
                      required
                      minLength={8}
                      value={phoneDraft}
                      onChange={(e) => setPhoneDraft(e.target.value)}
                      placeholder="10-digit mobile number"
                    />
                  ) : (
                    <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200 text-sm font-medium text-slate-900">
                      {data.prefill.phone || "—"}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
                <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-800">
                      <span>Resume (PDF)</span>
                      <Badge tone={data.drive.require_resume === false ? "neutral" : data.prefill.primary_resume_file_id ? "success" : "warn"}>
                        {data.drive.require_resume === false
                          ? "Optional"
                          : data.prefill.primary_resume_file_id
                            ? "Ready"
                            : "Required"}
                      </Badge>
                    </div>
                    <div className="text-slate-500 mt-1">
                      {data.prefill.primary_resume_file_id
                        ? "Stored in CampusSphere bucket"
                        : "Upload your primary PDF resume to bucket"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 whitespace-nowrap">
                    {data.prefill.primary_resume_file_id && (
                      <button
                        type="button"
                        onClick={() => void openStudentAsset(data.prefill!.primary_resume_file_id!).catch((err) => showError(err, "Unable to open PDF."))}
                        className="font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                      >
                        View PDF
                      </button>
                    )}
                    {session.role === "student" && !data.existing_application && (
                      <label className="px-2.5 py-1 rounded border border-slate-300 bg-white font-medium text-slate-900 hover:bg-slate-100 cursor-pointer">
                        {busy === "upload-resume" ? "Uploading..." : data.prefill.primary_resume_file_id ? "Replace" : "Upload"}
                        <input
                          type="file"
                          accept="application/pdf"
                          disabled={busy !== null}
                          onChange={(e) => {
                            void handleAssetUpload("resume", e.target.files?.[0]);
                            e.target.value = "";
                          }}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </div>

                <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-800">
                      <span>Passport Photo (PNG/JPG)</span>
                      <Badge tone={data.prefill.photo_file_id ? "success" : "info"}>
                        {data.prefill.photo_file_id ? "Ready" : "Included"}
                      </Badge>
                    </div>
                    <div className="text-slate-500 mt-1">
                      {data.prefill.photo_file_id
                        ? "Stored in CampusSphere bucket"
                        : "Upload PNG/JPG headshot to bucket"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 whitespace-nowrap">
                    {data.prefill.photo_file_id && (
                      <button
                        type="button"
                        onClick={() => void openStudentAsset(data.prefill!.photo_file_id!).catch((err) => showError(err, "Unable to open photo."))}
                        className="font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                      >
                        View
                      </button>
                    )}
                    {session.role === "student" && !data.existing_application && (
                      <label className="px-2.5 py-1 rounded border border-slate-300 bg-white font-medium text-slate-900 hover:bg-slate-100 cursor-pointer">
                        {busy === "upload-photo" ? "Uploading..." : data.prefill.photo_file_id ? "Replace" : "Upload"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          disabled={busy !== null}
                          onChange={(e) => {
                            void handleAssetUpload("photo", e.target.files?.[0]);
                            e.target.value = "";
                          }}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </div>
              </div>
            </Card>
          )}

          {data.eligibility && !data.eligibility.is_eligible && !data.existing_application && (
            <Alert tone={missingResumeOnly ? "info" : "danger"}>
              {missingResumeOnly
                ? "Upload your PDF resume in the Document section above to unlock application submission."
                : `You are not currently eligible for this drive: ${data.eligibility.unmet_reasons.join(" • ")}`}
            </Alert>
          )}

          {data.existing_application ? (
            <Card className="p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900">Registration Submitted</h2>
                <Badge tone="success">{formatLabel(data.existing_application.status)}</Badge>
              </div>
              <div className="text-xs text-slate-500">
                Submitted on {formatDateTime(data.existing_application.applied_at)}
              </div>

              {data.drive.form_schema.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="text-xs font-semibold text-slate-700 uppercase">Your Answers</div>
                  {data.drive.form_schema.map((f) => {
                    const rawVal = data.existing_application?.custom_answers?.[f.key];
                    const strVal = rawVal !== undefined && rawVal !== null ? String(rawVal) : "";
                    return (
                      <div key={f.id} className="text-sm flex justify-between gap-4">
                        <span className="text-slate-500">{f.label}:</span>
                        <span className="font-medium text-slate-900">
                          {typeof rawVal === "boolean" ? (
                            rawVal ? "Yes" : "No"
                          ) : strVal.startsWith("file:") ? (
                            <button
                              type="button"
                              onClick={() =>
                                void openStudentAsset(strVal.slice(5)).catch((err) =>
                                  showError(err, "Unable to open uploaded file.")
                                )
                              }
                              className="font-medium text-[#04786E] hover:text-[#0A2E2B] underline cursor-pointer"
                            >
                              View Uploaded File
                            </button>
                          ) : /^https?:\/\//i.test(strVal) ? (
                            <a
                              href={strVal}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-[#04786E] hover:text-[#0A2E2B] underline"
                            >
                              Open Uploaded Link
                            </a>
                          ) : (
                            strVal || "—"
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {(data.drive.external_form_url || data.drive.requires_external_confirmation) && (
                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">External Company Registration Confirmation</h3>
                    {data.existing_application.external_confirmed_at ? (
                      <Badge tone="success">Confirmed</Badge>
                    ) : (
                      <Badge tone="warn">Confirmation Pending</Badge>
                    )}
                  </div>
                  {data.drive.external_form_url && (
                    <a
                      href={data.drive.external_form_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block text-sm font-medium text-[#04786E] hover:text-[#0A2E2B] underline"
                    >
                      Open Company Portal Form &rarr;
                    </a>
                  )}
                  {!data.existing_application.external_confirmed_at ? (
                    <form onSubmit={handleConfirmExternal} className="space-y-3">
                      <div>
                        <FieldLabel>Company Portal Application ID / Reference (optional)</FieldLabel>
                        <Input
                          value={externalRef}
                          onChange={(e) => setExternalRef(e.target.value)}
                          placeholder="e.g. WD-99482 or Completed on Workday"
                        />
                      </div>
                      <Button type="submit" disabled={busy !== null}>
                        {busy === "confirm-ext" ? "Confirming..." : "Confirm I Have Submitted the Company Form"}
                      </Button>
                    </form>
                  ) : (
                    <div className="text-xs text-emerald-700">
                      Confirmed on {formatDateTime(data.existing_application.external_confirmed_at)}
                      {data.existing_application.external_confirmation_ref
                        ? ` (Ref: ${data.existing_application.external_confirmation_ref})`
                        : ""}
                    </div>
                  )}
                </div>
              )}
            </Card>
          ) : (
            session.role === "student" &&
            data.eligibility?.is_eligible &&
            data.drive.status === "registration_open" && (
              <Card className="p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      {data.drive.form_schema.length > 0 ? "Application Questions & Submission" : "Confirm & Submit Application"}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {data.drive.form_schema.length > 0
                        ? "Complete the company-specific fields below to submit your application."
                        : "Your verified profile and documents above will be attached to this application."}
                    </p>
                  </div>
                  {data.drive.google_form_url && (
                    <a
                      href={data.drive.google_form_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline whitespace-nowrap"
                    >
                      Linked Google Form <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                <form onSubmit={handleSubmitApply} className="space-y-4">
                  {data.drive.form_schema.map((field) => {
                    const opts = field.options ?? [];
                    const selectedMulti = String(answers[field.key] ?? "")
                      .split(",")
                      .map((v) => v.trim())
                      .filter(Boolean);

                    return (
                      <div key={field.id}>
                        {field.type === "checkbox" && opts.length > 1 ? (
                          <div className="space-y-1.5">
                            <FieldLabel>
                              {field.label}
                              {field.required ? " *" : ""}
                            </FieldLabel>
                            <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/50 p-3">
                              {opts.map((opt) => {
                                const isChecked = selectedMulti.includes(opt);
                                return (
                                  <label key={opt} className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={(e) => {
                                        const nextSet = new Set(selectedMulti);
                                        if (e.target.checked) nextSet.add(opt);
                                        else nextSet.delete(opt);
                                        const ordered = opts.filter((o) => nextSet.has(o));
                                        setAnswers({ ...answers, [field.key]: ordered.join(", ") });
                                      }}
                                    />
                                    <span>{opt}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        ) : field.type === "checkbox" ? (
                          <label className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              required={field.required}
                              checked={Boolean(answers[field.key]) && answers[field.key] !== "false"}
                              onChange={(e) => setAnswers({ ...answers, [field.key]: e.target.checked })}
                            />
                            <span>
                              {field.label}
                              {opts[0] ? ` (${opts[0]})` : ""}
                              {field.required ? " *" : ""}
                            </span>
                          </label>
                        ) : field.type === "radio" ? (
                          <div className="space-y-1.5">
                            <FieldLabel>
                              {field.label}
                              {field.required ? " *" : ""}
                            </FieldLabel>
                            <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/50 p-3">
                              {opts.map((opt, optIdx) => (
                                <label key={opt} className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                                  <input
                                    type="radio"
                                    name={`field_${field.id}`}
                                    required={field.required && optIdx === 0}
                                    value={opt}
                                    checked={String(answers[field.key] ?? "") === opt}
                                    onChange={(e) => setAnswers({ ...answers, [field.key]: e.target.value })}
                                  />
                                  <span>{opt}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        ) : field.type === "textarea" ? (
                          <>
                            <FieldLabel>
                              {field.label}
                              {field.required ? " *" : ""}
                            </FieldLabel>
                            <textarea
                              rows={3}
                              required={field.required}
                              value={String(answers[field.key] ?? "")}
                              onChange={(e) => setAnswers({ ...answers, [field.key]: e.target.value })}
                              placeholder={field.placeholder ?? ""}
                              className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                            />
                          </>
                        ) : field.type === "select" ? (
                          <>
                            <FieldLabel>
                              {field.label}
                              {field.required ? " *" : ""}
                            </FieldLabel>
                            <select
                              required={field.required}
                              value={String(answers[field.key] ?? "")}
                              onChange={(e) => setAnswers({ ...answers, [field.key]: e.target.value })}
                              className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                            >
                              <option value="">Select an option...</option>
                              {opts.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </>
                        ) : field.type === "file" ? (
                          <div className="space-y-1.5">
                            <FieldLabel>
                              {field.label}
                              {field.required ? " *" : ""}
                            </FieldLabel>
                            <div className="p-3 rounded-md bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="text-slate-600">
                                {String(answers[field.key] ?? "").startsWith("file:")
                                  ? "File uploaded & ready"
                                  : /^https?:\/\//i.test(String(answers[field.key] ?? ""))
                                    ? "File link attached"
                                    : "Upload PDF or PNG/JPG image (max 10 MB)"}
                              </span>
                              <div className="flex items-center gap-3">
                                {String(answers[field.key] ?? "").startsWith("file:") && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void openStudentAsset(String(answers[field.key]).slice(5)).catch((err) =>
                                        showError(err, "Unable to open uploaded file.")
                                      )
                                    }
                                    className="font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                                  >
                                    View File
                                  </button>
                                )}
                                <label className="inline-flex items-center px-2.5 py-1 rounded border border-slate-300 bg-white font-medium text-slate-900 hover:bg-slate-100 cursor-pointer">
                                  {busy === `upload-field-${field.key}`
                                    ? "Uploading..."
                                    : String(answers[field.key] ?? "").trim()
                                      ? "Replace File"
                                      : "Upload File"}
                                  <input
                                    type="file"
                                    accept="application/pdf,image/png,image/jpeg"
                                    disabled={busy !== null}
                                    onChange={(e) => {
                                      void handleCustomFileUpload(field.key, field.label, e.target.files?.[0]);
                                      e.target.value = "";
                                    }}
                                    className="hidden"
                                  />
                                </label>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <>
                            <FieldLabel>
                              {field.label}
                              {field.required ? " *" : ""}
                            </FieldLabel>
                            <Input
                              type={
                                field.type === "number"
                                  ? "number"
                                  : field.type === "url"
                                    ? "url"
                                    : field.type === "date"
                                      ? "date"
                                      : "text"
                              }
                              required={field.required}
                              value={String(answers[field.key] ?? "")}
                              onChange={(e) =>
                                setAnswers({
                                  ...answers,
                                  [field.key]:
                                    field.type === "number"
                                      ? e.target.value === ""
                                        ? ""
                                        : Number(e.target.value)
                                      : e.target.value,
                                })
                              }
                              placeholder={field.placeholder ?? ""}
                            />
                          </>
                        )}
                      </div>
                    );
                  })}

                  {(data.drive.external_form_url || data.drive.requires_external_confirmation) && (
                    <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-2.5">
                      <div className="text-sm font-medium text-slate-900">External Company Form Step</div>
                      {data.drive.external_form_url && (
                        <div>
                          <a
                            href={data.drive.external_form_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] underline"
                          >
                            1. Open Company Registration Form &rarr;
                          </a>
                        </div>
                      )}
                      <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={externalConfirmed}
                          onChange={(e) => setExternalConfirmed(e.target.checked)}
                        />
                        2. I have already completed registration on the external company portal
                      </label>
                      {externalConfirmed && (
                        <Input
                          value={externalRef}
                          onChange={(e) => setExternalRef(e.target.value)}
                          placeholder="Company confirmation / reference ID (optional)"
                        />
                      )}
                    </div>
                  )}

                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">
                      Submitting shares your verified CGPA, backlogs, and resume with the Placement Cell &amp; recruiter.
                    </span>
                    <Button type="submit" disabled={busy !== null}>
                      {busy === "apply" ? "Submitting..." : "Submit Application"}
                    </Button>
                  </div>
                </form>
              </Card>
            )
          )}
        </div>
      )}
    </WorkspaceLayout>
  );
}
