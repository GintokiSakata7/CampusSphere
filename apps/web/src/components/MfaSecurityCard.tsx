import { ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../lib/api.js";
import { Alert, Badge, Button, Card, FieldLabel, Input } from "./ui/primitives.js";

interface MfaStatusData {
  mfa_enabled: boolean;
  has_secret_configured: boolean;
  backup_codes_remaining: number;
  recommended_or_required: boolean;
}

interface MfaSetupData {
  secret: string;
  otpauth_uri: string;
  backup_codes: string[];
}

export function MfaSecurityCard({ compact = false }: { compact?: boolean }) {
  const [status, setStatus] = useState<MfaStatusData | null>(null);
  const [setupData, setSetupData] = useState<MfaSetupData | null>(null);
  const [confirmCode, setConfirmCode] = useState("");
  const [disableMode, setDisableMode] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadStatus = useCallback(() => {
    apiRequest<{ data: MfaStatusData }>("/api/v1/auth/mfa/status")
      .then((res) => setStatus(res.data))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  async function handleStartSetup() {
    if (busy) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ data: MfaSetupData }>("/api/v1/auth/mfa/setup", { method: "POST" });
      setSetupData(res.data);
      setConfirmCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to initialize MFA setup.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmSetup(e: FormEvent) {
    e.preventDefault();
    if (busy || !/^\d{6}$/.test(confirmCode.trim())) {
      setError("Enter a valid 6-digit authenticator code.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await apiRequest("/api/v1/auth/mfa/confirm", {
        method: "POST",
        body: JSON.stringify({ code: confirmCode.trim() }),
      });
      setSetupData(null);
      setConfirmCode("");
      setNotice("Two-factor authentication (TOTP) is now enabled on your account.");
      loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to confirm MFA code.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await apiRequest("/api/v1/auth/mfa/disable", {
        method: "POST",
        body: JSON.stringify({
          current_password: disablePassword,
          code: disableCode.trim(),
        }),
      });
      setDisableMode(false);
      setDisablePassword("");
      setDisableCode("");
      setNotice("Two-factor authentication has been disabled.");
      loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to disable MFA.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={`${compact ? "p-5" : "p-6"} space-y-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">Two-Factor Authentication (Authenticator App)</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Protect your account with a 6-digit TOTP authenticator code (Google Authenticator, Authy, 1Password) plus backup codes.
          </p>
        </div>
        <Badge tone={status?.mfa_enabled ? "success" : status?.recommended_or_required ? "warn" : "neutral"}>
          {status?.mfa_enabled ? "MFA Enabled" : status?.recommended_or_required ? "Recommended" : "Not Enabled"}
        </Badge>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}

      {!status?.mfa_enabled && !setupData && (
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-xs text-slate-500">
            {status?.recommended_or_required
              ? "Recommended for Platform Operators and Primary TPOs."
              : "Optional extra protection at sign-in."}
          </span>
          <Button type="button" disabled={busy} onClick={handleStartSetup}>
            {busy ? "Preparing..." : "Set Up Authenticator MFA"}
          </Button>
        </div>
      )}

      {setupData && (
        <form onSubmit={handleConfirmSetup} className="space-y-4 p-4 rounded-md bg-slate-50 border border-slate-200">
          <div className="space-y-1.5 text-xs text-slate-700">
            <div className="font-semibold text-slate-900">1. Add this key to your Authenticator app</div>
            <div className="font-mono text-sm bg-white border border-slate-300 rounded px-3 py-2 select-all break-all">
              {setupData.secret}
            </div>
            <div className="text-[11px] text-slate-500 break-all">
              URI: <span className="font-mono">{setupData.otpauth_uri}</span>
            </div>
          </div>

          <div className="space-y-1.5 text-xs">
            <div className="font-semibold text-slate-900">2. Save your one-time recovery backup codes</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {setupData.backup_codes.map((c) => (
                <div key={c} className="font-mono text-xs bg-white border border-slate-200 rounded px-2.5 py-1.5 text-center">
                  {c}
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="sm:col-span-2">
              <FieldLabel htmlFor="mfa-confirm-code">3. Enter 6-digit code to activate</FieldLabel>
              <Input
                id="mfa-confirm-code"
                required
                inputMode="numeric"
                maxLength={6}
                value={confirmCode}
                onChange={(e) => setConfirmCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={busy} className="flex-1">
                {busy ? "Verifying..." : "Verify & Enable"}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setSetupData(null)}>
                Cancel
              </Button>
            </div>
          </div>
        </form>
      )}

      {status?.mfa_enabled && !disableMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
          <span className="text-slate-600">
            Active • <span className="font-medium text-slate-900">{status.backup_codes_remaining}</span> recovery backup code(s) remaining.
          </span>
          <Button type="button" variant="secondary" onClick={() => setDisableMode(true)}>
            Disable MFA
          </Button>
        </div>
      )}

      {status?.mfa_enabled && disableMode && (
        <form onSubmit={handleDisable} className="space-y-3 p-4 rounded-md bg-slate-50 border border-slate-200">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel htmlFor="mfa-disable-pass">Current Password</FieldLabel>
              <Input
                id="mfa-disable-pass"
                type="password"
                required
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
              />
            </div>
            <div>
              <FieldLabel htmlFor="mfa-disable-code">6-Digit or Backup Code</FieldLabel>
              <Input
                id="mfa-disable-code"
                required
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                placeholder="123456 or XXXX-XXXX"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDisableMode(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={busy}>
              {busy ? "Disabling..." : "Confirm Disable MFA"}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
