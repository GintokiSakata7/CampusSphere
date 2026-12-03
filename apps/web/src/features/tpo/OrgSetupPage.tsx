import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Card, FieldLabel, Input } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface AcademicYear {
  id: string;
  label: string;
  startsOn?: string;
  endsOn?: string;
}

interface Department {
  id: string;
  code: string;
  name: string;
}

interface Batch {
  id: string;
  graduationYear: number;
  label: string;
}

export function OrgSetupPage() {
  const [acadYears, setAcadYears] = useState<AcademicYear[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [selectedYearId, setSelectedYearId] = useState("");
  const [gradYear, setGradYear] = useState("2027");
  const [batchLabel, setBatchLabel] = useState("Batch of 2027");
  const [customBatchLabel, setCustomBatchLabel] = useState(false);

  const [busy, setBusy] = useState<"year" | "dept" | "batch" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const showError = (msg: string) => {
    setSuccess(null);
    setError(msg);
  };
  const showSuccess = (msg: string) => {
    setError(null);
    setSuccess(msg);
  };

  const loadAll = useCallback(() => {
    Promise.all([
      apiRequest<{ data: AcademicYear[] }>("/api/v1/org/academic-years"),
      apiRequest<{ data: Department[] }>("/api/v1/org/departments"),
      apiRequest<{ data: Batch[] }>("/api/v1/org/batches"),
    ])
      .then(([y, d, ba]) => {
        setAcadYears(y.data);
        setDepartments(d.data);
        setBatches(ba.data);
        setSelectedYearId((prev) => prev || y.data[0]?.id || "");
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load organization setup."));
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function createAcademicYear(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setError(null);
    setSuccess(null);
    setBusy("year");
    const fd = new FormData(form);
    try {
      await apiRequest("/api/v1/org/academic-years", {
        method: "POST",
        body: JSON.stringify({
          label: String(fd.get("label")),
          starts_on: String(fd.get("starts_on")),
          ends_on: String(fd.get("ends_on")),
          is_current: true,
        }),
      });
      form.reset();
      showSuccess("Academic year added.");
      loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to create academic year.");
    } finally {
      setBusy(null);
    }
  }

  async function createDepartment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setError(null);
    setSuccess(null);
    setBusy("dept");
    const fd = new FormData(form);
    try {
      await apiRequest("/api/v1/org/departments", {
        method: "POST",
        body: JSON.stringify({
          code: String(fd.get("code")),
          name: String(fd.get("name")),
        }),
      });
      form.reset();
      showSuccess("Department added.");
      loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to create department.");
    } finally {
      setBusy(null);
    }
  }

  async function createBatch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !selectedYearId) return;
    setError(null);
    setSuccess(null);
    setBusy("batch");
    try {
      await apiRequest("/api/v1/org/batches", {
        method: "POST",
        body: JSON.stringify({
          academic_year_id: selectedYearId,
          graduation_year: Number(gradYear),
          label: batchLabel.trim() || `Batch of ${gradYear}`,
        }),
      });
      setCustomBatchLabel(false);
      showSuccess("Graduation batch added.");
      loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to create batch.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <div className="mb-6 max-w-4xl">
        <h1 className="text-2xl font-semibold text-slate-900">Organization Setup</h1>
        <p className="text-sm text-slate-600 mt-1">
          Set up your placement cycle, engineering departments, and graduating batches in three quick steps.
        </p>
      </div>

      {error && (
        <div className="mb-4 max-w-4xl">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {success && (
        <div className="mb-4 max-w-4xl">
          <Alert tone="success">{success}</Alert>
        </div>
      )}

      <div className="space-y-6 max-w-4xl">
        <Card className="p-6">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">1. Academic Year</h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Define the placement season dates (for example, 2026-27).
              </p>
            </div>
            <Badge tone={acadYears.length > 0 ? "success" : "neutral"}>{acadYears.length} added</Badge>
          </div>

          <form onSubmit={createAcademicYear} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <FieldLabel>Academic Year Label</FieldLabel>
              <Input name="label" required placeholder="e.g. 2026-27" />
            </div>
            <div>
              <FieldLabel>Start Date</FieldLabel>
              <Input name="starts_on" type="date" required />
            </div>
            <div>
              <FieldLabel>End Date</FieldLabel>
              <Input name="ends_on" type="date" required />
            </div>
            <div>
              <Button type="submit" disabled={busy !== null} className="w-full">
                {busy === "year" ? "Saving..." : "Add Year"}
              </Button>
            </div>
          </form>

          {acadYears.length > 0 && (
            <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap gap-2">
              {acadYears.map((y) => (
                <div
                  key={y.id}
                  className="px-3 py-1.5 rounded-md bg-slate-50 border border-slate-200 text-sm text-slate-800"
                >
                  <span className="font-medium">{y.label}</span>
                  {y.startsOn && y.endsOn ? (
                    <span className="text-slate-500 ml-2">
                      ({y.startsOn} to {y.endsOn})
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-6">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">2. Departments</h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Add each engineering department (for example: CSE, ECE, IT, MECH).
              </p>
            </div>
            <Badge tone={departments.length > 0 ? "success" : "neutral"}>{departments.length} added</Badge>
          </div>

          <form onSubmit={createDepartment} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <FieldLabel>Short Code</FieldLabel>
              <Input name="code" required placeholder="e.g. CSE" />
            </div>
            <div className="sm:col-span-2">
              <FieldLabel>Full Department Name</FieldLabel>
              <Input name="name" required placeholder="e.g. Computer Science & Engineering" />
            </div>
            <div>
              <Button type="submit" disabled={busy !== null} className="w-full">
                {busy === "dept" ? "Saving..." : "Add Department"}
              </Button>
            </div>
          </form>

          {departments.length > 0 && (
            <div className="mt-4 pt-4 border-t border-slate-100 divide-y divide-slate-100">
              {departments.map((d) => (
                <div key={d.id} className="py-2 flex items-center gap-3 text-sm">
                  <span className="font-mono font-semibold text-slate-900 min-w-16">{d.code}</span>
                  <span className="text-slate-700">{d.name}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-6">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">3. Graduation Batches</h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Add passing-out batches (for example, Batch of 2027) linked to an academic year.
              </p>
            </div>
            <Badge tone={batches.length > 0 ? "success" : "neutral"}>{batches.length} added</Badge>
          </div>

          {acadYears.length === 0 ? (
            <p className="text-sm text-slate-500">Add an Academic Year in Step 1 first before creating batches.</p>
          ) : (
            <form onSubmit={createBatch} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <FieldLabel>Academic Year</FieldLabel>
                <select
                  required
                  value={selectedYearId}
                  onChange={(e) => setSelectedYearId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                >
                  {acadYears.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <FieldLabel>Passing Year</FieldLabel>
                <Input
                  type="number"
                  min="2020"
                  max="2040"
                  required
                  value={gradYear}
                  onChange={(e) => {
                    const v = e.target.value;
                    setGradYear(v);
                    if (!customBatchLabel && v.length === 4) {
                      setBatchLabel(`Batch of ${v}`);
                    }
                  }}
                />
              </div>
              <div>
                <FieldLabel>Batch Name</FieldLabel>
                <Input
                  required
                  value={batchLabel}
                  onChange={(e) => {
                    setBatchLabel(e.target.value);
                    setCustomBatchLabel(true);
                  }}
                  placeholder="Batch of 2027"
                />
              </div>
              <div>
                <Button type="submit" disabled={busy !== null} className="w-full">
                  {busy === "batch" ? "Saving..." : "Add Batch"}
                </Button>
              </div>
            </form>
          )}

          {batches.length > 0 && (
            <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap gap-2">
              {batches.map((b) => (
                <div
                  key={b.id}
                  className="px-3 py-1.5 rounded-md bg-slate-50 border border-slate-200 text-sm text-slate-800"
                >
                  <span className="font-medium">{b.label}</span>
                  <span className="text-slate-500 ml-1.5">({b.graduationYear})</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </WorkspaceLayout>
  );
}
