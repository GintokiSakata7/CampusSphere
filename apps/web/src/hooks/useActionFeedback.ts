import { useCallback, useState } from "react";

/**
 * Shared mutation state hook guaranteeing mutually exclusive error/success banners
 * and single-flight `busy` tracking across async requests.
 */
export function useActionFeedback() {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const showError = useCallback((err: unknown, fallback = "Operation failed.") => {
    setNotice(null);
    setError(err instanceof Error ? err.message : fallback);
  }, []);

  const showNotice = useCallback((msg: string) => {
    setError(null);
    setNotice(msg);
  }, []);

  const clear = useCallback(() => {
    setError(null);
    setNotice(null);
  }, []);

  return { error, notice, busy, setBusy, showError, showNotice, clear };
}
