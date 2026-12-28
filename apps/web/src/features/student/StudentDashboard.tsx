import { Award, CalendarCheck, CheckCircle2, Compass, ExternalLink, Search, UserCheck } from "lucide-react";
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../../app/AuthContext.js";
import { MfaSecurityCard } from "../../components/MfaSecurityCard.js";
import { PasswordConfirmationFields } from "../../components/PasswordConfirmationFields.js";
import { ResumeAtsAnalyzerCard } from "../../components/ResumeAtsAnalyzerCard.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  DashboardSkeleton,
  EmptyState,
  FeedbackBanners,
  FieldLabel,
  Input,
  MetricStrip,
  MonogramAvatar,
  PageHeader,
  StatusDot,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, apiRequestCached, peekCachedApiResponse } from "../../lib/api.js";
import { formatBatchStanding, formatCtcRange, formatDate, formatDateTime, formatInr, formatLabel } from "../../lib/format.js";
import { validateNewPassword, validateOtpCode } from "../../lib/password.js";
import { openStudentAsset, uploadStudentAsset } from "../../lib/student-files.js";
import { getStudentOnboardingPrefs, saveStudentOnboardingPrefs, type StudentGender } from "../../lib/student-onboarding.js";
import { buildStudentNavItems } from "./student-nav.js";

interface StudentOfferItem {
  offer: {
    id: string;
    offerType: string;
    ctcAmount: string | null;
    stipendAmount: string | null;
    status: string;
    joiningDate: string | null;
  };
  companyName: string;
  driveTitle: string;
}

interface RadarDrive {
  drive_id: string;
  title: string;
  company_name: string;
  company_sector?: string | null;
  company_tier?: string | null;
  company_website?: string | null;
  job_type: string;
  ctc_min: string | null;
  ctc_max: string | null;
  stipend_monthly?: string | null;
  vacancy_count?: number | null;
  compensation_details?: string | null;
  jd_markdown?: string | null;
  required_skills?: string[];
  drive_date?: string | null;
  location: string | null;
  work_mode: string;
  drive_status: string;
  allow_withdrawal: boolean;
  registration_start_at?: string | null;
  registration_end_at: string | null;
  eligibility_criteria?: {
    min_cgpa: string;
    max_active_backlogs: number;
    require_resume: boolean;
    placed_student_policy: string;
  } | null;
  stages?: Array<{ id: string; stage_name: string; sequence_order: number }>;
  form_schema?: Array<{ id: string; key: string; label: string; type: string; required: boolean }>;
  external_form_url?: string | null;
  google_form_url?: string | null;
  requires_external_confirmation?: boolean;
  is_eligible: boolean;
  unmet_reasons: string[];
  overridden: boolean;
  application_id: string | null;
  application_status: string | null;
  custom_answers?: Record<string, string | number | boolean>;
  external_confirmed_at?: string | null;
  current_stage_name: string | null;
}

interface StudentAnnouncement {
  id: string;
  title: string;
  body: string;
  category: string;
  isPinned: boolean;
  authorName: string;
  createdAt: string;
  my_read_at?: string | null;
  my_acknowledged_at?: string | null;
}

interface StudentMockQuestion {
  id: string;
  prompt: string;
  options: string[];
  correct_index?: number;
  explanation?: string;
}

interface StudentMockTest {
  id: string;
  title: string;
  description: string | null;
  topic: string;
  durationMinutes: number;
  passingScorePct: number;
  scheduledFor: string | null;
  questionCount: number;
  questions: StudentMockQuestion[];
  my_attempts: Array<{
    id: string;
    score: number;
    maxScore: number;
    percentage: string;
    passed: boolean;
    submittedAt: string;
  }>;
}

interface MockReviewItem {
  id: string;
  prompt: string;
  options: string[];
  selected_index: number;
  correct_index: number;
  explanation: string | null;
}

interface StageHistoryItem {
  id: string;
  applicationId: string;
  stageName: string;
  outcome: string;
  remarks: string | null;
  createdAt: string;
}

interface ScheduleEntry {
  schedule: {
    id: string;
    slotType: string;
    title: string;
    scheduledStart: string;
    scheduledEnd: string;
    mode: string;
    locationOrLink: string | null;
    interviewerName: string | null;
    status: string;
  };
  driveTitle: string;
  companyName: string;
}

interface StudentDashboardData {
  profile: {
    id: string;
    roll_number: string;
    full_name?: string | null;
    email?: string | null;
    phone?: string | null;
    department_id?: string | null;
    batch_id?: string | null;
    class_section?: string | null;
    department: string | null;
    branch: string | null;
    branch_code: string | null;
    batch: string | null;
    graduation_year: number | null;
    placement_status: string;
    primary_resume_file_id: string | null;
    photo_file_id?: string | null;
    current_cgpa: string;
    active_backlogs: number;
    total_backlogs?: number;
    academic_status?: string;
    participation_status?: string;
    tenth_pct?: string | null;
    twelfth_pct?: string | null;
    diploma_pct?: string | null;
    linkedin_url?: string | null;
    github_url?: string | null;
    portfolio_url?: string | null;
    profile_completeness_pct?: number;
  } | null;
  org_options?: {
    departments: Array<{ id: string; code: string; name: string }>;
    batches: Array<{ id: string; label: string; graduationYear: number | null }>;
  };
  radar: RadarDrive[];
  pending_nudges?: Array<{
    id: string;
    drive_id: string;
    drive_title: string;
    company_name: string;
    nudge_kind: string;
    custom_message: string | null;
    registration_end_at: string | null;
    created_at: string;
  }>;
  stage_history?: StageHistoryItem[];
  schedules?: ScheduleEntry[];
  offers: StudentOfferItem[];
}

type StudentSection = "overview" | "radar" | "applications" | "mock-tests" | "notices" | "offers" | "ats" | "profile";

const SECTION_META: Record<StudentSection, { title: string; fallbackDescription: string }> = {
  overview: {
    title: "Placement Overview",
    fallbackDescription: "Monitor your placement readiness, eligible drives, upcoming rounds, and offers.",
  },
  radar: {
    title: "Opportunity Radar",
    fallbackDescription: "Browse campus placement drives, eligibility rules, hiring rounds, and deadlines.",
  },
  applications: {
    title: "Applications & Schedule",
    fallbackDescription: "Monitor your submitted applications and upcoming placement rounds.",
  },
  "mock-tests": {
    title: "Mock Tests",
    fallbackDescription: "Practice assessments assigned by your Placement Cell.",
  },
  notices: {
    title: "Announcements",
    fallbackDescription: "Official updates and placement circulars for your cohort.",
  },
  offers: {
    title: "Official Offers",
    fallbackDescription: "Review and respond to confirmed placement offers.",
  },
  ats: {
    title: "Resume ATS & Job Match",
    fallbackDescription: "Scan your resume for ATS readiness, compare against job descriptions, and review fixes.",
  },
  profile: {
    title: "Profile & Security",
    fallbackDescription: "Complete your placement profile, resume, and account password.",
  },
};

function resolveStudentSection(pathname: string): StudentSection {
  const normalized = pathname.replace(/\/+$/, "");
  if (normalized === "/student/drives") return "radar";
  if (normalized === "/student/applications") return "applications";
  if (normalized === "/student/mock-tests") return "mock-tests";
  if (normalized === "/student/announcements") return "notices";
  if (normalized === "/student/offers") return "offers";
  if (normalized === "/student/ats") return "ats";
  if (normalized === "/student/profile") return "profile";
  return "overview";
}

function getDriveStatusTone(status: string): "success" | "info" | "warn" | "neutral" {
  if (status === "registration_open") return "success";
  if (status === "in_progress" || status === "published") return "info";
  if (status === "completed") return "neutral";
  return "warn";
}

export function StudentDashboard() {
  const { session } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const returnTo = searchParams.get("returnTo");
  const tab = resolveStudentSection(location.pathname);

  const cachedDash = peekCachedApiResponse<{ data: StudentDashboardData }>("/api/v1/dashboards/student")?.data.data;
  const cachedAnns = peekCachedApiResponse<{ data: StudentAnnouncement[] }>("/api/v1/announcements")?.data.data;
  const cachedTests = peekCachedApiResponse<{ data: StudentMockTest[] }>("/api/v1/mock-tests")?.data.data;

  const [data, setData] = useState<StudentDashboardData | null>(() => cachedDash ?? null);
  const [loading, setLoading] = useState(() => !cachedDash);
  const [announcements, setAnnouncements] = useState<StudentAnnouncement[]>(() =>
    Array.isArray(cachedAnns) ? cachedAnns : []
  );
  const [mockTests, setMockTests] = useState<StudentMockTest[]>(() => (Array.isArray(cachedTests) ? cachedTests : []));
  const [radarFilter, setRadarFilter] = useState<"all" | "eligible" | "open" | "applied">("all");
  const [radarSearch, setRadarSearch] = useState("");
  const [expandedDriveId, setExpandedDriveId] = useState<string | null>(null);
  const [activeMockId, setActiveMockId] = useState<string | null>(null);
  const [mockAnswers, setMockAnswers] = useState<Record<number, number>>({});
  const [lastMockReview, setLastMockReview] = useState<{
    testId: string;
    score: number;
    maxScore: number;
    percentage: string;
    passed: boolean;
    items: MockReviewItem[];
  } | null>(null);
  const [declineOfferId, setDeclineOfferId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");

  // Student self-profile completion fields
  const [profName, setProfName] = useState(() => cachedDash?.profile?.full_name ?? "");
  const [profRoll, setProfRoll] = useState(() => cachedDash?.profile?.roll_number ?? "");
  const [profPhone, setProfPhone] = useState(() => cachedDash?.profile?.phone ?? "");
  const [profGender, setProfGender] = useState<StudentGender | "">(
    () => getStudentOnboardingPrefs(session?.membership?.tenant_id, session?.user.id).gender ?? ""
  );
  const [profDeptId, setProfDeptId] = useState(() => cachedDash?.profile?.department_id ?? "");
  const [profBatchId, setProfBatchId] = useState(() => cachedDash?.profile?.batch_id ?? "");
  const [profSection, setProfSection] = useState(() => cachedDash?.profile?.class_section ?? "");
  const [profTenth, setProfTenth] = useState(() => cachedDash?.profile?.tenth_pct ?? "");
  const [profTwelfth, setProfTwelfth] = useState(() => cachedDash?.profile?.twelfth_pct ?? "");
  const [profDiploma, setProfDiploma] = useState(() => cachedDash?.profile?.diploma_pct ?? "");
  const [profLinkedin, setProfLinkedin] = useState(() => cachedDash?.profile?.linkedin_url ?? "");
  const [profGithub, setProfGithub] = useState(() => cachedDash?.profile?.github_url ?? "");
  const [profPortfolio, setProfPortfolio] = useState(() => cachedDash?.profile?.portfolio_url ?? "");

  // OTP password update state
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpDevCode, setOtpDevCode] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [scanMap, setScanMap] = useState<Record<string, { scan_status: string; scan_summary: string | null }>>({});

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/dashboards/student"));
    setLoading(!hasCached);
    Promise.all([
      apiRequestCached<{ data: StudentDashboardData }>("/api/v1/dashboards/student", undefined, { silent: hasCached }),
      apiRequestCached<{ data: StudentAnnouncement[] }>("/api/v1/announcements", undefined, { silent: hasCached }),
      apiRequestCached<{ data: StudentMockTest[] }>("/api/v1/mock-tests", undefined, { silent: hasCached }),
    ])
      .then(([dash, ann, mt]) => {
        setData(dash.data);
        setAnnouncements(ann.data);
        setMockTests(mt.data);
        const prof = dash.data.profile;
        if (prof) {
          setProfName(prof.full_name ?? "");
          setProfRoll(prof.roll_number ?? "");
          setProfPhone(prof.phone ?? "");
          setProfDeptId(prof.department_id ?? "");
          setProfBatchId(prof.batch_id ?? "");
          setProfSection(prof.class_section ?? "");
          setProfTenth(prof.tenth_pct ?? "");
          setProfTwelfth(prof.twelfth_pct ?? "");
          setProfDiploma(prof.diploma_pct ?? "");
          setProfLinkedin(prof.linkedin_url ?? "");
          setProfGithub(prof.github_url ?? "");
          setProfPortfolio(prof.portfolio_url ?? "");
        }
      })
      .catch((err) => showError(err, "Failed to load student dashboard."))
      .finally(() => setLoading(false));

    apiRequest<{ data: Array<{ id: string; scan_status: string; scan_summary: string | null }> }>("/api/v1/files/scans")
      .then((res) => {
        const next: Record<string, { scan_status: string; scan_summary: string | null }> = {};
        for (const f of res.data ?? []) {
          if (f?.id) next[f.id] = { scan_status: f.scan_status, scan_summary: f.scan_summary };
        }
        setScanMap(next);
      })
      .catch(() => undefined);
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleResumeUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || busy) return;
    setBusy("upload");
    try {
      await uploadStudentAsset({ file, category: "resume" });
      showNotice("Primary resume PDF uploaded and verified.");
      load();
    } catch (err) {
      showError(err, "Resume upload failed.");
    } finally {
      setBusy(null);
      e.target.value = "";
    }
  }

  async function handlePhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || busy) return;
    setBusy("upload-photo");
    try {
      await uploadStudentAsset({ file, category: "photo" });
      showNotice("Passport photo uploaded and verified.");
      load();
    } catch (err) {
      showError(err, "Passport photo upload failed.");
    } finally {
      setBusy(null);
      e.target.value = "";
    }
  }

  async function handleViewResume(fileId: string) {
    try {
      await openStudentAsset(fileId);
    } catch (err) {
      showError(err, "Failed to open file preview.");
    }
  }

  async function handleApply(driveId: string) {
    if (busy) return;
    if (!hasPhone) {
      showError(null, "Complete your one-time contact phone & student details before applying.");
      navigate(`/student/profile?returnTo=${encodeURIComponent(`/apply/${driveId}`)}`);
      return;
    }
    setBusy(driveId);
    try {
      await apiRequest(`/api/v1/applications/drives/${driveId}/apply`, { method: "POST" });
      showNotice("Application submitted.");
      load();
    } catch (err) {
      showError(err, "Failed to submit application.");
    } finally {
      setBusy(null);
    }
  }

  async function handleWithdraw(applicationId: string) {
    if (busy) return;
    setBusy(applicationId);
    try {
      await apiRequest(`/api/v1/applications/${applicationId}/withdraw`, { method: "POST" });
      showNotice("Application withdrawn.");
      load();
    } catch (err) {
      showError(err, "Failed to withdraw application.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRespondOffer(offerId: string, decision: "accepted" | "declined", reason?: string) {
    if (busy) return;
    setBusy(offerId);
    try {
      await apiRequest(`/api/v1/offers/${offerId}/respond`, {
        method: "POST",
        body: JSON.stringify({ decision, reason: reason?.trim() || undefined }),
      });
      showNotice(decision === "accepted" ? "Offer accepted." : "Offer declined.");
      setDeclineOfferId(null);
      setDeclineReason("");
      load();
    } catch (err) {
      showError(err, "Failed to record offer response.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmitMockTest(test: StudentMockTest) {
    if (busy) return;
    setBusy(`mock-${test.id}`);
    try {
      const answers = test.questions.map((_, idx) => mockAnswers[idx] ?? -1);
      const res = await apiRequest<{
        data: {
          attempt: { score: number; maxScore: number; percentage: string; passed: boolean };
          questions_review: MockReviewItem[];
        };
      }>(`/api/v1/mock-tests/${test.id}/submit`, {
        method: "POST",
        body: JSON.stringify({ answers }),
      });
      setLastMockReview({
        testId: test.id,
        score: res.data.attempt.score,
        maxScore: res.data.attempt.maxScore,
        percentage: res.data.attempt.percentage,
        passed: res.data.attempt.passed,
        items: res.data.questions_review,
      });
      setActiveMockId(null);
      setMockAnswers({});
      showNotice(
        `Mock test submitted: ${res.data.attempt.score}/${res.data.attempt.maxScore} (${res.data.attempt.percentage}%).`
      );
      load();
    } catch (err) {
      showError(err, "Failed to submit mock test.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveSelfProfile(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("save-profile");
    try {
      await apiRequest("/api/v1/students/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          full_name: profName.trim() || undefined,
          roll_number: profRoll.trim() || undefined,
          phone: profPhone.trim(),
          department_id: profDeptId || undefined,
          batch_id: profBatchId || undefined,
          class_section: profSection.trim(),
          tenth_pct: profTenth.trim() ? Number(profTenth) : null,
          twelfth_pct: profTwelfth.trim() ? Number(profTwelfth) : null,
          diploma_pct: profDiploma.trim() ? Number(profDiploma) : null,
          linkedin_url: profLinkedin.trim(),
          github_url: profGithub.trim(),
          portfolio_url: profPortfolio.trim(),
        }),
      });
      if (profGender) {
        saveStudentOnboardingPrefs(session?.membership?.tenant_id, session?.user.id, { gender: profGender });
      }
      if (returnTo && returnTo.startsWith("/apply/")) {
        showNotice("One-time profile saved. Redirecting back to drive application...");
        navigate(returnTo);
        return;
      }
      showNotice("One-time student profile saved.");
      load();
    } catch (err) {
      showError(err, "Failed to update profile details.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRequestPasswordOtp() {
    if (busy) return;
    setBusy("req-otp");
    try {
      const res = await apiRequest<{
        data: { sent: boolean; message: string; dev_otp?: string };
      }>("/api/v1/auth/student/password-otp/request", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setOtpRequested(true);
      setOtpDevCode(res.data.dev_otp ?? null);
      showNotice(res.data.message);
    } catch (err) {
      showError(err, "Failed to request OTP.");
    } finally {
      setBusy(null);
    }
  }

  async function handleVerifyPasswordOtp(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const otpError = validateOtpCode(otpCode);
    if (otpError) {
      showError(new Error(otpError), otpError);
      return;
    }
    const passwordError = validateNewPassword(newPassword, confirmPassword);
    if (passwordError) {
      showError(new Error(passwordError), passwordError);
      return;
    }
    setBusy("verify-otp");
    try {
      await apiRequest("/api/v1/auth/student/password-otp/verify", {
        method: "POST",
        body: JSON.stringify({
          otp: otpCode.trim(),
          new_password: newPassword,
        }),
      });
      setOtpRequested(false);
      setOtpDevCode(null);
      setOtpCode("");
      setNewPassword("");
      setConfirmPassword("");
      showNotice("Your password has been updated successfully.");
    } catch (err) {
      showError(err, "OTP verification failed.");
    } finally {
      setBusy(null);
    }
  }

  const p = data?.profile;
  const radar = data?.radar ?? [];
  const offers = data?.offers ?? [];
  const appliedDrives = radar.filter((d) => d.application_id !== null);
  const eligibleCount = radar.filter((d) => d.is_eligible).length;
  const openDrives = radar.filter((d) => d.drive_status === "registration_open");
  const openEligibleDrives = openDrives.filter((d) => d.is_eligible);
  const stageHistory = data?.stage_history ?? [];
  const schedules = data?.schedules ?? [];

  const hasCustomRoll = Boolean(p && p.roll_number && !p.roll_number.startsWith("STU-"));
  const hasPhone = Boolean(p?.phone);
  const hasScores = Boolean(p?.tenth_pct && (p?.twelfth_pct || p?.diploma_pct));
  const hasResume = Boolean(p?.primary_resume_file_id);
  const hasPhoto = Boolean(p?.photo_file_id);
  const hasLinks = Boolean(p?.linkedin_url || p?.github_url || p?.portfolio_url);

  const missingChecklistItems: string[] = [];
  if (p) {
    if (!hasCustomRoll) missingChecklistItems.push("Roll Number");
    if (!hasPhone) missingChecklistItems.push("Phone Number");
    if (!hasScores) missingChecklistItems.push("10th / 12th Scores");
    if (!hasResume) missingChecklistItems.push("Primary Resume (PDF)");
    if (!hasPhoto) missingChecklistItems.push("Passport Photo");
  }

  const standingLabel = formatBatchStanding(p?.graduation_year);
  const normalizedSearch = radarSearch.trim().toLowerCase();
  const filteredRadar = radar.filter((d) => {
    if (radarFilter === "eligible" && !d.is_eligible) return false;
    if (radarFilter === "open" && d.drive_status !== "registration_open") return false;
    if (radarFilter === "applied" && !d.application_id) return false;
    if (!normalizedSearch) return true;
    const haystack = [
      d.company_name,
      d.title,
      d.location ?? "",
      d.company_sector ?? "",
      ...(d.required_skills ?? []),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedSearch);
  });

  const sectionMeta = SECTION_META[tab];

  function renderDriveCard(d: RadarDrive) {
    const expanded = expandedDriveId === d.drive_id;
    const ctcDisplay = formatCtcRange(d.ctc_min, d.ctc_max);
    const missingResumeOnly =
      !d.is_eligible &&
      !d.overridden &&
      d.unmet_reasons.length === 1 &&
      d.unmet_reasons[0]!.toLowerCase().includes("resume");
    const needsFormPage =
      (d.form_schema?.length ?? 0) > 0 || Boolean(d.external_form_url) || Boolean(d.requires_external_confirmation);

    return (
      <div key={d.drive_id} className="p-4 sm:p-5 space-y-4">
        {/* Card Header: Role/Company on left, Status Badges only on right */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <MonogramAvatar name={d.company_name} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-500">
                <span className="uppercase tracking-wide text-slate-600 font-semibold">{d.company_name}</span>
                {d.company_tier && <span>&bull; {d.company_tier}</span>}
                {d.company_sector && <span>&bull; {d.company_sector}</span>}
              </div>
              <h3 className="text-base font-semibold text-slate-900 mt-0.5">{d.title}</h3>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <Badge tone={getDriveStatusTone(d.drive_status)}>
              {d.drive_status === "published" ? "Upcoming" : formatLabel(d.drive_status)}
            </Badge>
            {d.overridden ? (
              <Badge tone="info">Eligible (TPO Override)</Badge>
            ) : d.is_eligible ? (
              <Badge tone="success">Eligible</Badge>
            ) : missingResumeOnly ? (
              <Badge tone="warn">Resume Required</Badge>
            ) : (
              <Badge tone="danger">Not Eligible</Badge>
            )}
            {d.application_status && (
              <Badge tone={d.application_status === "withdrawn" ? "warn" : "info"}>
                {formatLabel(d.application_status)}
              </Badge>
            )}
            {d.current_stage_name && <Badge tone="neutral">{d.current_stage_name}</Badge>}
          </div>
        </div>

        {/* Structured Key Facts Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 border-y border-slate-100 py-3 text-xs">
          <div>
            <div className="text-slate-500">Compensation</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {ctcDisplay ? `CTC ${ctcDisplay}` : d.stipend_monthly ? `Stipend ${formatInr(d.stipend_monthly)}/mo` : "TBD"}
            </div>
            {ctcDisplay && d.stipend_monthly && (
              <div className="text-slate-500 mt-0.5">Stipend {formatInr(d.stipend_monthly)}/mo</div>
            )}
          </div>
          <div>
            <div className="text-slate-500">Role &amp; Location</div>
            <div className="font-medium text-slate-900 mt-0.5">
              {formatLabel(d.job_type)} &bull; {formatLabel(d.work_mode)}
            </div>
            {(d.location || d.vacancy_count) && (
              <div className="text-slate-500 mt-0.5">
                {d.location ?? ""}
                {d.location && d.vacancy_count ? " • " : ""}
                {d.vacancy_count ? `${d.vacancy_count} openings` : ""}
              </div>
            )}
          </div>
          <div>
            <div className="text-slate-500">Eligibility Criteria</div>
            <div className="font-medium text-slate-900 mt-0.5">
              {d.eligibility_criteria
                ? `Min CGPA ${d.eligibility_criteria.min_cgpa} • Max ${d.eligibility_criteria.max_active_backlogs} backlog(s)`
                : "Open to all eligible cohorts"}
            </div>
            {d.eligibility_criteria && (
              <div className="text-slate-500 mt-0.5">
                {d.eligibility_criteria.require_resume ? "PDF Resume Required" : "Resume Optional"}
              </div>
            )}
          </div>
          <div>
            <div className="text-slate-500">Schedule &amp; Pipeline</div>
            <div className="font-medium text-slate-900 mt-0.5">
              {d.registration_end_at
                ? `Closes ${formatDateTime(d.registration_end_at)}`
                : d.drive_date
                  ? `Drive ${formatDateTime(d.drive_date)}`
                  : "Rolling Timeline"}
            </div>
            {d.stages && d.stages.length > 0 && (
              <div className="text-slate-500 mt-0.5">{d.stages.length} selection round(s)</div>
            )}
          </div>
        </div>

        {/* Hiring Pipeline & Skills */}
        {((d.stages && d.stages.length > 0) || (d.required_skills && d.required_skills.length > 0)) && (
          <div className="space-y-2">
            {d.stages && d.stages.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                <span className="font-medium text-slate-700">Rounds:</span>
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-medium">
                  {d.stages.map((s) => s.stage_name).join(" → ")}
                </span>
              </div>
            )}
            {d.required_skills && d.required_skills.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {d.required_skills.map((sk) => (
                  <span
                    key={sk}
                    className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-xs font-medium"
                  >
                    {sk}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Expanded Job Description & Company Details */}
        {expanded && (
          <div className="p-4 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-2.5">
            {d.company_website && (
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-slate-900">Website:</span>
                <a
                  href={d.company_website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline break-all"
                >
                  {d.company_website} <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              </div>
            )}
            {d.compensation_details && (
              <div>
                <span className="font-semibold text-slate-900">Compensation &amp; Terms: </span>
                {d.compensation_details}
              </div>
            )}
            {d.jd_markdown ? (
              <div className="whitespace-pre-wrap leading-relaxed">{d.jd_markdown}</div>
            ) : (
              <div className="text-slate-500">No detailed job description attached yet.</div>
            )}
          </div>
        )}

        {/* Action Footer */}
        <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs">
            {missingResumeOnly ? (
              <span className="text-amber-800 font-medium">
                You meet the academic criteria. Upload your PDF resume to apply.
              </span>
            ) : !d.is_eligible && d.unmet_reasons.length > 0 ? (
              <span className="text-rose-700 font-medium">{d.unmet_reasons.join(" • ")}</span>
            ) : d.application_id && d.application_status !== "withdrawn" ? (
              <span className="text-emerald-700 font-medium">
                Application submitted — track stage updates in Applications &amp; Schedule.
              </span>
            ) : d.drive_status === "registration_open" ? (
              <span className="text-slate-600">
                Registration open — your verified academic profile will be submitted.
              </span>
            ) : (
              <span className="text-slate-500">
                Drive is currently {d.drive_status === "published" ? "upcoming" : formatLabel(d.drive_status).toLowerCase()}.
              </span>
            )}
          </div>

          <div className="w-full sm:w-auto flex flex-wrap items-center gap-2 shrink-0 [&>button]:flex-1 sm:[&>button]:flex-initial [&>a]:flex-1 sm:[&>a]:flex-initial [&>a>button]:w-full sm:[&>a>button]:w-auto [&>label]:flex-1 sm:[&>label]:flex-initial">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setExpandedDriveId(expanded ? null : d.drive_id)}
            >
              {expanded ? "Hide Details" : "View Details"}
            </Button>

            {d.is_eligible && d.google_form_url && d.drive_status === "registration_open" && (
              <a href={d.google_form_url} target="_blank" rel="noopener noreferrer">
                <Button type="button" variant="secondary">
                  Google Form
                </Button>
              </a>
            )}

            {!d.application_id && d.drive_status === "registration_open" && (
              <>
                {d.is_eligible ? (
                  needsFormPage ? (
                    <Link to={`/apply/${d.drive_id}`}>
                      <Button type="button">Apply Now</Button>
                    </Link>
                  ) : (
                    <Button type="button" disabled={busy !== null} onClick={() => handleApply(d.drive_id)}>
                      {busy === d.drive_id ? "Applying..." : "Apply Now"}
                    </Button>
                  )
                ) : missingResumeOnly ? (
                  <label className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md text-sm font-medium bg-[#0A2E2B] hover:bg-[#0F423E] text-white border border-[#0A2E2B] transition cursor-pointer">
                    {busy === "upload" ? "Uploading Resume..." : "Upload Resume to Apply"}
                    <input
                      type="file"
                      accept="application/pdf"
                      disabled={busy !== null}
                      onChange={handleResumeUpload}
                      className="hidden"
                    />
                  </label>
                ) : (
                  <Button type="button" disabled>
                    Not Eligible
                  </Button>
                )}
              </>
            )}

            {d.application_id &&
              d.application_status !== "withdrawn" &&
              (d.external_form_url || d.requires_external_confirmation) &&
              !d.external_confirmed_at && (
                <Link to={`/apply/${d.drive_id}`}>
                  <Button type="button" variant="secondary">
                    Confirm Company Form
                  </Button>
                </Link>
              )}

            {d.application_id && d.external_confirmed_at && (
              <Badge tone="success">Company Form Confirmed</Badge>
            )}

            {d.application_id &&
              d.application_status !== "withdrawn" &&
              d.allow_withdrawal &&
              d.drive_status === "registration_open" && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy !== null}
                  onClick={() => handleWithdraw(d.application_id!)}
                >
                  {busy === d.application_id ? "Withdrawing..." : "Withdraw"}
                </Button>
              )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <WorkspaceLayout
      navItems={buildStudentNavItems({
        radar: radar.length,
        applications: appliedDrives.length,
        mockTests: mockTests.length,
        announcements: announcements.length,
        offers: offers.length,
      })}
    >
      <PageHeader
        title={sectionMeta.title}
        description={
          p
            ? `Roll ${p.roll_number} • ${p.department ?? p.branch ?? "Department Unassigned"} • ${p.batch ?? ""}${
                standingLabel ? ` (${standingLabel})` : ""
              }`
            : sectionMeta.fallbackDescription
        }
        actions={
          p && (
            <div className="flex items-center gap-3">
              <StatusDot tone={p.placement_status === "unplaced" ? "info" : "success"}>
                {formatLabel(p.placement_status)}
              </StatusDot>
              <Badge tone={(p.profile_completeness_pct ?? 0) >= 80 ? "success" : "warn"}>
                Profile {p.profile_completeness_pct ?? 0}%
              </Badge>
            </div>
          )
        }
      />

      <FeedbackBanners error={error} notice={notice} />

      {loading && !data ? (
        <DashboardSkeleton label="Loading your placement portal..." />
      ) : (
        <>

      {p && missingChecklistItems.length > 0 && tab !== "profile" && (
        <Card className="mb-5 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-emerald-50/40">
            <div>
              <div className="text-sm font-semibold text-[#0A2E2B]">
                One-Time Student Registration ({p.profile_completeness_pct ?? 0}% complete)
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Save your details once — future job applications will only ask to review and click Apply.
              </p>
            </div>
            <Badge tone="warn">Missing: {missingChecklistItems.join(", ")}</Badge>
          </div>
          <form onSubmit={handleSaveSelfProfile} className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <FieldLabel>Full Name *</FieldLabel>
                <Input required value={profName} onChange={(e) => setProfName(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Roll Number *</FieldLabel>
                <Input required value={profRoll} onChange={(e) => setProfRoll(e.target.value)} placeholder="23CSE001" />
              </div>
              <div>
                <FieldLabel>Gender *</FieldLabel>
                <select
                  required={!profGender}
                  value={profGender}
                  onChange={(e) => setProfGender(e.target.value as StudentGender | "")}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-[#04786E]"
                >
                  <option value="">Select gender...</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <FieldLabel>Mobile Number *</FieldLabel>
                <Input
                  type="tel"
                  required
                  minLength={8}
                  value={profPhone}
                  onChange={(e) => setProfPhone(e.target.value)}
                  placeholder="10-digit mobile"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <FieldLabel>10th Percentage (%)</FieldLabel>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={profTenth}
                  onChange={(e) => setProfTenth(e.target.value)}
                  placeholder="e.g. 92.4"
                />
              </div>
              <div>
                <FieldLabel>12th Percentage (%)</FieldLabel>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={profTwelfth}
                  onChange={(e) => setProfTwelfth(e.target.value)}
                  placeholder="e.g. 89.0"
                />
              </div>
              <div className="flex items-end justify-between gap-2">
                <div className="flex-1 text-xs">
                  <div className="text-slate-600 font-medium mb-1">Resume PDF</div>
                  <label className="inline-flex items-center justify-center w-full px-3 py-2 rounded-md border border-slate-200 bg-white font-medium text-[#0A2E2B] hover:bg-slate-50 cursor-pointer">
                    {busy === "upload" ? "Uploading..." : hasResume ? "Resume Ready (Replace)" : "Upload Resume PDF"}
                    <input
                      type="file"
                      accept="application/pdf"
                      disabled={busy !== null}
                      onChange={handleResumeUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <span className="text-xs text-slate-500">
                Verified CGPA ({p.current_cgpa}) &amp; Backlogs ({p.active_backlogs}) are synced automatically.
              </span>
              <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
                <Button type="button" variant="secondary" onClick={() => navigate("/student/profile")} className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs">
                  Complete Profile
                </Button>
                <Button type="submit" disabled={busy !== null} className="h-9 sm:h-8 px-3.5 py-0 sm:py-0 text-xs">
                  {busy === "save-profile" ? "Saving..." : "Save & Continue"}
                </Button>
              </div>
            </div>
          </form>
        </Card>
      )}

      {tab === "overview" && (data?.pending_nudges ?? []).length > 0 && (
        <div className="mb-5">
          <Alert tone="info">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="font-semibold">
                  Missed Drive Prevention: {(data?.pending_nudges ?? []).length} open drive reminder(s)
                </div>
                <div className="text-xs mt-0.5">
                  {(data?.pending_nudges ?? [])
                    .slice(0, 2)
                    .map((n) => `${n.company_name} — ${n.drive_title}${n.custom_message ? ` ("${n.custom_message}")` : ""}`)
                    .join(" • ")}
                </div>
              </div>
              <Button type="button" onClick={() => navigate(`/apply/${data!.pending_nudges![0]!.drive_id}`)}>
                Apply Now
              </Button>
            </div>
          </Alert>
        </div>
      )}

      {tab === "overview" && (
        <div className="space-y-5">
          <MetricStrip>
            <Link
              to="/student/profile"
              className="px-4 py-3.5 sm:px-5 sm:py-4 hover:bg-slate-50/80 transition group min-w-0 block"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Verified CGPA</span>
                <Award className="w-4 h-4 text-[#04786E]/80 shrink-0" />
              </div>
              <div className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] mt-1 tabular-nums group-hover:text-[#04786E] transition-colors">
                {p?.current_cgpa ?? "0.00"}
              </div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">
                {p?.active_backlogs ?? 0} active backlogs{p?.tenth_pct ? ` • 10th ${p.tenth_pct}%` : ""}
              </div>
            </Link>

            <Link
              to="/student/drives"
              className="px-4 py-3.5 sm:px-5 sm:py-4 hover:bg-slate-50/80 transition group min-w-0 block"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Eligible Drives</span>
                <Compass className="w-4 h-4 text-[#04786E]/80 shrink-0" />
              </div>
              <div className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] mt-1 tabular-nums group-hover:text-[#04786E] transition-colors">
                {eligibleCount}
              </div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">
                {radar.length} active &bull; {openDrives.length} open now
              </div>
            </Link>

            <Link
              to="/student/applications"
              className="px-4 py-3.5 sm:px-5 sm:py-4 hover:bg-slate-50/80 transition group min-w-0 block"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Applications</span>
                <CalendarCheck className="w-4 h-4 text-[#04786E]/80 shrink-0" />
              </div>
              <div className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] mt-1 tabular-nums group-hover:text-[#04786E] transition-colors">
                {appliedDrives.length}
              </div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">
                {schedules.length} schedule(s) &bull; {offers.length} offer(s)
              </div>
            </Link>

            <Link
              to="/student/profile"
              className="px-4 py-3.5 sm:px-5 sm:py-4 hover:bg-slate-50/80 transition group min-w-0 block"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Readiness</span>
                <UserCheck className="w-4 h-4 text-[#04786E]/80 shrink-0" />
              </div>
              <div className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] mt-1 tabular-nums group-hover:text-[#04786E] transition-colors">
                {p?.profile_completeness_pct ?? 0}%
              </div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">
                Resume {hasResume ? "Ready" : "Missing"} &bull; Photo {hasPhoto ? "Ready" : "Missing"}
              </div>
            </Link>
          </MetricStrip>

          <div className="bg-white border border-slate-200/85 rounded-xl grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 overflow-hidden">
            <section className="flex flex-col">
              <div className="px-5 py-4 border-b border-slate-100 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm sm:text-base font-semibold text-[#0A2E2B]">Placement Readiness Checklist</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Complete these items once so you can apply to drives in 1 click.
                    </p>
                  </div>
                  <Badge tone={(p?.profile_completeness_pct ?? 0) >= 100 ? "success" : "info"}>
                    {p?.profile_completeness_pct ?? 0}%
                  </Badge>
                </div>

                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#04786E] to-[#16C952] transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, p?.profile_completeness_pct ?? 0))}%` }}
                  />
                </div>
              </div>

              <div className="divide-y divide-slate-100 text-sm">
                <Link
                  to="/student/profile"
                  className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50/80 transition"
                >
                  <span className="min-w-0 leading-snug text-slate-800">1. Roll Number &amp; Contact Phone</span>
                  <Badge tone={hasCustomRoll && hasPhone ? "success" : "warn"}>
                    {hasCustomRoll && hasPhone ? "Done" : "Pending"}
                  </Badge>
                </Link>
                <Link
                  to="/student/profile"
                  className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50/80 transition"
                >
                  <span className="min-w-0 leading-snug text-slate-800">2. 10th &amp; 12th / Diploma Scores</span>
                  <Badge tone={hasScores ? "success" : "warn"}>{hasScores ? "Done" : "Pending"}</Badge>
                </Link>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-3">
                  <span className="min-w-0 leading-snug text-slate-800">3. Primary Resume (PDF)</span>
                  <div className="flex items-center justify-between sm:justify-end gap-2.5">
                    <div className="flex items-center gap-3">
                      {p?.primary_resume_file_id && (
                        <button
                          type="button"
                          onClick={() => handleViewResume(p.primary_resume_file_id!)}
                          className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                        >
                          View
                        </button>
                      )}
                      <label className="text-xs font-medium text-slate-900 hover:underline cursor-pointer">
                        {busy === "upload" ? "Uploading..." : hasResume ? "Replace" : "Upload PDF"}
                        <input
                          type="file"
                          accept="application/pdf"
                          disabled={busy !== null}
                          onChange={handleResumeUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <Badge tone={hasResume ? "success" : "warn"}>{hasResume ? "Ready" : "Missing"}</Badge>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-3">
                  <span className="min-w-0 leading-snug text-slate-800">4. Passport Photo (JPG/PNG)</span>
                  <div className="flex items-center justify-between sm:justify-end gap-2.5">
                    <div className="flex items-center gap-3">
                      {p?.photo_file_id && (
                        <button
                          type="button"
                          onClick={() => handleViewResume(p.photo_file_id!)}
                          className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                        >
                          View
                        </button>
                      )}
                      <label className="text-xs font-medium text-slate-900 hover:underline cursor-pointer">
                        {busy === "upload-photo" ? "Uploading..." : hasPhoto ? "Replace" : "Upload"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          disabled={busy !== null}
                          onChange={handlePhotoUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <Badge tone={hasPhoto ? "success" : "warn"}>{hasPhoto ? "Ready" : "Required"}</Badge>
                  </div>
                </div>
                <Link
                  to="/student/profile"
                  className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50/80 transition"
                >
                  <span className="min-w-0 leading-snug text-slate-800">5. LinkedIn / GitHub / Portfolio Links</span>
                  <Badge tone={hasLinks ? "success" : "neutral"}>{hasLinks ? "Added" : "Optional"}</Badge>
                </Link>
              </div>
            </section>

            <section className="flex flex-col">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
                <h2 className="text-sm sm:text-base font-semibold text-[#0A2E2B]">Upcoming Interviews &amp; Notices</h2>
                <Link to="/student/announcements" className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline whitespace-nowrap">
                  All Notices &rarr;
                </Link>
              </div>

              {schedules.length === 0 && announcements.length === 0 ? (
                <EmptyState
                  title="No upcoming schedules or circulars"
                  description="Assigned interview slots, assessments, and Placement Cell announcements will surface here."
                />
              ) : (
                <div className="divide-y divide-slate-100">
                  {schedules.slice(0, 3).map(({ schedule: s, companyName, driveTitle }) => (
                    <div key={s.id} className="px-5 py-3.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-slate-900">
                          {companyName} &mdash; {s.title}
                        </span>
                        <Badge tone="info">{formatLabel(s.slotType)}</Badge>
                      </div>
                      <div className="text-xs text-slate-600">
                        {driveTitle} &bull; {formatDateTime(s.scheduledStart)} &bull; {formatLabel(s.mode)}
                      </div>
                    </div>
                  ))}
                  {announcements.slice(0, 3).map((a) => (
                    <div key={a.id} className="px-5 py-3.5 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-slate-900">{a.title}</span>
                        {a.isPinned && <Badge tone="warn">Pinned</Badge>}
                        <Badge tone="info">{formatLabel(a.category)}</Badge>
                      </div>
                      <div className="text-xs text-slate-500">
                        {a.authorName} &bull; {formatDateTime(a.createdAt)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Active Placement Drives ({openEligibleDrives.length > 0 ? openEligibleDrives.length : radar.length})
              </h2>
              <Link to="/student/drives" className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline">
                View All Drives &rarr;
              </Link>
            </div>
            {radar.length === 0 ? (
              <EmptyState
                title="No published placement drives yet"
                description="Once your Placement Cell publishes campus drives, eligible opportunities and deadlines will appear here."
              />
            ) : (
              <div className="divide-y divide-slate-100">
                {(openEligibleDrives.length > 0 ? openEligibleDrives : radar).slice(0, 3).map(renderDriveCard)}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "radar" && (
        <Card className="overflow-hidden">
          <div className="px-3.5 sm:px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0">
              {(
                [
                  { id: "all", label: `All (${radar.length})` },
                  { id: "eligible", label: `Eligible (${eligibleCount})` },
                  { id: "open", label: `Registration Open (${openDrives.length})` },
                  { id: "applied", label: `Applied (${appliedDrives.length})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setRadarFilter(f.id)}
                  className={`px-3 py-2 sm:py-1.5 rounded-lg sm:rounded-md text-xs font-medium cursor-pointer transition whitespace-nowrap shrink-0 ${
                    radarFilter === f.id ? "bg-[#0A2E2B] text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={radarSearch}
                onChange={(e) => setRadarSearch(e.target.value)}
                placeholder="Search company, role, skill..."
                className="pl-8 py-1.5 text-xs"
              />
            </div>
          </div>

          {filteredRadar.length === 0 ? (
            <EmptyState
              title="No matching placement drives"
              description="Published campus drives matching your current filter will appear here once your Placement Cell opens registrations."
            />
          ) : (
            <div className="divide-y divide-slate-100">{filteredRadar.map(renderDriveCard)}</div>
          )}
        </Card>
      )}

      {tab === "applications" && (
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Upcoming Interviews &amp; Assessments ({schedules.length})</h2>
            </div>
            {schedules.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">No interview or assessment slots assigned yet.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {schedules.map(({ schedule: s, companyName, driveTitle }) => (
                  <div key={s.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-slate-900">
                        {companyName} &mdash; {s.title} ({driveTitle})
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {formatLabel(s.slotType)} &bull; {formatDateTime(s.scheduledStart)} &bull; {formatLabel(s.mode)}
                        {s.locationOrLink ? ` (${s.locationOrLink})` : ""}
                        {s.interviewerName ? ` • ${s.interviewerName}` : ""}
                      </div>
                    </div>
                    <Badge tone={s.status === "completed" ? "success" : s.status === "cancelled" ? "danger" : "info"}>
                      {formatLabel(s.status)}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="overflow-hidden">
            {appliedDrives.length === 0 ? (
              <EmptyState title="No applications submitted yet" description="Apply to an eligible open drive on the Opportunity Radar tab to track recruitment stages here." />
            ) : (
              <div className="divide-y divide-slate-100">
                {appliedDrives.map((d) => {
                  const logs = stageHistory.filter((h) => h.applicationId === d.application_id);
                  return (
                    <div key={d.drive_id} className="p-4 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="font-medium text-slate-900">
                            {d.company_name} &mdash; {d.title}
                          </div>
                          <div className="text-xs text-slate-500">
                            Current Stage: {d.current_stage_name ?? "Registered"}
                          </div>
                        </div>
                        <Badge tone={d.application_status === "selected" ? "success" : d.application_status === "rejected" ? "danger" : "info"}>
                          {formatLabel(d.application_status)}
                        </Badge>
                      </div>
                      {logs.length > 0 && (
                        <div className="bg-slate-50 rounded-md p-3 border border-slate-200 space-y-1.5">
                          <div className="text-xs font-medium text-slate-600">Stage History</div>
                          {logs.map((l) => (
                            <div key={l.id} className="text-xs text-slate-700 flex flex-wrap justify-between gap-2">
                              <span>
                                <span className="font-medium">{l.stageName}</span> &bull; {formatLabel(l.outcome)}
                                {l.remarks ? ` — ${l.remarks}` : ""}
                              </span>
                              <span className="text-slate-400">{formatDateTime(l.createdAt)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "mock-tests" && (
        <div className="space-y-4">
          {lastMockReview && (
            <Card className="p-5 border-teal-200 bg-teal-50/40 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-slate-900">
                  Latest Result: {lastMockReview.score}/{lastMockReview.maxScore} ({lastMockReview.percentage}%)
                </div>
                <Badge tone={lastMockReview.passed ? "success" : "warn"}>
                  {lastMockReview.passed ? "Passed" : "Keep Practicing"}
                </Badge>
              </div>
              <div className="space-y-2 text-xs">
                {lastMockReview.items.map((item, idx) => (
                  <div key={item.id} className="p-3 rounded bg-white border border-slate-200 space-y-1">
                    <div className="font-medium text-slate-900">
                      {idx + 1}. {item.prompt}
                    </div>
                    <div className={item.selected_index === item.correct_index ? "text-emerald-700" : "text-rose-700"}>
                      Your answer: {item.selected_index >= 0 ? item.options[item.selected_index] : "Unanswered"} &bull;{" "}
                      Correct: {item.options[item.correct_index]}
                    </div>
                    {item.explanation && <div className="text-slate-600">{item.explanation}</div>}
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Practice Mock Tests ({mockTests.length})</h2>
            </div>
            {mockTests.length === 0 ? (
              <EmptyState title="No mock tests published yet" description="TPO-published readiness assessments will appear here." />
            ) : (
              <div className="divide-y divide-slate-100">
                {mockTests.map((t) => {
                  const latest = t.my_attempts[0];
                  const isTaking = activeMockId === t.id;
                  return (
                    <div key={t.id} className="p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="font-medium text-slate-900">{t.title}</div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {formatLabel(t.topic)} &bull; {t.questionCount} questions &bull; {t.durationMinutes} min &bull;
                            Pass mark: {t.passingScorePct}%
                          </div>
                          {t.description && <div className="text-xs text-slate-600 mt-1">{t.description}</div>}
                        </div>
                        <div className="flex items-center gap-2">
                          {latest && (
                            <Badge tone={latest.passed ? "success" : "warn"}>
                              Last: {latest.score}/{latest.maxScore} ({latest.percentage}%)
                            </Badge>
                          )}
                          <Button
                            type="button"
                            variant={isTaking ? "secondary" : "primary"}
                            onClick={() => {
                              setMockAnswers({});
                              setActiveMockId(isTaking ? null : t.id);
                            }}
                          >
                            {isTaking ? "Cancel" : latest ? "Retake Test" : "Start Mock Test"}
                          </Button>
                        </div>
                      </div>

                      {isTaking && (
                        <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-4">
                          {t.questions.map((q, qIdx) => (
                            <div key={q.id} className="space-y-2">
                              <div className="text-sm font-medium text-slate-900">
                                {qIdx + 1}. {q.prompt}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {q.options.map((opt, optIdx) => (
                                  <label
                                    key={optIdx}
                                    className={`flex items-center gap-2 p-2.5 rounded border text-xs cursor-pointer ${
                                      mockAnswers[qIdx] === optIdx
                                        ? "border-[#04786E] bg-emerald-50/40 font-medium"
                                        : "border-slate-200 bg-white/70"
                                    }`}
                                  >
                                    <input
                                      type="radio"
                                      name={`q-${t.id}-${qIdx}`}
                                      checked={mockAnswers[qIdx] === optIdx}
                                      onChange={() => setMockAnswers((prev) => ({ ...prev, [qIdx]: optIdx }))}
                                    />
                                    <span>{opt}</span>
                                  </label>
                                ))}
                              </div>
                            </div>
                          ))}
                          <Button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => handleSubmitMockTest(t)}
                          >
                            {busy === `mock-${t.id}` ? "Grading..." : "Submit Mock Test"}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "notices" && (
        <Card className="overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Placement Cell Announcements ({announcements.length})</h2>
            <span className="text-xs text-slate-500">
              {announcements.filter((a) => !a.my_read_at).length} unread &bull;{" "}
              {announcements.filter((a) => a.my_acknowledged_at).length} acknowledged
            </span>
          </div>
          {announcements.length === 0 ? (
            <EmptyState title="No announcements yet" description="Drive announcements, mock test alerts, and deadlines appear here." />
          ) : (
            <div className="divide-y divide-slate-100">
              {announcements.map((a) => (
                <div key={a.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{a.title}</span>
                      {a.isPinned && <Badge tone="warn">Pinned</Badge>}
                      <Badge tone="info">{formatLabel(a.category)}</Badge>
                      {!a.my_read_at ? (
                        <Badge tone="warn">Unread</Badge>
                      ) : a.my_acknowledged_at ? (
                        <Badge tone="success">Acknowledged</Badge>
                      ) : (
                        <Badge tone="neutral">Read</Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {!a.my_read_at && (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy !== null}
                          onClick={async () => {
                            setBusy(`read-${a.id}`);
                            try {
                              await apiRequest(`/api/v1/announcements/${a.id}/read`, { method: "POST" });
                              load();
                            } catch (err) {
                              showError(err, "Failed to mark announcement read.");
                            } finally {
                              setBusy(null);
                            }
                          }}
                        >
                          Mark Read
                        </Button>
                      )}
                      {!a.my_acknowledged_at && (
                        <Button
                          type="button"
                          disabled={busy !== null}
                          onClick={async () => {
                            setBusy(`ack-${a.id}`);
                            try {
                              await apiRequest(`/api/v1/announcements/${a.id}/acknowledge`, { method: "POST" });
                              showNotice(`Acknowledged "${a.title}".`);
                              load();
                            } catch (err) {
                              showError(err, "Failed to acknowledge announcement.");
                            } finally {
                              setBusy(null);
                            }
                          }}
                        >
                          {busy === `ack-${a.id}` ? "Saving..." : "Acknowledge"}
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="text-xs text-slate-500">
                    {a.authorName} &bull; {formatDateTime(a.createdAt)}
                    {a.my_acknowledged_at ? ` • Acknowledged ${formatDateTime(a.my_acknowledged_at)}` : ""}
                  </div>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap">{a.body}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === "offers" && (
        <Card className="overflow-hidden">
          {offers.length === 0 ? (
            <EmptyState
              title="No official offers yet"
              description="Official job offers confirmed and released by your Training & Placement Officer will appear here."
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {offers.map(({ offer, companyName, driveTitle }) => (
                <div key={offer.id} className="p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="font-medium text-slate-900">
                        {companyName} &mdash; {driveTitle}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {formatLabel(offer.offerType)}
                        {offer.ctcAmount ? ` • CTC ${formatInr(offer.ctcAmount)}` : ""}
                        {offer.stipendAmount ? ` • Stipend ${formatInr(offer.stipendAmount)}/mo` : ""}
                        {offer.joiningDate ? ` • Joining ${formatDate(offer.joiningDate)}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={offer.status === "accepted" ? "success" : offer.status === "declined" ? "danger" : "info"}
                      >
                        {formatLabel(offer.status)}
                      </Badge>
                      {(offer.status === "released_to_student" || offer.status === "released") && (
                        <>
                          <Button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => handleRespondOffer(offer.id, "accepted")}
                          >
                            {busy === offer.id ? "Saving..." : "Accept Offer"}
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            disabled={busy !== null}
                            onClick={() => {
                              setDeclineOfferId(offer.id);
                              setDeclineReason("");
                            }}
                          >
                            Decline
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  {declineOfferId === offer.id && (
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-3 flex flex-col sm:flex-row sm:items-center gap-2">
                      <Input
                        value={declineReason}
                        onChange={(e) => setDeclineReason(e.target.value)}
                        placeholder="Optional reason for declining offer"
                      />
                      <div className="flex gap-2">
                        <Button
                          variant="danger"
                          disabled={busy !== null}
                          onClick={() => handleRespondOffer(offer.id, "declined", declineReason)}
                        >
                          Confirm Decline
                        </Button>
                        <Button variant="secondary" onClick={() => setDeclineOfferId(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
      {tab === "profile" && p && (
        <div className="space-y-6">
          {returnTo && (
            <Alert tone="info">
              Complete your one-time profile details below — once saved, you will be redirected back to apply with one click.
            </Alert>
          )}
          <div className="bg-white border border-slate-200/85 rounded-xl grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 overflow-hidden">
            <section className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#0A2E2B]">Verified Academic Record</h2>
                <StatusDot tone="info">{formatLabel(p.academic_status ?? "active")}</StatusDot>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-4 pt-2 border-t border-slate-100 text-xs">
                <div>
                  <div className="text-slate-400 font-medium">Verified CGPA</div>
                  <div className="text-lg font-semibold text-[#0A2E2B] mt-0.5 tabular-nums">{p.current_cgpa}</div>
                </div>
                <div>
                  <div className="text-slate-400 font-medium">Active Backlogs</div>
                  <div className="text-lg font-semibold text-[#0A2E2B] mt-0.5 tabular-nums">{p.active_backlogs}</div>
                </div>
                <div>
                  <div className="text-slate-400 font-medium">Total Backlogs</div>
                  <div className="text-lg font-semibold text-[#0A2E2B] mt-0.5 tabular-nums">{p.total_backlogs ?? 0}</div>
                </div>
                <div>
                  <div className="text-slate-400 font-medium">Placement Status</div>
                  <div className="font-medium text-slate-900 mt-0.5">{formatLabel(p.placement_status)}</div>
                </div>
                <div className="col-span-2">
                  <div className="text-slate-400 font-medium">Cohort &amp; Standing</div>
                  <div className="font-medium text-slate-900 mt-0.5">
                    {p.batch ?? "—"}
                    {standingLabel ? ` (${standingLabel})` : ""}
                  </div>
                </div>
              </div>
            </section>

            <section className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#0A2E2B]">Document Vault</h2>
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#04786E]" /> Attached to all applications
                </span>
              </div>
              <div className="divide-y divide-slate-100 border-t border-slate-100 text-xs">
                <div className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-medium text-slate-800">
                      <span>Primary Resume (PDF)</span>
                      <StatusDot tone={hasResume ? "success" : "warn"}>{hasResume ? "Ready" : "Missing"}</StatusDot>
                    </div>
                    {p.primary_resume_file_id && scanMap[p.primary_resume_file_id] && (
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Security Scan: {scanMap[p.primary_resume_file_id]!.scan_status}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {p.primary_resume_file_id && (
                      <button
                        type="button"
                        onClick={() => handleViewResume(p.primary_resume_file_id!)}
                        className="font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                      >
                        View PDF
                      </button>
                    )}
                    <label className="px-2.5 py-1 rounded-md border border-slate-200 bg-white font-medium text-slate-800 hover:bg-slate-50 cursor-pointer">
                      {busy === "upload" ? "Uploading..." : hasResume ? "Replace PDF" : "Upload PDF"}
                      <input
                        type="file"
                        accept="application/pdf"
                        disabled={busy !== null}
                        onChange={handleResumeUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                <div className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-medium text-slate-800">
                      <span>Passport Photo (JPG/PNG)</span>
                      <StatusDot tone={hasPhoto ? "success" : "warn"}>{hasPhoto ? "Ready" : "Required"}</StatusDot>
                    </div>
                    {p.photo_file_id && scanMap[p.photo_file_id] && (
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Security Scan: {scanMap[p.photo_file_id]!.scan_status}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {p.photo_file_id && (
                      <button
                        type="button"
                        onClick={() => handleViewResume(p.photo_file_id!)}
                        className="font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                      >
                        View Photo
                      </button>
                    )}
                    <label className="px-2.5 py-1 rounded-md border border-slate-200 bg-white font-medium text-slate-800 hover:bg-slate-50 cursor-pointer">
                      {busy === "upload-photo" ? "Uploading..." : hasPhoto ? "Replace Photo" : "Upload Photo"}
                      <input
                        type="file"
                        accept="image/png,image/jpeg"
                        disabled={busy !== null}
                        onChange={handlePhotoUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="p-6 lg:col-span-2 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Complete Your Student Profile</h2>
                  <p className="text-xs text-slate-500">
                    Fill in your remaining contact, academic, and portfolio details so 1-Click Auto-Apply has everything ready.
                  </p>
                </div>
                <Badge tone="info">{p.profile_completeness_pct ?? 0}% Complete</Badge>
              </div>
              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0A2E2B] transition-all"
                  style={{ width: `${Math.min(100, Math.max(0, p.profile_completeness_pct ?? 0))}%` }}
                />
              </div>

            <form onSubmit={handleSaveSelfProfile} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Full Name *</FieldLabel>
                  <Input required value={profName} onChange={(e) => setProfName(e.target.value)} />
                </div>
                <div>
                  <FieldLabel>Roll Number *</FieldLabel>
                  <Input
                    required
                    value={profRoll}
                    onChange={(e) => setProfRoll(e.target.value)}
                    placeholder="e.g. 23CSE001"
                  />
                </div>
                <div>
                  <FieldLabel>Phone Number *</FieldLabel>
                  <Input
                    type="tel"
                    required
                    minLength={8}
                    value={profPhone}
                    onChange={(e) => setProfPhone(e.target.value)}
                    placeholder="10-digit mobile number"
                  />
                </div>
                <div>
                  <FieldLabel>Gender</FieldLabel>
                  <select
                    value={profGender}
                    onChange={(e) => setProfGender(e.target.value as StudentGender | "")}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-[#04786E]"
                  >
                    <option value="">Select gender...</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <FieldLabel>Class / Section</FieldLabel>
                  <Input
                    value={profSection}
                    onChange={(e) => setProfSection(e.target.value)}
                    placeholder="e.g. CSE-A"
                  />
                </div>
                {data?.org_options && data.org_options.departments.length > 0 && (
                  <div>
                    <FieldLabel>Department</FieldLabel>
                    <select
                      value={profDeptId}
                      onChange={(e) => setProfDeptId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      {data.org_options.departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.code} — {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {data?.org_options && data.org_options.batches.length > 0 && (
                  <div>
                    <FieldLabel>Graduation Batch</FieldLabel>
                    <select
                      value={profBatchId}
                      onChange={(e) => setProfBatchId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      {data.org_options.batches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <FieldLabel>10th Percentage (%)</FieldLabel>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={profTenth}
                    onChange={(e) => setProfTenth(e.target.value)}
                    placeholder="e.g. 92.4"
                  />
                </div>
                <div>
                  <FieldLabel>12th Percentage (%)</FieldLabel>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={profTwelfth}
                    onChange={(e) => setProfTwelfth(e.target.value)}
                    placeholder="e.g. 89.0"
                  />
                </div>
                <div>
                  <FieldLabel>Diploma % (if applicable)</FieldLabel>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={profDiploma}
                    onChange={(e) => setProfDiploma(e.target.value)}
                    placeholder="Optional"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <FieldLabel>LinkedIn URL</FieldLabel>
                  <Input
                    type="url"
                    value={profLinkedin}
                    onChange={(e) => setProfLinkedin(e.target.value)}
                    placeholder="https://linkedin.com/in/..."
                  />
                </div>
                <div>
                  <FieldLabel>GitHub URL</FieldLabel>
                  <Input
                    type="url"
                    value={profGithub}
                    onChange={(e) => setProfGithub(e.target.value)}
                    placeholder="https://github.com/..."
                  />
                </div>
                <div>
                  <FieldLabel>Portfolio URL</FieldLabel>
                  <Input
                    type="url"
                    value={profPortfolio}
                    onChange={(e) => setProfPortfolio(e.target.value)}
                    placeholder="https://..."
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <span className="text-xs text-slate-500">
                  Verified CGPA ({p.current_cgpa}) &amp; Active Backlogs ({p.active_backlogs}) are managed by your Placement Cell.
                </span>
                <Button type="submit" disabled={busy !== null}>
                  {busy === "save-profile"
                    ? "Saving..."
                    : returnTo
                      ? "Save Profile & Continue to Apply"
                      : "Save Profile Details"}
                </Button>
              </div>
            </form>
          </Card>

          <Card className="p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Change Password via OTP</h2>
              <p className="text-xs text-slate-500 mt-1">
                Replace your initial password anytime by verifying a 6-digit OTP sent to{" "}
                <span className="font-medium text-slate-700">{p.email ?? "your email"}</span>.
              </p>
            </div>

            {!otpRequested ? (
              <Button type="button" disabled={busy !== null} onClick={handleRequestPasswordOtp} className="w-full">
                {busy === "req-otp" ? "Generating OTP..." : "Send 6-Digit OTP"}
              </Button>
            ) : (
              <form onSubmit={handleVerifyPasswordOtp} className="space-y-3">
                {otpDevCode && (
                  <Alert tone="info">
                    Dev Mode OTP (email skipped locally): <span className="font-mono font-bold">{otpDevCode}</span>
                  </Alert>
                )}
                <div>
                  <FieldLabel htmlFor="student-otp-code">6-Digit OTP</FieldLabel>
                  <Input
                    id="student-otp-code"
                    required
                    inputMode="numeric"
                    pattern="\d{6}"
                    minLength={6}
                    maxLength={6}
                    autoComplete="one-time-code"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="123456"
                  />
                </div>
                <PasswordConfirmationFields
                  passwordId="student-new-pass"
                  confirmId="student-confirm-pass"
                  password={newPassword}
                  confirmPassword={confirmPassword}
                  onPasswordChange={setNewPassword}
                  onConfirmPasswordChange={setConfirmPassword}
                  passwordPlaceholder="Choose a strong password"
                  confirmPlaceholder="Re-enter password"
                />
                <div className="flex gap-2">
                  <Button type="submit" disabled={busy !== null} className="flex-1">
                    {busy === "verify-otp" ? "Updating..." : "Update Password"}
                  </Button>
                  <Button type="button" variant="secondary" disabled={busy !== null} onClick={handleRequestPasswordOtp}>
                    Resend
                  </Button>
                </div>
              </form>
            )}
          </Card>
        </div>

        <MfaSecurityCard />
        </div>
      )}

      {tab === "ats" && <ResumeAtsAnalyzerCard hasPrimaryResume={hasResume} drives={radar} />}
        </>
      )}
    </WorkspaceLayout>
  );
}
