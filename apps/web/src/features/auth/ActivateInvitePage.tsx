import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getHomeRouteForRole, useAuth } from "../../app/AuthContext.js";
import { Alert, Badge, Button, FieldLabel, Input } from "../../components/ui/primitives.js";
import { AuthLayout } from "../../layouts/AuthLayout.js";
import { acceptInvitation, getInvitationPreview } from "../../lib/api.js";

export function ActivateInvitePage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [preview, setPreview] = useState<{
    email: string;
    role: string;
    tenant_name: string;
    metadata: { full_name?: string; is_primary_owner?: boolean };
  } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { setSession } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!token) {
      setLoadError("Missing activation token.");
      return;
    }
    getInvitationPreview(token)
      .then((res) => {
        setPreview(res.data);
        setFullName(res.data.metadata.full_name ?? "");
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : "Invalid or expired invitation.");
      });
  }, [token]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirmPassword) {
      setSubmitError("Passwords do not match.");
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await acceptInvitation({ token, full_name: fullName, password });
      setSession({
        token: res.data.token,
        expires_at: res.data.expires_at,
        user: res.data.user,
        role: res.data.membership.role,
        membership: res.data.membership,
        coordinator_scopes: res.data.coordinator_scopes,
      });
      navigate(getHomeRouteForRole(res.data.membership.role), { replace: true });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to activate account.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Activate Your Account"
      subtitle="Establish your credentials to join your institution on CampusSphere."
      footer={
        <Link to="/login" className="text-slate-700 hover:text-slate-900 underline underline-offset-2">
          &larr; Return to sign in
        </Link>
      }
    >
      {loadError ? (
        <Alert tone="danger">{loadError}</Alert>
      ) : !preview ? (
        <div className="text-sm text-slate-500">Verifying invitation link...</div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
            <div className="text-xs text-slate-500">{preview.tenant_name}</div>
            <div className="text-sm font-medium text-slate-900">{preview.email}</div>
            <div className="pt-1">
              <Badge tone="info">
                {preview.role === "tpo" && preview.metadata.is_primary_owner
                  ? "Primary TPO"
                  : preview.role.toUpperCase()}
              </Badge>
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="act-name">Full Name</FieldLabel>
            <Input id="act-name" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </div>
          <div>
            <FieldLabel htmlFor="act-pass">Create Password (min 8 chars)</FieldLabel>
            <Input
              id="act-pass"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel htmlFor="act-pass2">Confirm Password</FieldLabel>
            <Input
              id="act-pass2"
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>

          {submitError && <Alert tone="danger">{submitError}</Alert>}
          <Button type="submit" disabled={submitting} className="w-full">
            {submitting ? "Activating..." : "Activate Account"}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
