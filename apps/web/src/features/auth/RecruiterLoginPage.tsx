import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../app/AuthContext.js";
import { Alert, Button, FieldLabel, Input } from "../../components/ui/primitives.js";
import { AuthLayout } from "../../layouts/AuthLayout.js";
import { loginPortal } from "../../lib/api.js";

export function RecruiterLoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
    </AuthLayout>
  );
}
