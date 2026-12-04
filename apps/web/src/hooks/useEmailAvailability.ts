import { useEffect, useState } from "react";
import { checkEmailAvailability } from "../lib/api.js";

export interface EmailAvailabilityState {
  checking: boolean;
  conflictMessage: string | null;
  existingRole: string | null;
  isBlocked: boolean;
}

export function useEmailAvailability(email: string, enabled = true): EmailAvailabilityState {
  const normalized = email.trim().toLowerCase();
  const isPlausibleEmail =
    enabled && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized);

  const [state, setState] = useState<{
    email: string;
    checking: boolean;
    conflictMessage: string | null;
    existingRole: string | null;
  }>({
    email: "",
    checking: false,
    conflictMessage: null,
    existingRole: null,
  });

  useEffect(() => {
    if (!isPlausibleEmail) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setState((prev) => ({ ...prev, email: normalized, checking: true }));
      checkEmailAvailability(normalized)
        .then((res) => {
          if (cancelled) return;
          setState({
            email: normalized,
            checking: false,
            conflictMessage: res.data.conflict?.message ?? null,
            existingRole: res.data.conflict?.existing_role ?? null,
          });
        })
        .catch(() => {
          if (cancelled) return;
          setState({
            email: normalized,
            checking: false,
            conflictMessage: null,
            existingRole: null,
          });
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isPlausibleEmail, normalized]);

  if (!isPlausibleEmail || state.email !== normalized) {
    return {
      checking: false,
      conflictMessage: null,
      existingRole: null,
      isBlocked: false,
    };
  }

  return {
    checking: state.checking,
    conflictMessage: state.conflictMessage,
    existingRole: state.existingRole,
    isBlocked: Boolean(state.conflictMessage),
  };
}
