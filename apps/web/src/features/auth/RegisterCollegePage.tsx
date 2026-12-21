import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, FieldLabel, Input } from "../../components/ui/primitives.js";
import { AuthLayout } from "../../layouts/AuthLayout.js";
import { submitCollegeRegistration } from "../../lib/api.js";

export function RegisterCollegePage() {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setStatusMsg(null);
    setErrorMsg(null);
    setSubmitting(true);
    const fd = new FormData(form);
    try {
      const res = await submitCollegeRegistration({
        college_name: String(fd.get("college_name") ?? ""),
        aishe_code: String(fd.get("aishe_code") ?? ""),
        official_domain: String(fd.get("official_domain") ?? ""),
        city: String(fd.get("city") ?? ""),
        state: String(fd.get("state") ?? ""),
        tpo_name: String(fd.get("tpo_name") ?? ""),
        tpo_email: String(fd.get("tpo_email") ?? ""),
        tpo_phone: String(fd.get("tpo_phone") ?? ""),
      });
      setStatusMsg(
        `Request submitted (Reference ID: ${res.data.id}). Once verified, your Primary TPO will receive an activation link.`
      );
      form.reset();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Unable to submit request.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Institution Onboarding Request"
      subtitle="Submit your college and Primary TPO details for verification."
      footer={
        <Link to="/login" className="text-slate-700 hover:text-slate-900 underline underline-offset-2">
          &larr; Already onboarded? Sign in
        </Link>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <FieldLabel htmlFor="college_name">Institution Name</FieldLabel>
          <Input id="college_name" name="college_name" required placeholder="ABC Institute of Technology" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <FieldLabel htmlFor="aishe_code">AISHE / AICTE Code</FieldLabel>
            <Input id="aishe_code" name="aishe_code" required placeholder="C-12345" />
          </div>
          <div>
            <FieldLabel htmlFor="official_domain">Official Domain</FieldLabel>
            <Input id="official_domain" name="official_domain" required placeholder="abcit.edu.in" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <FieldLabel htmlFor="city">City</FieldLabel>
            <Input id="city" name="city" required placeholder="Bengaluru" />
          </div>
          <div>
            <FieldLabel htmlFor="state">State</FieldLabel>
            <Input id="state" name="state" required placeholder="Karnataka" />
          </div>
        </div>
        <div>
          <FieldLabel htmlFor="tpo_name">Primary TPO Full Name</FieldLabel>
          <Input id="tpo_name" name="tpo_name" required placeholder="Dr. Ananya Rao" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <FieldLabel htmlFor="tpo_email">Official TPO Email</FieldLabel>
            <Input id="tpo_email" name="tpo_email" type="email" required placeholder="tpo@abcit.edu.in" />
          </div>
          <div>
            <FieldLabel htmlFor="tpo_phone">Contact Phone</FieldLabel>
            <Input id="tpo_phone" name="tpo_phone" required placeholder="+91 9876543210" />
          </div>
        </div>

        {statusMsg && <Alert tone="success">{statusMsg}</Alert>}
        {errorMsg && <Alert tone="danger">{errorMsg}</Alert>}

        <Button type="submit" disabled={submitting} className="w-full">
          {submitting ? "Submitting..." : "Submit Verification Request"}
        </Button>
      </form>
    </AuthLayout>
  );
}
