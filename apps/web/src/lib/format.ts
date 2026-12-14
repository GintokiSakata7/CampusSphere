export function formatLabel(raw: string | null | undefined): string {
  if (!raw) return "—";
  return raw
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Computes a student's academic standing (e.g. 1st Year .. 4th / Final Year)
 * from a batch graduation year using the June/July academic rollover.
 */
export function formatBatchStanding(graduationYear: number | null | undefined, now = new Date()): string {
  if (!graduationYear) return "";
  const activeFinalGradYear = now.getMonth() + 1 >= 6 ? now.getFullYear() + 1 : now.getFullYear();
  const yearOfStudy = 4 - (graduationYear - activeFinalGradYear);
  if (yearOfStudy === 4) return "4th / Final Year";
  if (yearOfStudy === 3) return "3rd Year";
  if (yearOfStudy === 2) return "2nd Year";
  if (yearOfStudy === 1) return "1st Year";
  if (yearOfStudy > 4) return "Alumni";
  return "Incoming";
}

export function formatInr(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return "—";
  if (num >= 100000) {
    return `${(num / 100000).toFixed(2).replace(/\.00$/, "")} LPA`;
  }
  return `₹${num.toLocaleString("en-IN")}`;
}

export function formatCtcRange(
  ctcMin: string | number | null | undefined,
  ctcMax: string | number | null | undefined
): string | null {
  const minText = formatInr(ctcMin);
  const maxText = formatInr(ctcMax);
  if (minText !== "—" && maxText !== "—" && minText !== maxText) {
    return `${minText} – ${maxText}`;
  }
  if (maxText !== "—") return maxText;
  if (minText !== "—") return minText;
  return null;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const s = String(val ?? "");
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): void {
  const lines = [headers.map(escapeCsvCell).join(","), ...rows.map((r) => r.map(escapeCsvCell).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cols.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cols.push(current.trim());
  return cols;
}

export function parseCsvRecords(raw: string): Array<Record<string, string>> {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]!);
  return lines.slice(1).map((line) => {
    const cols = splitCsvLine(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? "";
    });
    return obj;
  });
}
