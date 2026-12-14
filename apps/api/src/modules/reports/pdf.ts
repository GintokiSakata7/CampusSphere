import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

function pdfSafe(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  return raw
    .replace(/₹/g, "Rs. ")
    .replace(/[—–]/g, "-")
    .replace(/[•]/g, "*")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(1, maxLen - 3))}...`;
}

interface PdfColumn {
  label: string;
  x: number;
  maxChars: number;
}

class ReportBuilder {
  private doc!: PDFDocument;
  private font!: PDFFont;
  private bold!: PDFFont;
  private page!: PDFPage;
  private y = 0;
  private readonly pageWidth = 595.28; // A4
  private readonly pageHeight = 841.89;
  private readonly margin = 42;

  async init(title: string, subtitle: string, badge: string): Promise<this> {
    this.doc = await PDFDocument.create();
    this.font = await this.doc.embedFont(StandardFonts.Helvetica);
    this.bold = await this.doc.embedFont(StandardFonts.HelveticaBold);
    this.addPage();
    this.drawHeader(title, subtitle, badge);
    return this;
  }

  private addPage() {
    this.page = this.doc.addPage([this.pageWidth, this.pageHeight]);
    this.y = this.pageHeight - this.margin;
  }

  private ensureSpace(neededHeight: number) {
    if (this.y - neededHeight < 52) {
      this.addPage();
    }
  }

  private drawHeader(title: string, subtitle: string, badge: string) {
    this.page.drawRectangle({
      x: 0,
      y: this.pageHeight - 86,
      width: this.pageWidth,
      height: 86,
      color: rgb(0.06, 0.09, 0.16),
    });

    this.page.drawText("CAMPUSSPHERE PLACEMENT REPORT", {
      x: this.margin,
      y: this.pageHeight - 28,
      size: 8.5,
      font: this.bold,
      color: rgb(0.65, 0.76, 0.94),
    });

    this.page.drawText(truncateText(pdfSafe(title), 68), {
      x: this.margin,
      y: this.pageHeight - 50,
      size: 16,
      font: this.bold,
      color: rgb(1, 1, 1),
    });

    this.page.drawText(truncateText(pdfSafe(subtitle), 88), {
      x: this.margin,
      y: this.pageHeight - 68,
      size: 9,
      font: this.font,
      color: rgb(0.84, 0.88, 0.94),
    });

    const badgeText = truncateText(pdfSafe(badge), 28);
    this.page.drawText(badgeText, {
      x: this.pageWidth - this.margin - this.bold.widthOfTextAtSize(badgeText, 8.5),
      y: this.pageHeight - 28,
      size: 8.5,
      font: this.bold,
      color: rgb(0.95, 0.97, 1),
    });

    this.y = this.pageHeight - 108;
  }

  drawSectionTitle(heading: string) {
    this.ensureSpace(34);
    this.page.drawText(pdfSafe(heading), {
      x: this.margin,
      y: this.y,
      size: 11.5,
      font: this.bold,
      color: rgb(0.08, 0.14, 0.25),
    });
    this.y -= 6;
    this.page.drawLine({
      start: { x: this.margin, y: this.y },
      end: { x: this.pageWidth - this.margin, y: this.y },
      thickness: 0.75,
      color: rgb(0.82, 0.85, 0.9),
    });
    this.y -= 16;
  }

  drawKpiGrid(items: Array<{ label: string; value: string }>) {
    const cols = 3;
    const gap = 10;
    const usable = this.pageWidth - this.margin * 2;
    const boxWidth = (usable - gap * (cols - 1)) / cols;
    const boxHeight = 44;

    for (let i = 0; i < items.length; i += cols) {
      this.ensureSpace(boxHeight + 10);
      const slice = items.slice(i, i + cols);
      slice.forEach((item, colIdx) => {
        const x = this.margin + colIdx * (boxWidth + gap);
        const yBottom = this.y - boxHeight;
        this.page.drawRectangle({
          x,
          y: yBottom,
          width: boxWidth,
          height: boxHeight,
          color: rgb(0.97, 0.98, 0.99),
          borderColor: rgb(0.85, 0.88, 0.92),
          borderWidth: 0.75,
        });
        this.page.drawText(truncateText(pdfSafe(item.label), 28), {
          x: x + 10,
          y: this.y - 15,
          size: 8,
          font: this.font,
          color: rgb(0.39, 0.45, 0.55),
        });
        this.page.drawText(truncateText(pdfSafe(item.value), 22), {
          x: x + 10,
          y: this.y - 34,
          size: 13.5,
          font: this.bold,
          color: rgb(0.06, 0.09, 0.16),
        });
      });
      this.y -= boxHeight + 10;
    }
    this.y -= 4;
  }

  drawKeyValueLines(lines: Array<{ label: string; value: string }>) {
    for (const row of lines) {
      this.ensureSpace(16);
      const label = `${pdfSafe(row.label)}:`;
      this.page.drawText(label, {
        x: this.margin,
        y: this.y,
        size: 9,
        font: this.bold,
        color: rgb(0.24, 0.3, 0.4),
      });
      this.page.drawText(truncateText(pdfSafe(row.value), 78), {
        x: this.margin + 130,
        y: this.y,
        size: 9,
        font: this.font,
        color: rgb(0.12, 0.16, 0.23),
      });
      this.y -= 15;
    }
    this.y -= 6;
  }

  drawTable(columns: PdfColumn[], rows: string[][], emptyMessage: string) {
    if (rows.length === 0) {
      this.ensureSpace(20);
      this.page.drawText(pdfSafe(emptyMessage), {
        x: this.margin,
        y: this.y,
        size: 9,
        font: this.font,
        color: rgb(0.45, 0.51, 0.6),
      });
      this.y -= 18;
      return;
    }

    const drawHeaderRow = () => {
      this.ensureSpace(22);
      this.page.drawRectangle({
        x: this.margin,
        y: this.y - 14,
        width: this.pageWidth - this.margin * 2,
        height: 18,
        color: rgb(0.94, 0.96, 0.98),
      });
      for (const col of columns) {
        this.page.drawText(truncateText(pdfSafe(col.label), col.maxChars), {
          x: col.x,
          y: this.y - 9,
          size: 8.2,
          font: this.bold,
          color: rgb(0.2, 0.25, 0.35),
        });
      }
      this.y -= 20;
    };

    drawHeaderRow();

    for (const row of rows) {
      if (this.y < 60) {
        this.addPage();
        drawHeaderRow();
      }
      columns.forEach((col, idx) => {
        const text = truncateText(pdfSafe(row[idx] ?? ""), col.maxChars);
        this.page.drawText(text, {
          x: col.x,
          y: this.y - 8,
          size: 8.2,
          font: this.font,
          color: rgb(0.12, 0.16, 0.23),
        });
      });
      this.y -= 14;
      this.page.drawLine({
        start: { x: this.margin, y: this.y },
        end: { x: this.pageWidth - this.margin, y: this.y },
        thickness: 0.4,
        color: rgb(0.91, 0.93, 0.96),
      });
      this.y -= 3;
    }
    this.y -= 10;
  }

  async finalizeBytes(footerNote: string): Promise<Uint8Array> {
    const pages = this.doc.getPages();
    const total = pages.length;
    pages.forEach((p, idx) => {
      p.drawText(truncateText(pdfSafe(footerNote), 85), {
        x: this.margin,
        y: 24,
        size: 7.5,
        font: this.font,
        color: rgb(0.5, 0.56, 0.65),
      });
      const pageLabel = `Page ${idx + 1} of ${total}`;
      p.drawText(pageLabel, {
        x: this.pageWidth - this.margin - this.font.widthOfTextAtSize(pageLabel, 7.5),
        y: 24,
        size: 7.5,
        font: this.font,
        color: rgb(0.5, 0.56, 0.65),
      });
    });
    return this.doc.save();
  }
}

export async function buildInstitutionalSummaryPdf(input: {
  institutionName: string;
  aisheCode: string;
  officialDomain: string;
  generatedAtIso: string;
  metrics: {
    students: number;
    placedStudents: number;
    departments: number;
    batches: number;
    companies: number;
    drives: number;
    openDrives: number;
    applicationsTotal: number;
    offersReleased: number;
    offersAccepted: number;
  };
  departmentBreakdown: Array<{
    code: string;
    name: string;
    students: number;
    placed: number;
    offers: number;
  }>;
  recentDrives: Array<{
    companyName: string;
    title: string;
    jobType: string;
    status: string;
    applicants: number;
    offers: number;
  }>;
}): Promise<Uint8Array> {
  const placementRate =
    input.metrics.students > 0
      ? `${((input.metrics.placedStudents / input.metrics.students) * 100).toFixed(1)}%`
      : "0.0%";

  const builder = await new ReportBuilder().init(
    input.institutionName,
    `Institutional Placement Summary | AISHE: ${input.aisheCode} | Domain: ${input.officialDomain}`,
    `Generated ${input.generatedAtIso.slice(0, 10)}`
  );

  builder.drawSectionTitle("Executive Placement Metrics");
  builder.drawKpiGrid([
    { label: "Registered Students", value: String(input.metrics.students) },
    { label: "Placed Students", value: `${input.metrics.placedStudents} (${placementRate})` },
    { label: "Official Offers Accepted", value: `${input.metrics.offersAccepted} / ${input.metrics.offersReleased}` },
    { label: "Partner Companies", value: String(input.metrics.companies) },
    { label: "Campus Drives", value: `${input.metrics.drives} (${input.metrics.openDrives} open)` },
    { label: "Submitted Applications", value: String(input.metrics.applicationsTotal) },
  ]);

  builder.drawSectionTitle("Department-Wise Placement Breakdown");
  builder.drawTable(
    [
      { label: "Code", x: 46, maxChars: 10 },
      { label: "Department Name", x: 112, maxChars: 38 },
      { label: "Students", x: 345, maxChars: 10 },
      { label: "Placed", x: 415, maxChars: 10 },
      { label: "Offers", x: 485, maxChars: 10 },
    ],
    input.departmentBreakdown.map((d) => [d.code, d.name, String(d.students), String(d.placed), String(d.offers)]),
    "No department placement records available yet."
  );

  builder.drawSectionTitle("Recent Campus Placement Drives");
  builder.drawTable(
    [
      { label: "Company", x: 46, maxChars: 20 },
      { label: "Role", x: 175, maxChars: 24 },
      { label: "Type", x: 325, maxChars: 12 },
      { label: "Status", x: 400, maxChars: 14 },
      { label: "Applied", x: 470, maxChars: 8 },
      { label: "Offers", x: 520, maxChars: 8 },
    ],
    input.recentDrives.map((d) => [
      d.companyName,
      d.title,
      d.jobType,
      d.status,
      String(d.applicants),
      String(d.offers),
    ]),
    "No placement drives created yet."
  );

  return builder.finalizeBytes(
    `CampusSphere Official Report • ${input.institutionName} • Generated ${input.generatedAtIso}`
  );
}

export async function buildDriveOutcomePdf(input: {
  institutionName: string;
  companyName: string;
  driveTitle: string;
  status: string;
  jobType: string;
  workMode: string;
  location: string | null;
  ctcLabel: string;
  minCgpa: string | null;
  maxActiveBacklogs: number | null;
  scopeLabel: string;
  generatedAtIso: string;
  stageCounts: Array<{ stageName: string; count: number }>;
  candidates: Array<{
    rollNumber: string;
    fullName: string;
    deptCode: string;
    batchLabel: string;
    cgpa: string;
    stageName: string;
    status: string;
    offerStatus: string;
  }>;
}): Promise<Uint8Array> {
  const builder = await new ReportBuilder().init(
    `${input.companyName} - ${input.driveTitle}`,
    `${input.institutionName} | Scope: ${input.scopeLabel}`,
    `Status: ${input.status.toUpperCase()}`
  );

  builder.drawSectionTitle("Drive Configuration & Eligibility");
  builder.drawKeyValueLines([
    { label: "Job Type & Mode", value: `${input.jobType} / ${input.workMode}${input.location ? ` (${input.location})` : ""}` },
    { label: "Compensation", value: input.ctcLabel || "Not specified" },
    {
      label: "Eligibility Cutoff",
      value: `Min CGPA ${input.minCgpa ?? "Any"} | Max Active Backlogs: ${input.maxActiveBacklogs ?? "Any"}`,
    },
    { label: "Total Registered (In View)", value: String(input.candidates.length) },
  ]);

  if (input.stageCounts.length > 0) {
    builder.drawSectionTitle("Recruitment Funnel by Stage");
    builder.drawTable(
      [
        { label: "Stage Name", x: 46, maxChars: 48 },
        { label: "Candidates Currently in Stage", x: 360, maxChars: 24 },
      ],
      input.stageCounts.map((s) => [s.stageName, String(s.count)]),
      "No stages configured."
    );
  }

  builder.drawSectionTitle("Candidate Roster & Official Outcomes");
  builder.drawTable(
    [
      { label: "Roll No", x: 46, maxChars: 12 },
      { label: "Candidate", x: 118, maxChars: 22 },
      { label: "Dept / Batch", x: 248, maxChars: 16 },
      { label: "CGPA", x: 342, maxChars: 6 },
      { label: "Stage", x: 382, maxChars: 14 },
      { label: "Status", x: 462, maxChars: 10 },
      { label: "Offer", x: 515, maxChars: 9 },
    ],
    input.candidates.map((c) => [
      c.rollNumber,
      c.fullName,
      `${c.deptCode} ${c.batchLabel}`,
      c.cgpa,
      c.stageName,
      c.status,
      c.offerStatus,
    ]),
    "No registered candidates match this report scope."
  );

  return builder.finalizeBytes(
    `CampusSphere Drive Report • ${input.companyName} - ${input.driveTitle} • ${input.generatedAtIso}`
  );
}
