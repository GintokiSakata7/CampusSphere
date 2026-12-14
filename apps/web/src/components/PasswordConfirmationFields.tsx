import { getPasswordChecks } from "../lib/password.js";
import { FieldLabel, Input } from "./ui/primitives.js";

interface PasswordConfirmationFieldsProps {
  passwordId: string;
  confirmId: string;
  password: string;
  confirmPassword: string;
  onPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  passwordLabel?: string;
  confirmLabel?: string;
  passwordPlaceholder?: string;
  confirmPlaceholder?: string;
}

export function PasswordConfirmationFields({
  passwordId,
  confirmId,
  password,
  confirmPassword,
  onPasswordChange,
  onConfirmPasswordChange,
  passwordLabel = "New Password (min 8 chars)",
  confirmLabel = "Confirm New Password",
  passwordPlaceholder = "Choose a new password",
  confirmPlaceholder = "Re-enter new password",
}: PasswordConfirmationFieldsProps) {
  const checks = getPasswordChecks(password);
  const showMismatch = confirmPassword.length > 0 && password !== confirmPassword;
  const showMatch = confirmPassword.length > 0 && password === confirmPassword;

  return (
    <>
      <div>
        <FieldLabel htmlFor={passwordId}>{passwordLabel}</FieldLabel>
        <Input
          id={passwordId}
          type="password"
          required
          minLength={8}
          maxLength={128}
          autoComplete="new-password"
          value={password}
          onChange={(e) => onPasswordChange(e.target.value)}
          placeholder={passwordPlaceholder}
        />
        {password.length > 0 && (
          <ul className="mt-1.5 space-y-0.5 text-xs">
            <li className={checks.minLength ? "text-emerald-700" : "text-slate-500"}>
              {checks.minLength ? "✓" : "•"} At least 8 characters
            </li>
            <li className={checks.hasLetter && checks.hasNumber ? "text-emerald-700" : "text-slate-500"}>
              {checks.hasLetter && checks.hasNumber ? "✓" : "•"} Includes at least one letter and one number
            </li>
            {!checks.noOuterSpaces && (
              <li className="text-rose-700">• Cannot start or end with spaces</li>
            )}
          </ul>
        )}
      </div>

      <div>
        <FieldLabel htmlFor={confirmId}>{confirmLabel}</FieldLabel>
        <Input
          id={confirmId}
          type="password"
          required
          minLength={8}
          maxLength={128}
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => onConfirmPasswordChange(e.target.value)}
          placeholder={confirmPlaceholder}
          aria-invalid={showMismatch || undefined}
        />
        {showMismatch && <p className="mt-1 text-xs text-rose-700 font-medium">Passwords do not match.</p>}
        {showMatch && <p className="mt-1 text-xs text-emerald-700 font-medium">Passwords match.</p>}
      </div>
    </>
  );
}
