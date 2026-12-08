import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getHomeRouteForRole, useAuth } from "../../app/AuthContext.js";
import { Alert, Button, FieldLabel, Input } from "../../components/ui/primitives.js";
import { AuthLayout } from "../../layouts/AuthLayout.js";
import { loginPortal } from "../../lib/api.js";

export function LoginPage() {
  const [portal, setPortal] = useState<"student" | "staff">("student");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const { setSession } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawRedirect = searchParams.get("redirect") ?? "";
  const safeRedirect = rawRedirect.startsWith("/") && !rawRedirect.startsWith("//") ? rawRedirect : null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await loginPortal({ email, password, portal });
      setSession({
        token: res.data.token,
        expires_at: res.data.expires_at,
        user: res.data.user,
        role: res.data.membership.role,
        membership: res.data.membership,
        coordinator_scopes: res.data.coordinator_scopes,
      });
      navigate(safeRedirect ?? getHomeRouteForRole(res.data.membership.role), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title="Sign in to your placement portal"
      subtitle="Access opportunities, applications, and institutional placement operations."
      footer={
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <Link to="/register-college" className="text-slate-700 hover:text-slate-900 underline underline-offset-2">
            Register an institution
          </Link>
          <Link to="/recruiter/login" className="text-slate-600 hover:text-slate-900 underline underline-offset-2">
            Partner Recruiter sign-in
          </Link>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md mb-5" role="tablist" aria-label="Account type">
        <button
          type="button"
          role="tab"
          aria-selected={portal === "student"}
          onClick={() => {
            setPortal("student");
            setError(null);
          }}
          className={`py-1.5 text-sm font-medium rounded transition cursor-pointer ${
            portal === "student" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
          }`}
        >
          Student
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={portal === "staff"}
          onClick={() => {
            setPortal("staff");
            setError(null);
          }}
          className={`py-1.5 text-sm font-medium rounded transition cursor-pointer ${
            portal === "staff" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
          }`}
        >
          Staff
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <FieldLabel htmlFor="login-email">
            {portal === "student" ? "Institutional Email" : "Staff Email"}
          </FieldLabel>
          <Input
            id="login-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={portal === "student" ? "rollno@college.edu.in" : "placement@college.edu.in"}
          />
        </div>
        <div>
          <FieldLabel htmlFor="login-password">Password</FieldLabel>
          <Input
            id="login-password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter password"
          />
        </div>

        {portal === "staff" && (
          <p className="text-xs text-slate-500">
            For Training &amp; Placement Officers and Coordinators. Your access role is resolved from your college&apos;s
            Primary TPO assignment.
          </p>
        )}

        {error && <Alert tone="danger">{error}</Alert>}

        <Button type="submit" disabled={loading} className="w-full">
          {loading ? "Signing in..." : `Sign in as ${portal === "student" ? "Student" : "Staff"}`}
        </Button>
      </form>
    </AuthLayout>
  );
}
