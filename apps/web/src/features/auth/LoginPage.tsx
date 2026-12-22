import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getHomeRouteForRole, useAuth } from "../../app/AuthContext.js";
import { PasswordConfirmationFields } from "../../components/PasswordConfirmationFields.js";
import { Alert, Button, FieldLabel, Input } from "../../components/ui/primitives.js";
import { AuthLayout } from "../../layouts/AuthLayout.js";
import { apiRequest, loginPortal, verifyMfaLogin } from "../../lib/api.js";
import { validateNewPassword, validateOtpCode } from "../../lib/password.js";

export function LoginPage() {
  const [portal, setPortal] = useState<"student" | "staff">("student");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaChallenge, setMfaChallenge] = useState<{ mfa_token: string; email: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Student OTP password reset/update mode
  const [otpMode, setOtpMode] = useState(false);
  const [otpEmail, setOtpEmail] = useState("");
  const [otpStep, setOtpStep] = useState<"request" | "verify">("request");
  const [otpCode, setOtpCode] = useState("");
  const [otpNewPass, setOtpNewPass] = useState("");
  const [otpConfirmPass, setOtpConfirmPass] = useState("");
  const [otpDevCode, setOtpDevCode] = useState<string | null>(null);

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
      if (res.data.mfa_required) {
        setMfaChallenge({ mfa_token: res.data.mfa_token, email: res.data.email });
        setMfaCode("");
        return;
      }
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

  async function handleMfaVerify(e: FormEvent) {
    e.preventDefault();
    if (!mfaChallenge) return;
    setError(null);
    setLoading(true);
    try {
      const res = await verifyMfaLogin({ mfa_token: mfaChallenge.mfa_token, code: mfaCode.trim() });
      if (!("membership" in res.data)) {
        throw new Error("Invalid portal session returned.");
      }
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
      setError(err instanceof Error ? err.message : "Invalid MFA code.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ data: { message: string; dev_otp?: string } }>(
        "/api/v1/auth/student/password-otp/request",
        {
          method: "POST",
          body: JSON.stringify({ email: otpEmail.trim().toLowerCase() }),
        }
      );
      setOtpDevCode(res.data.dev_otp ?? null);
      setNotice(res.data.message);
      setOtpStep("verify");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send OTP.");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const otpError = validateOtpCode(otpCode);
    if (otpError) {
      setError(otpError);
      return;
    }
    const passwordError = validateNewPassword(otpNewPass, otpConfirmPass);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    setLoading(true);
    try {
      await apiRequest("/api/v1/auth/student/password-otp/verify", {
        method: "POST",
        body: JSON.stringify({
          email: otpEmail.trim().toLowerCase(),
          otp: otpCode.trim(),
          new_password: otpNewPass,
        }),
      });
      setNotice("Password updated! Sign in with your new password below.");
      setEmail(otpEmail.trim().toLowerCase());
      setPassword("");
      setOtpMode(false);
      setOtpStep("request");
      setOtpCode("");
      setOtpNewPass("");
      setOtpConfirmPass("");
      setOtpDevCode(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to verify OTP.");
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
            setOtpMode(false);
            setError(null);
            setNotice(null);
          }}
          className={`py-1.5 text-sm font-medium rounded transition cursor-pointer ${
            portal === "staff" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
          }`}
        >
          Staff
        </button>
      </div>

      {mfaChallenge ? (
        <form onSubmit={handleMfaVerify} className="space-y-4">
          <Alert tone="info">
            Two-factor authentication is enabled for <span className="font-medium">{mfaChallenge.email}</span>. Enter your 6-digit authenticator code or backup code.
          </Alert>
          <div>
            <FieldLabel htmlFor="login-mfa-code">Authenticator or Backup Code</FieldLabel>
            <Input
              id="login-mfa-code"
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
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setMfaChallenge(null);
                setMfaCode("");
                setError(null);
              }}
            >
              Back
            </Button>
          </div>
        </form>
      ) : otpMode && portal === "student" ? (
        otpStep === "request" ? (
          <form onSubmit={handleRequestOtp} className="space-y-4">
            <div className="text-xs text-slate-600">
              Enter your student email to receive a 6-digit OTP and set a new password.
            </div>
            <div>
              <FieldLabel htmlFor="otp-email">Student Email</FieldLabel>
              <Input
                id="otp-email"
                type="email"
                required
                value={otpEmail}
                onChange={(e) => setOtpEmail(e.target.value)}
                placeholder="rollno@college.edu.in"
              />
            </div>
            {error && <Alert tone="danger">{error}</Alert>}
            {notice && <Alert tone="info">{notice}</Alert>}
            <Button type="submit" disabled={loading} className="w-full">
              {loading ? "Sending OTP..." : "Send 6-Digit OTP"}
            </Button>
            <button
              type="button"
              onClick={() => {
                setOtpMode(false);
                setError(null);
                setNotice(null);
              }}
              className="w-full text-xs text-slate-600 hover:text-slate-900 underline cursor-pointer"
            >
              Back to Sign In
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            {otpDevCode && (
              <Alert tone="info">
                Dev Mode OTP: <span className="font-mono font-bold">{otpDevCode}</span>
              </Alert>
            )}
            <div>
              <FieldLabel htmlFor="otp-code">6-Digit OTP</FieldLabel>
              <Input
                id="otp-code"
                required
                inputMode="numeric"
                pattern="\d{6}"
                minLength={6}
                maxLength={6}
                autoComplete="one-time-code"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
              />
            </div>
            <PasswordConfirmationFields
              passwordId="otp-new-pass"
              confirmId="otp-confirm-pass"
              password={otpNewPass}
              confirmPassword={otpConfirmPass}
              onPasswordChange={setOtpNewPass}
              onConfirmPasswordChange={setOtpConfirmPass}
            />
            {error && <Alert tone="danger">{error}</Alert>}
            {notice && <Alert tone="info">{notice}</Alert>}
            <Button type="submit" disabled={loading} className="w-full">
              {loading ? "Updating Password..." : "Verify OTP & Set Password"}
            </Button>
            <button
              type="button"
              onClick={() => {
                setOtpStep("request");
                setOtpCode("");
                setOtpNewPass("");
                setOtpConfirmPass("");
                setError(null);
              }}
              className="w-full text-xs text-slate-600 hover:text-slate-900 underline cursor-pointer"
            >
              Request another OTP
            </button>
          </form>
        )
      ) : (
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
          {notice && <Alert tone="info">{notice}</Alert>}

          <Button type="submit" disabled={loading} className="w-full">
            {loading ? "Signing in..." : `Sign in as ${portal === "student" ? "Student" : "Staff"}`}
          </Button>

          {portal === "student" && (
            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setOtpMode(true);
                  setOtpEmail(email);
                  setOtpStep("request");
                  setError(null);
                  setNotice(null);
                }}
                className="text-xs text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
              >
                Change / Reset Password with OTP
              </button>
            </div>
          )}
        </form>
      )}
    </AuthLayout>
  );
}
