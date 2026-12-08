import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../../app/AuthContext.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  FeedbackBanners,
  FieldLabel,
  Input,
  PageHeader,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { AuthLayout } from "../../layouts/AuthLayout.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { formatDateTime, formatInr, formatLabel } from "../../lib/format.js";

interface DriveFormField {
  id: string;
  key: string;
  label: string;
  type: "text" | "textarea" | "number" | "select" | "checkbox" | "url";
  required: boolean;
  options?: string[];
  placeholder?: string;
}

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
    requires_external_confirmation: boolean;
  };
  prefill: {
    roll_number: string;
    full_name: string;
    email: string;
    department: string;
    batch: string;
    current_cgpa: string;
    active_backlogs: number;
    has_resume: boolean;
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
    if (busy || !driveId) return;
    setBusy("apply");
    try {
      await apiRequest(`/api/v1/applications/drives/${driveId}/apply`, {
        method: "POST",
        body: JSON.stringify({
          custom_answers: answers,
          external_confirmed: externalConfirmed,
          external_confirmation_ref: externalRef.trim() || undefined,
        }),
      });
      showNotice("Registration submitted! Your institutional profile and answers have been recorded.");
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

  const navHome = session.role === "student" ? "/student" : "/tpo/drives";

  return (
    <WorkspaceLayout navItems={[{ label: "Back to Portal", to: navHome }]}>
      <PageHeader
        title={data ? `${data.drive.company_name} — ${data.drive.title}` : "Drive Registration Form"}
        description="Verified college records are attached automatically — complete only drive-specific questions below."
      />

      <FeedbackBanners error={error} notice={notice} />

      {loading && !data ? (
        <Card className="p-8 text-center text-sm text-slate-500">Loading drive registration form...</Card>
      ) : !data ? (
        <Card className="p-6">
          <Alert tone="danger">
            Drive registration form could not be loaded. Verify you are signed in with the correct institution account.
          </Alert>
        </Card>
      ) : (
        <div className="space-y-6 max-w-3xl">
          <Card className="p-5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm text-slate-600">
                {formatLabel(data.drive.job_type)} &bull; {formatLabel(data.drive.work_mode)}
                {data.drive.location ? ` • ${data.drive.location}` : ""}
                {data.drive.ctc_max ? ` • CTC ${formatInr(data.drive.ctc_max)}` : ""}
                {data.drive.stipend_monthly ? ` • Stipend ${formatInr(data.drive.stipend_monthly)}/mo` : ""}
              </div>
              <Badge tone={data.drive.status === "registration_open" ? "success" : "warn"}>
                {formatLabel(data.drive.status)}
              </Badge>
            </div>
            {data.drive.registration_end_at && (
              <div className="text-xs text-slate-500">Closes {formatDateTime(data.drive.registration_end_at)}</div>
            )}
            {data.drive.jd_markdown && (
              <div className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-700 whitespace-pre-wrap">
                {data.drive.jd_markdown}
              </div>
            )}
          </Card>

          {data.prefill && (
            <Card className="p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-semibold text-slate-900">Pre-Filled Verified Institutional Details</h2>
                <Badge tone="info">Locked from College DB</Badge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Roll Number</div>
                  <div className="font-mono font-medium text-slate-900">{data.prefill.roll_number}</div>
                </div>
                <div>
                  <div className="text-slate-500">Name</div>
                  <div className="font-medium text-slate-900">{data.prefill.full_name}</div>
                </div>
                <div>
                  <div className="text-slate-500">Department</div>
                  <div className="font-medium text-slate-900">{data.prefill.department}</div>
                </div>
                <div>
                  <div className="text-slate-500">Batch</div>
                  <div className="font-medium text-slate-900">{data.prefill.batch}</div>
                </div>
                <div>
                  <div className="text-slate-500">CGPA</div>
                  <div className="font-medium text-slate-900 tabular-nums">{data.prefill.current_cgpa}</div>
                </div>
                <div>
                  <div className="text-slate-500">Active Backlogs</div>
                  <div className="font-medium text-slate-900 tabular-nums">{data.prefill.active_backlogs}</div>
                </div>
                <div className="col-span-2">
                  <div className="text-slate-500">Email &amp; Resume</div>
                  <div className="font-medium text-slate-900">
                    {data.prefill.email} &bull; {data.prefill.has_resume ? "Resume Ready" : "No PDF Uploaded"}
                  </div>
                </div>
              </div>
            </Card>
          )}

          {data.eligibility && !data.eligibility.is_eligible && !data.existing_application && (
            <Alert tone="danger">
              You are not currently eligible for this drive: {data.eligibility.unmet_reasons.join(" • ")}
            </Alert>
          )}

          {session.role === "tpo" && (
            <Alert tone="info">
              You are previewing this shareable student form as a TPO. Share link:{" "}
              <span className="font-mono text-xs">{window.location.href}</span>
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
                  {data.drive.form_schema.map((f) => (
                    <div key={f.id} className="text-sm flex justify-between gap-4">
                      <span className="text-slate-500">{f.label}:</span>
                      <span className="font-medium text-slate-900">
                        {String(data.existing_application?.custom_answers?.[f.key] ?? "—")}
                      </span>
                    </div>
                  ))}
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
                      className="inline-block text-sm font-medium text-blue-900 underline"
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
              <Card className="p-6">
                <h2 className="text-base font-semibold text-slate-900 mb-1">Complete Drive Registration</h2>
                <p className="text-xs text-slate-500 mb-4">
                  Answer any company-specific questions below and confirm your submission in one place.
                </p>

                <form onSubmit={handleSubmitApply} className="space-y-4">
                  {data.drive.form_schema.map((field) => (
                    <div key={field.id}>
                      {field.type === "checkbox" ? (
                        <label className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            required={field.required}
                            checked={Boolean(answers[field.key])}
                            onChange={(e) => setAnswers({ ...answers, [field.key]: e.target.checked })}
                          />
                          <span>
                            {field.label}
                            {field.required ? " *" : ""}
                          </span>
                        </label>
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
                            {(field.options ?? []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </>
                      ) : (
                        <>
                          <FieldLabel>
                            {field.label}
                            {field.required ? " *" : ""}
                          </FieldLabel>
                          <Input
                            type={field.type === "number" ? "number" : field.type === "url" ? "url" : "text"}
                            required={field.required}
                            value={String(answers[field.key] ?? "")}
                            onChange={(e) =>
                              setAnswers({
                                ...answers,
                                [field.key]: field.type === "number" ? Number(e.target.value) : e.target.value,
                              })
                            }
                            placeholder={field.placeholder ?? ""}
                          />
                        </>
                      )}
                    </div>
                  ))}

                  {(data.drive.external_form_url || data.drive.requires_external_confirmation) && (
                    <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-2.5">
                      <div className="text-sm font-medium text-slate-900">External Company Form Step</div>
                      {data.drive.external_form_url && (
                        <div>
                          <a
                            href={data.drive.external_form_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-medium text-blue-900 underline"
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

                  <Button type="submit" disabled={busy !== null}>
                    {busy === "apply" ? "Submitting Registration..." : "Submit Drive Registration"}
                  </Button>
                </form>
              </Card>
            )
          )}
        </div>
      )}
    </WorkspaceLayout>
  );
}
