function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInvitationShell(params: {
  eyebrow: string;
  heading: string;
  badgeText: string;
  intro: string;
  details: Array<{ label: string; value: string }>;
  ctaLabel: string;
  ctaUrl: string;
  expiryNote: string;
}): { html: string; text: string } {
  const rowsHtml = params.details
    .map(
      (d) =>
        `<tr><td style="padding:6px 0;color:#64748b;font-size:13px;width:140px;">${escapeHtml(d.label)}</td><td style="padding:6px 0;color:#0f172a;font-size:13px;font-weight:600;">${escapeHtml(d.value)}</td></tr>`
    )
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(params.heading)}</title>
</head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <span style="display:none!important;visibility:hidden;font-size:1px;color:#f8fafc;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeHtml(params.intro)}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
          <tr>
            <td style="padding:24px 28px;border-bottom:1px solid #f1f5f9;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#1e3a8a;">${escapeHtml(params.eyebrow)}</div>
              <h1 style="margin:8px 0 0;font-size:20px;font-weight:600;color:#0f172a;">${escapeHtml(params.heading)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 28px;">
              <div style="display:inline-block;padding:3px 10px;border-radius:4px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;font-size:12px;font-weight:600;margin-bottom:14px;">${escapeHtml(params.badgeText)}</div>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#334155;">${escapeHtml(params.intro)}</p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:12px 16px;margin-bottom:22px;">
                ${rowsHtml}
              </table>
              <table role="presentation" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="border-radius:6px;background:#0f172a;">
                    <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">${escapeHtml(params.ctaLabel)}</a>
                  </td>
                </tr>
              </table>
              <p style="margin:18px 0 0;font-size:12px;color:#64748b;line-height:1.5;">
                ${escapeHtml(params.expiryNote)}<br/>
                If the button does not open, copy this link: <span style="color:#1e3a8a;word-break:break-all;">${escapeHtml(params.ctaUrl)}</span>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
              CampusSphere &bull; Powered by Majin Studios
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const detailsText = params.details.map((d) => `${d.label}: ${d.value}`).join("\n");
  const text = `${params.eyebrow}\n${params.heading} [${params.badgeText}]\n\n${params.intro}\n\n${detailsText}\n\n${params.ctaLabel}: ${params.ctaUrl}\n\n${params.expiryNote}\n\n--\nCampusSphere - Powered by Majin Studios`;
  return { html, text };
}

export function buildPrimaryTpoAcceptedEmail(input: {
  collegeName: string;
  aisheCode: string;
  tpoName: string;
  activationUrl: string;
}) {
  const subject = `Institution Approved: Activate your Primary TPO account for ${input.collegeName}`;
  const content = renderInvitationShell({
    eyebrow: "Majin Studios • Institution Onboarding",
    heading: "Your college has been approved on CampusSphere",
    badgeText: "Primary TPO (Organization Owner)",
    intro: `Hello ${input.tpoName}, Majin Studios has verified and provisioned ${input.collegeName}. Use the link below to create your Primary TPO password and begin setting up your placement cell.`,
    details: [
      { label: "Institution", value: input.collegeName },
      { label: "AISHE Code", value: input.aisheCode },
      { label: "Assigned Role", value: "Primary TPO (Full Access)" },
    ],
    ctaLabel: "Create Account & Set Password",
    ctaUrl: input.activationUrl,
    expiryNote: "This single-use activation link expires in 72 hours.",
  });
  return { subject, ...content };
}

export function buildStaffInviteEmail(input: {
  collegeName: string;
  inviteeName: string;
  inviterName: string;
  role: "tpo" | "coordinator";
  scopeSummary?: string;
  activationUrl: string;
}) {
  const roleLabel = input.role === "tpo" ? "Additional TPO" : "Placement Coordinator";
  const subject = `You're invited to join ${input.collegeName} on CampusSphere (${roleLabel})`;
  const details = [
    { label: "Institution", value: input.collegeName },
    { label: "Invited By", value: input.inviterName },
    { label: "Assigned Role", value: roleLabel },
  ];
  if (input.scopeSummary) {
    details.push({ label: "Assigned Scope", value: input.scopeSummary });
  }
  const content = renderInvitationShell({
    eyebrow: `${input.collegeName} • Placement Cell`,
    heading: `Join ${input.collegeName} on CampusSphere`,
    badgeText: roleLabel,
    intro: `Hello ${input.inviteeName}, you have been invited as ${roleLabel}. Accept your invitation below to choose a password and access your placement workspace.`,
    details,
    ctaLabel: "Accept Invitation & Set Password",
    ctaUrl: input.activationUrl,
    expiryNote: "This invitation link expires in 72 hours.",
  });
  return { subject, ...content };
}

export function buildStudentInviteEmail(input: {
  collegeName: string;
  studentName: string;
  rollNumber: string;
  inviterName: string;
  activationUrl: string;
}) {
  const subject = `Activate your CampusSphere Student Placement Account - ${input.collegeName}`;
  const content = renderInvitationShell({
    eyebrow: `${input.collegeName} • Placement Portal`,
    heading: "Activate your student placement account",
    badgeText: "Student",
    intro: `Hello ${input.studentName}, your placement profile has been added for ${input.collegeName}. Set your password below to verify your details, upload your resume, and view eligible placement drives.`,
    details: [
      { label: "Institution", value: input.collegeName },
      { label: "Roll Number", value: input.rollNumber },
      { label: "Added By", value: input.inviterName },
    ],
    ctaLabel: "Set Password & Activate Account",
    ctaUrl: input.activationUrl,
    expiryNote: "This activation link expires in 7 days.",
  });
  return { subject, ...content };
}

export function buildCollegeRejectedEmail(input: {
  collegeName: string;
  tpoName: string;
  reason: string;
}) {
  const subject = `Update on CampusSphere Onboarding Request for ${input.collegeName}`;
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>CampusSphere Onboarding Update</title>
</head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:24px 28px;">
    <p style="margin:0 0 12px;font-size:14px;color:#334155;">Hello ${escapeHtml(input.tpoName)},</p>
    <p style="margin:0 0 12px;font-size:14px;color:#334155;">Your institutional onboarding request for <strong>${escapeHtml(input.collegeName)}</strong> was not approved at this time.</p>
    <p style="margin:0 0 12px;font-size:14px;color:#334155;"><strong>Reason:</strong> ${escapeHtml(input.reason)}</p>
    <p style="margin:0 0 16px;font-size:13px;color:#475569;">Please reply to this email if you would like to submit updated verification documents.</p>
    <p style="margin:0;font-size:12px;color:#64748b;">CampusSphere &bull; Powered by Majin Studios</p>
  </div>
</body>
</html>`;
  const text = `Hello ${input.tpoName},\n\nYour institutional onboarding request for ${input.collegeName} was not approved.\nReason: ${input.reason}\n\nPlease reply to this email if you would like to submit updated verification documents.\n\n--\nCampusSphere - Powered by Majin Studios`;
  return { subject, html, text };
}

export function buildRecruiterInviteEmail(input: {
  collegeName: string;
  companyName: string;
  recruiterName: string;
  inviterName: string;
  activationUrl: string;
}) {
  const subject = `Recruiter Invitation: ${input.collegeName} Placement Cell (${input.companyName})`;
  const content = renderInvitationShell({
    eyebrow: `${input.collegeName} • Placement Cell`,
    heading: `Partner Recruiter access for ${input.companyName}`,
    badgeText: "Authorized External Recruiter",
    intro: `Hello ${input.recruiterName}, ${input.collegeName} has authorized your recruiter account for ${input.companyName}. Set your password below to view drives assigned to you by the Placement Cell.`,
    details: [
      { label: "Institution", value: input.collegeName },
      { label: "Company", value: input.companyName },
      { label: "Authorized By", value: input.inviterName },
    ],
    ctaLabel: "Set Password & Access Portal",
    ctaUrl: input.activationUrl,
    expiryNote: "This invitation expires in 7 days. Access is limited strictly to TPO-assigned drives.",
  });
  return { subject, ...content };
}

export function buildDrivePublishedEmail(input: {
  collegeName: string;
  studentName: string;
  companyName: string;
  driveTitle: string;
  deadlineText: string;
  portalUrl: string;
}) {
  const subject = `Eligible Drive: ${input.companyName} - ${input.driveTitle}`;
  const content = renderInvitationShell({
    eyebrow: `${input.collegeName} • Placement Opportunity Radar`,
    heading: `${input.companyName} is hiring: ${input.driveTitle}`,
    badgeText: "You Are Eligible",
    intro: `Hello ${input.studentName}, your academic profile matches the eligibility criteria for ${input.companyName}. Review the job details and submit your registration before the deadline.`,
    details: [
      { label: "Company", value: input.companyName },
      { label: "Role", value: input.driveTitle },
      { label: "Registration Cutoff", value: input.deadlineText },
    ],
    ctaLabel: "Review & Apply on CampusSphere",
    ctaUrl: input.portalUrl,
    expiryNote: "Please verify your primary PDF resume before submitting your application.",
  });
  return { subject, ...content };
}

export function buildOfferReleasedEmail(input: {
  collegeName: string;
  studentName: string;
  companyName: string;
  driveTitle: string;
  offerType: string;
  portalUrl: string;
}) {
  const subject = `Official Placement Offer: ${input.companyName} (${input.driveTitle})`;
  const content = renderInvitationShell({
    eyebrow: `${input.collegeName} • Official Placement Outcome`,
    heading: `Congratulations! Official offer released from ${input.companyName}`,
    badgeText: "TPO Confirmed Offer",
    intro: `Hello ${input.studentName}, the Placement Cell has confirmed and released your official offer from ${input.companyName}. Sign in to accept or decline the offer.`,
    details: [
      { label: "Company", value: input.companyName },
      { label: "Role", value: input.driveTitle },
      { label: "Offer Type", value: input.offerType.toUpperCase() },
    ],
    ctaLabel: "Respond to Offer",
    ctaUrl: input.portalUrl,
    expiryNote: "Your response updates your official institutional placement record.",
  });
  return { subject, ...content };
}

export function buildScheduleAssignedEmail(input: {
  collegeName: string;
  studentName: string;
  companyName: string;
  driveTitle: string;
  slotType: string;
  title: string;
  whenText: string;
  modeText: string;
  portalUrl: string;
}) {
  const subject = `${input.slotType === "assessment" ? "Assessment" : "Interview"} Scheduled: ${input.companyName} (${input.title})`;
  const content = renderInvitationShell({
    eyebrow: `${input.collegeName} • Campus Recruitment Schedule`,
    heading: `${input.slotType === "assessment" ? "Assessment" : "Interview"} scheduled with ${input.companyName}`,
    badgeText: input.slotType.toUpperCase(),
    intro: `Hello ${input.studentName}, an interview/assessment slot has been scheduled for your application to ${input.companyName} (${input.driveTitle}).`,
    details: [
      { label: "Session", value: input.title },
      { label: "Schedule", value: input.whenText },
      { label: "Mode / Venue", value: input.modeText },
    ],
    ctaLabel: "View Schedule on CampusSphere",
    ctaUrl: input.portalUrl,
    expiryNote: "Please arrive or join 10 minutes before the scheduled start time.",
  });
  return { subject, ...content };
}

export function buildOwnershipTransferEmail(input: {
  collegeName: string;
  fromTpoName: string;
  targetTpoName: string;
  staffUrl: string;
}) {
  const subject = `Action Required: Primary TPO Ownership Transfer - ${input.collegeName}`;
  const content = renderInvitationShell({
    eyebrow: `${input.collegeName} • Institutional Governance`,
    heading: "Confirm Primary TPO Ownership Transfer",
    badgeText: "Requires Password Confirmation",
    intro: `Hello ${input.targetTpoName}, ${input.fromTpoName} has initiated a transfer of Primary TPO ownership for ${input.collegeName} to your account. Review and accept using the transfer code on your Staff & Coordinators page.`,
    details: [
      { label: "Institution", value: input.collegeName },
      { label: "Initiated By", value: input.fromTpoName },
      { label: "Recipient", value: input.targetTpoName },
    ],
    ctaLabel: "Review on Staff & Coordinators",
    ctaUrl: input.staffUrl,
    expiryNote: "This ownership transfer request expires in 24 hours.",
  });
  return { subject, ...content };
}

export function buildStudentPasswordOtpEmail(input: {
  collegeName: string;
  studentName: string;
  otp: string;
}) {
  const subject = `${input.otp} is your CampusSphere password change OTP (${input.collegeName})`;
  const safeCollege = escapeHtml(input.collegeName);
  const safeName = escapeHtml(input.studentName);
  const safeOtp = escapeHtml(input.otp);
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <tr>
      <td style="padding:22px 26px;border-bottom:1px solid #f1f5f9;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#1e3a8a;">${safeCollege} &bull; Security Verification</div>
        <h1 style="margin:8px 0 0;font-size:19px;font-weight:600;color:#0f172a;">Password Update Verification Code</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:22px 26px;">
        <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#334155;">Hello ${safeName}, enter the one-time password below to update your CampusSphere student account password:</p>
        <div style="margin:12px 0 18px;padding:14px 18px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:6px;text-align:center;font-family:monospace;font-size:28px;font-weight:700;letter-spacing:0.22em;color:#0f172a;">${safeOtp}</div>
        <p style="margin:0;font-size:12px;color:#64748b;">This OTP expires in 10 minutes and can only be used once. If you did not request a password change, ignore this email.</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
  const text = `${input.collegeName} - CampusSphere Password OTP\n\nHello ${input.studentName},\n\nYour 6-digit OTP to change your password is: ${input.otp}\n\nThis OTP expires in 10 minutes.`;
  return { subject, html, text };
}

export function buildDriveDeadlineReminderEmail(input: {
  collegeName: string;
  studentName: string;
  companyName: string;
  driveTitle: string;
  hoursRemaining: number;
  deadlineText: string;
  portalUrl: string;
}) {
  const subject = `Reminder (${input.hoursRemaining}h left): ${input.companyName} — ${input.driveTitle}`;
  const content = renderInvitationShell({
    eyebrow: `${input.collegeName} • Missed Drive Prevention`,
    heading: `Registration closing soon for ${input.companyName}`,
    badgeText: `T-${input.hoursRemaining}h Reminder`,
    intro: `Hello ${input.studentName}, you are eligible for ${input.companyName} — ${input.driveTitle}, and registration closes in approximately ${input.hoursRemaining} hour(s). You have not submitted an application yet.`,
    details: [
      { label: "Company", value: input.companyName },
      { label: "Role", value: input.driveTitle },
      { label: "Registration Cutoff", value: input.deadlineText },
    ],
    ctaLabel: "Apply Before Deadline",
    ctaUrl: input.portalUrl,
    expiryNote: "Verify your primary PDF resume and submit before registration closes.",
  });
  return { subject, ...content };
}

export function buildDriveTargetedNudgeEmail(input: {
  collegeName: string;
  studentName: string;
  companyName: string;
  driveTitle: string;
  senderName: string;
  deadlineText: string;
  customMessage?: string;
  portalUrl: string;
}) {
  const subject = `Action Needed: Apply for ${input.companyName} — ${input.driveTitle}`;
  const intro = input.customMessage
    ? `Hello ${input.studentName}, ${input.senderName} (${input.collegeName} Placement Cell) sent a targeted reminder regarding ${input.companyName} — ${input.driveTitle}: "${input.customMessage}"`
    : `Hello ${input.studentName}, your profile is eligible for ${input.companyName} — ${input.driveTitle}, and you have not submitted an application yet.`;
  const content = renderInvitationShell({
    eyebrow: `${input.collegeName} • Placement Cell Reminder`,
    heading: `Don't miss ${input.companyName} — ${input.driveTitle}`,
    badgeText: "Eligible • Pending Application",
    intro,
    details: [
      { label: "Company", value: input.companyName },
      { label: "Role", value: input.driveTitle },
      { label: "Registration Cutoff", value: input.deadlineText },
    ],
    ctaLabel: "Apply on CampusSphere",
    ctaUrl: input.portalUrl,
    expiryNote: "You can apply directly using 1-Click Auto-Apply in CampusSphere.",
  });
  return { subject, ...content };
}
