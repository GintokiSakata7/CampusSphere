import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../app/AuthContext.js";
import { Alert, Button, FieldLabel, Input } from "../../components/ui/primitives.js";
import { AuthLayout } from "../../layouts/AuthLayout.js";
import { loginPlatform, verifyMfaLogin } from "../../lib/api.js";

/**
 * Direct-access operator login for Majin Studios. Intentionally unlinked from public UI.
 */
export function PlatformLoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaChallenge, setMfaChallenge] = useState<{ mfa_token: string; email: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const { setSession } = useAuth();
  const navigate = useNavigate();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await loginPlatform({ email, password });
      if (res.data.mfa_required) {
        setMfaChallenge({ mfa_token: res.data.mfa_token, email: res.data.email });
        setMfaCode("");
        return;
      }
      setSession({
        token: res.data.token,
        expires_at: res.data.expires_at,
        user: res.data.user,
        role: "super_admin",
        membership: null,
        coordinator_scopes: [],
      });
      navigate("/platform", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleMfaVerify(e: FormEvent) {
    e.preventDefault();
    if (!mfaChallenge) return;
    setError(null);
    setLoading(true);
    try {
      const res = await verifyMfaLogin({ mfa_token: mfaChallenge.mfa_token, code: mfaCode.trim() });
      setSession({
        token: res.data.token,
        expires_at: res.data.expires_at,
        user: res.data.user,
        role: "super_admin",
        membership: null,
        coordinator_scopes: [],
      });
      navigate("/platform", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid MFA code.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title="Platform Operations"
      subtitle="Authorized Majin Studios operator access."
    >
      {mfaChallenge ? (
        <form onSubmit={handleMfaVerify} className="space-y-4">
          <Alert tone="info">
            Enter the 6-digit authenticator code or backup code for <span className="font-medium">{mfaChallenge.email}</span>.
          </Alert>
          <div>
            <FieldLabel htmlFor="plat-mfa-code">Authenticator or Backup Code</FieldLabel>
            <Input
              id="plat-mfa-code"
              required
              autoComplete="one-time-code"
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
              placeholder="123456 or XXXX-XXXX"
            />
          </div>
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex gap-2">
            <Button type="submit" disabled={loading} className="flex-1">
              {loading ? "Verifying..." : "Verify & Continue"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setMfaChallenge(null)}>
              Back
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <FieldLabel htmlFor="plat-email">Operator Email</FieldLabel>
            <Input
              id="plat-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="operator@majinstudios.com"
            />
          </div>
          <div>
            <FieldLabel htmlFor="plat-password">Password</FieldLabel>
            <Input
              id="plat-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" disabled={loading} className="w-full">
            {loading ? "Verifying..." : "Continue"}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
