import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../app/AuthContext.js";
import { Alert, Button, FieldLabel, Input } from "../../components/ui/primitives.js";
import { AuthLayout } from "../../layouts/AuthLayout.js";
import { loginPortal, verifyMfaLogin } from "../../lib/api.js";

export function RecruiterLoginPage() {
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
      const res = await loginPortal({ email, password, portal: "recruiter" });
      if (res.data.mfa_required) {
        setMfaChallenge({ mfa_token: res.data.mfa_token, email: res.data.email });
        setMfaCode("");
        return;
      }
      setSession({
        token: res.data.token,
        expires_at: res.data.expires_at,
        user: res.data.user,
        role: "recruiter",
        membership: res.data.membership,
        coordinator_scopes: [],
      });
      navigate("/recruiter", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in.");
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
      if (!("membership" in res.data)) {
        throw new Error("Invalid recruiter session returned.");
      }
      setSession({
        token: res.data.token,
        expires_at: res.data.expires_at,
        user: res.data.user,
        role: "recruiter",
        membership: res.data.membership,
        coordinator_scopes: [],
      });
      navigate("/recruiter", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid MFA code.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title="Partner Recruiter Sign-In"
      subtitle="Access drives explicitly assigned to you by a partner institution's Placement Cell."
      footer={
        <Link to="/login" className="text-slate-700 hover:text-slate-900 underline underline-offset-2">
          &larr; Back to Student &amp; Staff login
        </Link>
      }
    >
      {mfaChallenge ? (
        <form onSubmit={handleMfaVerify} className="space-y-4">
          <Alert tone="info">
            Enter your 6-digit authenticator code or backup code for <span className="font-medium">{mfaChallenge.email}</span>.
          </Alert>
          <div>
            <FieldLabel htmlFor="rec-mfa-code">Authenticator or Backup Code</FieldLabel>
            <Input
              id="rec-mfa-code"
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
              {loading ? "Verifying..." : "Verify & Sign In"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setMfaChallenge(null)}>
              Back
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <FieldLabel htmlFor="rec-email">Work Email</FieldLabel>
            <Input
              id="rec-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="talent@company.com"
            />
          </div>
          <div>
            <FieldLabel htmlFor="rec-password">Password</FieldLabel>
            <Input
              id="rec-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <p className="text-xs text-slate-500">
            Recruiter accounts cannot self-register. Access is issued by invitation from a college TPO.
          </p>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" disabled={loading} className="w-full">
            {loading ? "Signing in..." : "Sign in"}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
