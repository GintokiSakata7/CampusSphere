export interface PasswordChecks {
  minLength: boolean;
  maxLength: boolean;
  noOuterSpaces: boolean;
  hasLetter: boolean;
  hasNumber: boolean;
}

export function getPasswordChecks(password: string): PasswordChecks {
  return {
    minLength: password.length >= 8,
    maxLength: password.length <= 128,
    noOuterSpaces: password === password.trim() && password.trim().length > 0,
    hasLetter: /[A-Za-z]/.test(password),
    hasNumber: /\d/.test(password),
  };
}

export function validateOtpCode(otp: string): string | null {
  if (!/^\d{6}$/.test(otp.trim())) {
    return "Enter the 6-digit numeric OTP sent to your email.";
  }
  return null;
}

export function validateNewPassword(password: string, confirmPassword: string): string | null {
  const checks = getPasswordChecks(password);
  if (!checks.minLength) {
    return "Password must be at least 8 characters.";
  }
  if (!checks.maxLength) {
    return "Password must be at most 128 characters.";
  }
  if (!checks.noOuterSpaces) {
    return "Password cannot start or end with spaces.";
  }
  if (!checks.hasLetter || !checks.hasNumber) {
    return "Password must include at least one letter and one number.";
  }
  if (password !== confirmPassword) {
    return "Passwords do not match.";
  }
  return null;
}
