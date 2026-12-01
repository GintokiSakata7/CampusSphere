import type { CollegeRegistrationRequestSchema } from "@campusbridge/shared";
import type { z } from "zod";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

export type CollegeRegistrationInput = z.infer<typeof CollegeRegistrationRequestSchema>;

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error?.message ?? `Request failed (${res.status})`);
  }
  return payload as T;
}

export function submitCollegeRegistration(data: CollegeRegistrationInput) {
  return apiRequest<{ data: { id: string; status: string } }>("/api/v1/platform/college-requests", {
    method: "POST",
    body: JSON.stringify(data),
  });
}
