export type StudentGender = "Male" | "Female" | "Other";

export interface StudentOnboardingPrefs {
  gender?: StudentGender;
  completedAt?: string;
}

const STORAGE_PREFIX = "cs_student_onboarding_v1";

function buildStorageKey(tenantId?: string | null, userId?: string | null): string {
  return `${STORAGE_PREFIX}:${tenantId ?? "default"}:${userId ?? "anon"}`;
}

export function getStudentOnboardingPrefs(
  tenantId?: string | null,
  userId?: string | null
): StudentOnboardingPrefs {
  try {
    const raw = window.localStorage.getItem(buildStorageKey(tenantId, userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const obj = parsed as Record<string, unknown>;
    const gender =
      obj.gender === "Male" || obj.gender === "Female" || obj.gender === "Other"
        ? obj.gender
        : undefined;
    const completedAt = typeof obj.completedAt === "string" ? obj.completedAt : undefined;
    return { gender, completedAt };
  } catch (err) {
    console.warn("Unable to read student onboarding preferences:", err);
    return {};
  }
}

export function saveStudentOnboardingPrefs(
  tenantId: string | null | undefined,
  userId: string | null | undefined,
  patch: Partial<StudentOnboardingPrefs>
): StudentOnboardingPrefs {
  const prev = getStudentOnboardingPrefs(tenantId, userId);
  const next: StudentOnboardingPrefs = {
    ...prev,
    ...patch,
    completedAt: patch.completedAt ?? prev.completedAt ?? new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(buildStorageKey(tenantId, userId), JSON.stringify(next));
  } catch (err) {
    console.warn("Unable to save student onboarding preferences:", err);
  }
  return next;
}
