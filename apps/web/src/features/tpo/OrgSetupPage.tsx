import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Card,
  FeedbackBanners,
  FieldLabel,
  Input,
  PageHeader,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { formatBatchStanding } from "../../lib/format.js";
import { TPO_NAV } from "./TpoDashboard.js";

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

function defaultGradYearRange() {
  const now = new Date();
  const baseGrad = now.getMonth() + 1 >= 6 ? now.getFullYear() + 1 : now.getFullYear();
  return [
    { startYear: baseGrad - 4, gradYear: baseGrad, label: `${String(baseGrad - 4).slice(-2)}-${baseGrad}` },
    { startYear: baseGrad - 3, gradYear: baseGrad + 1, label: `${String(baseGrad - 3).slice(-2)}-${baseGrad + 1}` },
    { startYear: baseGrad - 2, gradYear: baseGrad + 2, label: `${String(baseGrad - 2).slice(-2)}-${baseGrad + 2}` },
    { startYear: baseGrad - 1, gradYear: baseGrad + 3, label: `${String(baseGrad - 1).slice(-2)}-${baseGrad + 3}` },
  ];
}

function makeBatchSpanLabel(startStr: string, gradStr: string): string {
  const s = startStr.trim();
  const g = gradStr.trim();
  if (s.length >= 2 && g.length === 4) {
    return `${s.slice(-2)}-${g}`;
  }
  return g ? `Batch of ${g}` : "";
}

export function OrgSetupPage() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);

  const presets = defaultGradYearRange();
  const [startYear, setStartYear] = useState(String(presets[0]!.startYear));
  const [gradYear, setGradYear] = useState(String(presets[0]!.gradYear));
  const [batchLabel, setBatchLabel] = useState(presets[0]!.label);
  const [customBatchLabel, setCustomBatchLabel] = useState(false);

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const loadAll = useCallback(() => {
    Promise.all([
      apiRequest<{ data: Department[] }>("/api/v1/org/departments"),
      apiRequest<{ data: Batch[] }>("/api/v1/org/batches"),
    ])
      .then(([d, ba]) => {
        setDepartments(d.data);
        setBatches(ba.data);
      })
      .catch((err) => showError(err, "Failed to load organization setup."));
  }, [showError]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function createBatch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const numericGrad = Number(gradYear);
    if (!Number.isInteger(numericGrad) || numericGrad < 2020 || numericGrad > 2040) {
      showError(new Error("Invalid graduation year"), "Graduation year must be between 2020 and 2040.");
      return;
    }
    setBusy("batch");
    try {
      await apiRequest("/api/v1/org/batches", {
        method: "POST",
        body: JSON.stringify({
          graduation_year: numericGrad,
          label: batchLabel.trim() || makeBatchSpanLabel(startYear, gradYear),
        }),
      });
      setCustomBatchLabel(false);
      showNotice(`Batch "${batchLabel.trim() || makeBatchSpanLabel(startYear, gradYear)}" added.`);
      loadAll();
    } catch (err) {
      showError(err, "Failed to create graduation batch.");
    } finally {
      setBusy(null);
    }
  }

  async function createDepartment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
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
      showNotice("Department added.");
      loadAll();
    } catch (err) {
      showError(err, "Failed to create department.");
    } finally {
      setBusy(null);
    }
  }

  const previewStanding = formatBatchStanding(Number(gradYear));

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Organization Setup"
        description="Set up your graduating batch cohorts (e.g. 23-2027 to distinguish 1st, 2nd, 3rd, and final-year students) and departments."
      />

      <FeedbackBanners error={error} notice={notice} />

      <div className="space-y-6 max-w-4xl">
        <Card className="p-6">
          <div className="flex items-start justify-between gap-4 mb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">1. Grad Year / Batch Cohorts</h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Add student batch cohorts (like <span className="font-mono text-slate-700">23-2027</span>,{" "}
                <span className="font-mono text-slate-700">24-2028</span>,{" "}
                <span className="font-mono text-slate-700">25-2029</span>) to separate 1st, 2nd, 3rd, and final-year students.
              </p>
            </div>
            <Badge tone={batches.length > 0 ? "success" : "neutral"}>{batches.length} added</Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2 mb-4">
            <span className="text-xs font-medium text-slate-500">Quick fill:</span>
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setStartYear(String(p.startYear));
                  setGradYear(String(p.gradYear));
                  setBatchLabel(p.label);
                  setCustomBatchLabel(false);
                }}
                className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
              >
                {p.label} ({formatBatchStanding(p.gradYear)})
              </button>
            ))}
          </div>

          <form onSubmit={createBatch} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <FieldLabel>Intake / Start Year</FieldLabel>
              <Input
                type="number"
                min="2015"
                max="2040"
                required
                value={startYear}
                onChange={(e) => {
                  const v = e.target.value;
                  setStartYear(v);
                  if (!customBatchLabel && v.length === 4 && gradYear.length === 4) {
                    setBatchLabel(makeBatchSpanLabel(v, gradYear));
                  }
                }}
              />
            </div>
            <div>
              <FieldLabel>Grad / Passing Year</FieldLabel>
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
                    const computedStart = String(Number(v) - 4);
                    setStartYear(computedStart);
                    setBatchLabel(makeBatchSpanLabel(computedStart, v));
                  }
                }}
              />
            </div>
            <div>
              <FieldLabel>Batch Label</FieldLabel>
              <Input
                required
                value={batchLabel}
                onChange={(e) => {
                  setBatchLabel(e.target.value);
                  setCustomBatchLabel(true);
                }}
                placeholder="e.g. 23-2027"
              />
            </div>
            <div>
              <Button type="submit" disabled={busy !== null} className="w-full">
                {busy === "batch" ? "Saving..." : "Add Batch"}
              </Button>
            </div>
          </form>

          {previewStanding && (
            <p className="text-xs text-slate-500 mt-2">
              Current year standing for <span className="font-mono font-medium text-slate-700">{batchLabel || gradYear}</span>:{" "}
              <span className="font-medium text-slate-800">{previewStanding}</span>
            </p>
          )}

          {batches.length > 0 && (
            <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap gap-2">
              {batches.map((b) => (
                <div
                  key={b.id}
                  className="px-3 py-1.5 rounded-md bg-slate-50 border border-slate-200 text-sm text-slate-800 flex items-center gap-2"
                >
                  <span className="font-mono font-semibold text-slate-900">{b.label}</span>
                  <Badge tone="info">{formatBatchStanding(b.graduationYear)}</Badge>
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
      </div>
    </WorkspaceLayout>
  );
}
