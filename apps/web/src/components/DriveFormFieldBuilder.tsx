import { Button, FieldLabel, Input } from "./ui/primitives.js";

export type DriveFormFieldType =
  | "text"
  | "textarea"
  | "number"
  | "url"
  | "date"
  | "radio"
  | "select"
  | "checkbox"
  | "file";

export interface DriveFormField {
  id: string;
  key: string;
  label: string;
  type: DriveFormFieldType;
  required: boolean;
  options?: string[];
  placeholder?: string;
}

export interface DriveFormFieldDraft {
  id: string;
  key: string;
  label: string;
  type: DriveFormFieldType;
  required: boolean;
  options: string[];
}

export function fieldTypeHasChoices(type: DriveFormFieldType): boolean {
  return type === "radio" || type === "select" || type === "checkbox";
}

export function createEmptyFormFieldDraft(indexOffset = 0): DriveFormFieldDraft {
  return {
    id: `q_${Date.now()}_${indexOffset}`,
    key: "",
    label: "",
    type: "text",
    required: false,
    options: [],
  };
}

export function toFormFieldDrafts(fields?: DriveFormField[] | null): DriveFormFieldDraft[] {
  return (fields ?? []).map((f) => ({
    id: f.id,
    key: f.key,
    label: f.label,
    type: f.type,
    required: f.required,
    options: [...(f.options ?? [])],
  }));
}

export function serializeFormFieldDrafts(drafts: DriveFormFieldDraft[]): DriveFormField[] {
  return drafts
    .filter((f) => f.label.trim().length > 0)
    .map((f, idx) => {
      const cleanedOptions = f.options.map((o) => o.trim()).filter(Boolean);
      return {
        id: f.id || `q_${idx + 1}`,
        key:
          f.key ||
          f.label
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .slice(0, 48) ||
          `q_${idx + 1}`,
        label: f.label.trim(),
        type: f.type,
        required: f.required,
        options: fieldTypeHasChoices(f.type) && cleanedOptions.length > 0 ? cleanedOptions : undefined,
      };
    });
}

export function DriveFormFieldBuilder({
  fields,
  onChange,
  variant = "white",
}: {
  fields: DriveFormFieldDraft[];
  onChange: (updater: (prev: DriveFormFieldDraft[]) => DriveFormFieldDraft[]) => void;
  variant?: "white" | "muted";
}) {
  const cardBg = variant === "muted" ? "bg-slate-50" : "bg-white";

  return (
    <div className="space-y-2.5">
      {fields.map((f, idx) => {
        const showChoices = fieldTypeHasChoices(f.type);
        const choiceItems = showChoices && f.options.length === 0 ? ["", ""] : f.options;

        return (
          <div
            key={f.id}
            className={`p-3 ${cardBg} border border-slate-200 rounded-md space-y-3`}
          >
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
              <div className="sm:col-span-2">
                <FieldLabel>Custom Question Label</FieldLabel>
                <Input
                  required
                  value={f.label}
                  onChange={(e) => {
                    const v = e.target.value;
                    onChange((prev) => prev.map((x, i) => (i === idx ? { ...x, label: v } : x)));
                  }}
                  placeholder="e.g. Are you willing to relocate? or Preferred Location"
                />
              </div>
              <div>
                <FieldLabel>Field Type</FieldLabel>
                <select
                  value={f.type}
                  aria-label="Custom question field type"
                  onChange={(e) => {
                    const nextType = e.target.value as DriveFormFieldType;
                    onChange((prev) =>
                      prev.map((x, i) => {
                        if (i !== idx) return x;
                        const nextOptions =
                          fieldTypeHasChoices(nextType) && x.options.length === 0 ? ["", ""] : x.options;
                        return { ...x, type: nextType, options: nextOptions };
                      })
                    );
                  }}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
                >
                  <option value="text">Short Text</option>
                  <option value="textarea">Long Text</option>
                  <option value="radio">Multiple Choice (Radio)</option>
                  <option value="checkbox">Checkboxes (Multi-Select)</option>
                  <option value="select">Dropdown</option>
                  <option value="number">Number</option>
                  <option value="url">URL</option>
                  <option value="date">Date</option>
                  <option value="file">File Upload (PDF / Image)</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-2 pb-1.5">
                <label className="flex items-center gap-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={f.required}
                    onChange={(e) => {
                      const c = e.target.checked;
                      onChange((prev) => prev.map((x, i) => (i === idx ? { ...x, required: c } : x)));
                    }}
                  />
                  Required
                </label>
                <button
                  type="button"
                  onClick={() => onChange((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-xs text-rose-700 hover:underline cursor-pointer"
                >
                  Remove
                </button>
              </div>
            </div>

            {showChoices && (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    {f.type === "checkbox"
                      ? "Checkbox Choices (Multi-Select)"
                      : f.type === "radio"
                        ? "Multiple Choice Options (Pick One)"
                        : "Dropdown Choices (Pick One)"}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onChange((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, options: ["Yes", "No"] } : x))
                        )
                      }
                      className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Yes / No
                    </button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() =>
                        onChange((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, options: [...(x.options.length > 0 ? x.options : choiceItems), ""] } : x
                          )
                        )
                      }
                    >
                      + Add Choice
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {choiceItems.map((choiceValue, choiceIdx) => (
                    <div key={`${f.id}_choice_${choiceIdx}`} className="flex items-center gap-1.5">
                      <span className="text-[11px] text-slate-400 w-4 text-right shrink-0">
                        {f.type === "radio" ? "○" : f.type === "checkbox" ? "☐" : `${choiceIdx + 1}.`}
                      </span>
                      <Input
                        value={choiceValue}
                        aria-label={`Choice ${choiceIdx + 1}`}
                        onChange={(e) => {
                          const v = e.target.value;
                          onChange((prev) =>
                            prev.map((x, i) => {
                              if (i !== idx) return x;
                              const base = x.options.length > 0 ? [...x.options] : [...choiceItems];
                              base[choiceIdx] = v;
                              return { ...x, options: base };
                            })
                          );
                        }}
                        placeholder={`Option ${choiceIdx + 1}`}
                      />
                      {choiceItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            onChange((prev) =>
                              prev.map((x, i) => {
                                if (i !== idx) return x;
                                const base = x.options.length > 0 ? [...x.options] : [...choiceItems];
                                return { ...x, options: base.filter((_, cIdx) => cIdx !== choiceIdx) };
                              })
                            )
                          }
                          aria-label={`Remove choice ${choiceIdx + 1}`}
                          className="px-1.5 text-xs text-slate-400 hover:text-rose-700 cursor-pointer"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <p className="text-[11px] text-slate-500">
                  {f.type === "checkbox"
                    ? "Students can tick multiple choices (synced to both CampusSphere and Google Forms as Checkboxes)."
                    : "Synced to both CampusSphere and the generated Google Form."}
                </p>
              </div>
            )}

            {f.type === "file" && (
              <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 bg-slate-50 rounded px-2.5 py-2">
                Students get an <span className="font-medium text-slate-800">Upload PDF / PNG / JPG</span> button directly in CampusSphere. Note: Google&apos;s Forms API blocks auto-creating native File Upload widgets via API—click <span className="font-medium text-slate-800">Edit in Google Forms</span> on the drive&apos;s Google Form card if you want to toggle this field to Google Drive File Upload too.
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
