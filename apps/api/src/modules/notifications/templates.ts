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
<html>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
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
              CampusBridge &bull; Powered by Majin Studios
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const detailsText = params.details.map((d) => `${d.label}: ${d.value}`).join("\n");
  const text = `${params.eyebrow}\n${params.heading} [${params.badgeText}]\n\n${params.intro}\n\n${detailsText}\n\n${params.ctaLabel}: ${params.ctaUrl}\n\n${params.expiryNote}`;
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
    heading: "Your college has been approved on CampusBridge",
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
  const subject = `You're invited to join ${input.collegeName} on CampusBridge (${roleLabel})`;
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
    heading: `Join ${input.collegeName} on CampusBridge`,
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
  const subject = `Activate your CampusBridge Student Placement Account — ${input.collegeName}`;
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
  const subject = `Update on CampusBridge Onboarding Request for ${input.collegeName}`;
  const html = `<p>Hello ${escapeHtml(input.tpoName)},</p><p>Your institutional onboarding request for <strong>${escapeHtml(input.collegeName)}</strong> was not approved at this time.</p><p><strong>Reason:</strong> ${escapeHtml(input.reason)}</p><p>Please reply to this email if you would like to submit updated verification documents.</p><p>&mdash; Majin Studios</p>`;
  const text = `Hello ${input.tpoName},\n\nYour institutional onboarding request for ${input.collegeName} was not approved.\nReason: ${input.reason}\n\n- Majin Studios`;
  return { subject, html, text };
}
