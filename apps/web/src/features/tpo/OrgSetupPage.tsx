import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Card, FieldLabel, Input } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface AcademicYear {
  id: string;
  label: string;
}
interface Department {
  id: string;
  code: string;
  name: string;
}
interface Branch {
  id: string;
  departmentId: string;
  code: string;
  name: string;
  degreeType: string;
}
interface Batch {
  id: string;
  graduationYear: number;
  label: string;
}

export function OrgSetupPage() {
  const [acadYears, setAcadYears] = useState<AcademicYear[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadAll = useCallback(() => {
    Promise.all([
      apiRequest<{ data: AcademicYear[] }>("/api/v1/org/academic-years"),
      apiRequest<{ data: Department[] }>("/api/v1/org/departments"),
      apiRequest<{ data: Branch[] }>("/api/v1/org/branches"),
      apiRequest<{ data: Batch[] }>("/api/v1/org/batches"),
    ])
      .then(([y, d, br, ba]) => {
        setAcadYears(y.data);
        setDepartments(d.data);
        setBranches(br.data);
        setBatches(ba.data);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load org structure."));
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function createAcademicYear(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setError(null);
    setSuccess(null);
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
      setSuccess("Academic year added.");
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create academic year.");
    }
  }

  async function createDepartment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setError(null);
    setSuccess(null);
    const fd = new FormData(form);
    try {
      await apiRequest("/api/v1/org/departments", {
        method: "POST",
        body: JSON.stringify({ code: String(fd.get("code")), name: String(fd.get("name")) }),
      });
      form.reset();
      setSuccess("Department added.");
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create department.");
    }
  }

  async function createBranch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setError(null);
    setSuccess(null);
    const fd = new FormData(form);
    try {
      await apiRequest("/api/v1/org/branches", {
        method: "POST",
        body: JSON.stringify({
          department_id: String(fd.get("department_id")),
          code: String(fd.get("code")),
          name: String(fd.get("name")),
          degree_type: String(fd.get("degree_type")),
        }),
      });
      form.reset();
      setSuccess("Branch added.");
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create branch.");
    }
  }

  async function createBatch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setError(null);
    setSuccess(null);
    const fd = new FormData(form);
    try {
      await apiRequest("/api/v1/org/batches", {
        method: "POST",
        body: JSON.stringify({
          academic_year_id: String(fd.get("academic_year_id")),
          graduation_year: Number(fd.get("graduation_year")),
          label: String(fd.get("label")),
        }),
      });
      form.reset();
      setSuccess("Batch added.");
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create batch.");
    }
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-slate-900">Organization Setup</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Define Academic Years, Departments, Branches, and Graduation Batches.
        </p>
      </div>

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {success && (
        <div className="mb-4">
          <Alert tone="success">{success}</Alert>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Academic Years ({acadYears.length})</h2>
          <form onSubmit={createAcademicYear} className="grid grid-cols-3 gap-2 mb-4">
            <Input name="label" required placeholder="2026-27" />
            <Input name="starts_on" type="date" required />
            <Input name="ends_on" type="date" required />
            <Button type="submit" className="col-span-3">
              Add Academic Year
            </Button>
          </form>
          <ul className="text-xs text-slate-600 space-y-1">
            {acadYears.map((y) => (
              <li key={y.id} className="py-1 border-t border-slate-100">
                {y.label}
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Departments ({departments.length})</h2>
          <form onSubmit={createDepartment} className="grid grid-cols-3 gap-2 mb-4">
            <Input name="code" required placeholder="CSE" />
            <Input name="name" required placeholder="Computer Science & Engineering" className="col-span-2" />
            <Button type="submit" className="col-span-3">
              Add Department
            </Button>
          </form>
          <ul className="text-xs text-slate-600 space-y-1">
            {departments.map((d) => (
              <li key={d.id} className="py-1 border-t border-slate-100">
                <span className="font-mono font-medium text-slate-900">{d.code}</span> &mdash; {d.name}
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Branches ({branches.length})</h2>
          <form onSubmit={createBranch} className="space-y-2.5 mb-4">
            <div>
              <FieldLabel>Department</FieldLabel>
              <select
                name="department_id"
                required
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="">Select department...</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Input name="code" required placeholder="CS" />
              <Input name="name" required placeholder="B.Tech CSE" className="col-span-2" />
            </div>
            <select
              name="degree_type"
              defaultValue="BTech"
              className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
            >
              <option value="BTech">BTech</option>
              <option value="BE">BE</option>
              <option value="MTech">MTech</option>
              <option value="MCA">MCA</option>
            </select>
            <Button type="submit" className="w-full">
              Add Branch
            </Button>
          </form>
          <ul className="text-xs text-slate-600 space-y-1">
            {branches.map((b) => (
              <li key={b.id} className="py-1 border-t border-slate-100">
                <span className="font-mono font-medium text-slate-900">{b.code}</span> &mdash; {b.name} ({b.degreeType})
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Graduation Batches ({batches.length})</h2>
          <form onSubmit={createBatch} className="space-y-2.5 mb-4">
            <div>
              <FieldLabel>Academic Year</FieldLabel>
              <select
                name="academic_year_id"
                required
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="">Select academic year...</option>
                {acadYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input name="graduation_year" type="number" required defaultValue={2027} />
              <Input name="label" required placeholder="Batch of 2027" />
            </div>
            <Button type="submit" className="w-full">
              Add Batch
            </Button>
          </form>
          <ul className="text-xs text-slate-600 space-y-1">
            {batches.map((b) => (
              <li key={b.id} className="py-1 border-t border-slate-100">
                {b.label} ({b.graduationYear})
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </WorkspaceLayout>
  );
}
