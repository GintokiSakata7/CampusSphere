export interface AtsDimensionScore {
  key: "contact_and_links" | "sections_and_structure" | "quantified_impact" | "formatting_and_length" | "technical_depth";
  label: string;
  score: number;
  max: number;
  summary: string;
}

export interface AtsFixSuggestion {
  severity: "high" | "medium" | "low";
  category: string;
  title: string;
  fix: string;
}

export interface AtsAnalysisResult {
  advisory_notice: string;
  ats_score: number;
  jd_match_score: number | null;
  word_count: number;
  detected_sections: string[];
  missing_sections: string[];
  detected_skills: string[];
  matched_skills: string[];
  missing_skills: string[];
  matched_keywords: string[];
  missing_keywords: string[];
  dimensions: AtsDimensionScore[];
  suggestions: AtsFixSuggestion[];
}

export interface AtsAnalysisInput {
  resumeText: string;
  jobDescription?: string;
  targetRole?: string;
  requiredSkills?: string[];
  profileHints?: {
    hasEmail?: boolean;
    hasPhone?: boolean;
    hasLinkedin?: boolean;
    hasGithub?: boolean;
    hasPortfolio?: boolean;
    cgpa?: string | null;
  };
}

const KNOWN_SKILLS: ReadonlyArray<{ canonical: string; aliases: readonly string[] }> = [
  { canonical: "TypeScript", aliases: ["typescript", "ts"] },
  { canonical: "JavaScript", aliases: ["javascript", "js", "ecmascript", "es6"] },
  { canonical: "Python", aliases: ["python"] },
  { canonical: "Java", aliases: ["java"] },
  { canonical: "C++", aliases: ["c++", "cpp"] },
  { canonical: "C", aliases: ["c language", "c programming"] },
  { canonical: "C#", aliases: ["c#", "csharp", ".net", "dotnet"] },
  { canonical: "Go", aliases: ["golang", "go language"] },
  { canonical: "Rust", aliases: ["rust"] },
  { canonical: "SQL", aliases: ["sql", "tsql", "pl/sql"] },
  { canonical: "PostgreSQL", aliases: ["postgresql", "postgres", "psql"] },
  { canonical: "MySQL", aliases: ["mysql"] },
  { canonical: "MongoDB", aliases: ["mongodb", "mongo"] },
  { canonical: "Redis", aliases: ["redis"] },
  { canonical: "React", aliases: ["react", "reactjs", "react.js"] },
  { canonical: "Next.js", aliases: ["next.js", "nextjs"] },
  { canonical: "Angular", aliases: ["angular"] },
  { canonical: "Vue.js", aliases: ["vue", "vue.js", "vuejs"] },
  { canonical: "Node.js", aliases: ["node.js", "nodejs", "node"] },
  { canonical: "Express", aliases: ["express", "expressjs", "express.js"] },
  { canonical: "Hono", aliases: ["hono"] },
  { canonical: "FastAPI", aliases: ["fastapi"] },
  { canonical: "Django", aliases: ["django"] },
  { canonical: "Flask", aliases: ["flask"] },
  { canonical: "Spring Boot", aliases: ["spring boot", "springboot", "spring"] },
  { canonical: "HTML", aliases: ["html", "html5"] },
  { canonical: "CSS", aliases: ["css", "css3", "scss", "sass"] },
  { canonical: "Tailwind CSS", aliases: ["tailwind", "tailwindcss"] },
  { canonical: "REST API", aliases: ["rest", "restful", "rest api", "rest apis"] },
  { canonical: "GraphQL", aliases: ["graphql"] },
  { canonical: "Docker", aliases: ["docker", "containers"] },
  { canonical: "Kubernetes", aliases: ["kubernetes", "k8s"] },
  { canonical: "AWS", aliases: ["aws", "amazon web services", "ec2", "s3", "lambda"] },
  { canonical: "GCP", aliases: ["gcp", "google cloud"] },
  { canonical: "Azure", aliases: ["azure"] },
  { canonical: "Cloudflare Workers", aliases: ["cloudflare", "workers"] },
  { canonical: "Git", aliases: ["git", "github", "gitlab"] },
  { canonical: "CI/CD", aliases: ["ci/cd", "cicd", "github actions", "jenkins"] },
  { canonical: "Linux", aliases: ["linux", "unix", "bash", "shell"] },
  { canonical: "Data Structures", aliases: ["data structures", "dsa", "data structures and algorithms"] },
  { canonical: "Algorithms", aliases: ["algorithms", "dsa", "problem solving"] },
  { canonical: "OOP", aliases: ["oop", "object oriented", "object-oriented"] },
  { canonical: "DBMS", aliases: ["dbms", "database management"] },
  { canonical: "Operating Systems", aliases: ["operating systems", "os"] },
  { canonical: "Computer Networks", aliases: ["computer networks", "networking", "tcp/ip", "http"] },
  { canonical: "System Design", aliases: ["system design", "microservices", "distributed systems"] },
  { canonical: "Machine Learning", aliases: ["machine learning", "ml", "scikit-learn"] },
  { canonical: "Deep Learning", aliases: ["deep learning", "neural networks"] },
  { canonical: "PyTorch", aliases: ["pytorch"] },
  { canonical: "TensorFlow", aliases: ["tensorflow"] },
  { canonical: "Pandas", aliases: ["pandas"] },
  { canonical: "NumPy", aliases: ["numpy"] },
  { canonical: "Testing", aliases: ["unit testing", "vitest", "jest", "playwright", "cypress", "pytest", "junit"] },
  { canonical: "Agile", aliases: ["agile", "scrum", "jira"] },
];

const ACTION_VERBS = [
  "built",
  "designed",
  "developed",
  "engineered",
  "implemented",
  "architected",
  "optimized",
  "reduced",
  "increased",
  "improved",
  "automated",
  "deployed",
  "launched",
  "led",
  "managed",
  "created",
  "integrated",
  "migrated",
  "scaled",
  "tested",
  "resolved",
  "delivered",
  "analyzed",
  "streamlined",
];

const SECTION_DEFINITIONS: ReadonlyArray<{ label: string; patterns: RegExp[] }> = [
  { label: "Education", patterns: [/\beducation\b/i, /\bacademic\s+background\b/i, /\bqualification/i] },
  { label: "Skills", patterns: [/\b(technical\s+)?skills\b/i, /\btechnologies\b/i, /\btech\s+stack\b/i, /\bcompetencies\b/i] },
  { label: "Projects", patterns: [/\bprojects?\b/i, /\bpersonal\s+projects?\b/i, /\bacademic\s+projects?\b/i] },
  {
    label: "Experience / Internships",
    patterns: [/\b(work\s+|industrial\s+)?experience\b/i, /\binternships?\b/i, /\bemployment\b/i],
  },
  {
    label: "Achievements / Certifications",
    patterns: [/\bachievements?\b/i, /\bcertifications?\b/i, /\bawards?\b/i, /\bhonors?\b/i, /\bpublications?\b/i],
  },
];

const JD_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "will", "have", "has", "are", "was", "were",
  "you", "your", "our", "we", "their", "they", "who", "what", "when", "where", "which", "about",
  "into", "over", "under", "able", "must", "should", "would", "could", "using", "used", "use",
  "work", "working", "team", "teams", "role", "position", "candidate", "candidates", "looking",
  "strong", "good", "excellent", "knowledge", "experience", "understanding", "ability", "skills",
  "skill", "years", "year", "degree", "bachelor", "btech", "engineering", "computer", "science",
  "related", "field", "equivalent", "plus", "bonus", "preferred", "required", "requirements",
  "responsibilities", "qualifications", "company", "opportunity", "equal", "employer", "apply",
  "build", "building", "develop", "developing", "design", "designing", "maintain", "support",
  "collaborate", "across", "within", "including", "such", "well", "high", "quality", "solutions",
  "full", "time", "intern", "internship", "onsite", "remote", "hybrid", "ctc", "lpa", "stipend",
]);

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsTerm(haystackLower: string, term: string): boolean {
  const clean = term.trim().toLowerCase();
  if (!clean) return false;
  if (/^[a-z0-9]+$/i.test(clean)) {
    return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(clean)}(?:$|[^a-z0-9])`, "i").test(haystackLower);
  }
  return new RegExp(`(?:^|[^a-z0-9+#.])${escapeRegExp(clean)}(?:$|[^a-z0-9+#.])`, "i").test(haystackLower);
}

function detectKnownSkills(textLower: string): string[] {
  const found: string[] = [];
  for (const entry of KNOWN_SKILLS) {
    if (entry.aliases.some((alias) => containsTerm(textLower, alias))) {
      found.push(entry.canonical);
    }
  }
  return found;
}

function extractAdditionalJdKeywords(jdText: string, targetRole: string, alreadyKnownLower: Set<string>): string[] {
  const combined = `${targetRole} ${jdText}`.toLowerCase();
  const tokens = combined.match(/[a-z][a-z0-9+#.-]{2,}/g) ?? [];
  const counts = new Map<string, number>();

  for (const rawTok of tokens) {
    const tok = rawTok.replace(/^[.-]+|[.-]+$/g, "");
    if (tok.length < 3 || JD_STOPWORDS.has(tok) || alreadyKnownLower.has(tok)) continue;
    counts.set(tok, (counts.get(tok) ?? 0) + 1);
  }

  // Prefer words appearing in targetRole or multiple times in JD
  const roleTokens = new Set((targetRole.toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) ?? []).map((t) => t.trim()));
  return Array.from(counts.entries())
    .filter(([tok, count]) => roleTokens.has(tok) || count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([tok]) => tok);
}

export function analyzeResumeAts(input: AtsAnalysisInput): AtsAnalysisResult {
  const rawText = input.resumeText ?? "";
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  const lower = normalized.toLowerCase();
  const words = normalized.split(/\s+/).filter(Boolean);
  const wordCount = words.length;

  // 1. Contact & Links (0..20)
  const hasEmail = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(normalized);
  const hasPhone = /(?:\+?\d[\s-]?){10,14}/.test(normalized);
  const hasLinkedin = /linkedin\.com\/in\/|linkedin/i.test(normalized);
  const hasGithubOrPortfolio = /github\.com\/|gitlab\.com\/|https?:\/\//i.test(normalized);
  let contactScore = 0;
  if (hasEmail) contactScore += 6;
  if (hasPhone) contactScore += 5;
  if (hasLinkedin) contactScore += 5;
  if (hasGithubOrPortfolio) contactScore += 4;
  const contactMissing: string[] = [];
  if (!hasEmail) contactMissing.push("email");
  if (!hasPhone) contactMissing.push("phone");
  if (!hasLinkedin) contactMissing.push("LinkedIn");
  if (!hasGithubOrPortfolio) contactMissing.push("GitHub/portfolio URL");

  // 2. Core ATS Sections (0..25)
  const detectedSections: string[] = [];
  const missingSections: string[] = [];
  for (const sec of SECTION_DEFINITIONS) {
    if (sec.patterns.some((p) => p.test(normalized))) {
      detectedSections.push(sec.label);
    } else {
      missingSections.push(sec.label);
    }
  }
  const sectionsScore = Math.min(25, detectedSections.length * 5);

  // 3. Quantified Impact & Action Verbs (0..20)
  const usedVerbs = ACTION_VERBS.filter((v) => containsTerm(lower, v));
  const metricMatches =
    normalized.match(/\b\d+(?:\.\d+)?\s*(?:%|x|ms|sec|s|users|customers|requests|req\/s|rows|students|hours|days|k|m|lpa)\b/gi) ??
    [];
  const verbScore = Math.min(10, usedVerbs.length * 2);
  const metricScore = Math.min(10, metricMatches.length * 3);
  const impactScore = verbScore + metricScore;

  // 4. Formatting & Length (0..15)
  const lines = normalized.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const bulletLines = lines.filter((l) => /^[-•*▪◦‣]|^\d+[.)]\s/.test(l)).length;
  let formatScore = 0;
  if (wordCount >= 220 && wordCount <= 900) formatScore += 8;
  else if (wordCount >= 120 && wordCount <= 1200) formatScore += 5;
  else if (wordCount >= 60) formatScore += 2;

  if (bulletLines >= 4 || lines.length >= 12) formatScore += 4;
  else if (lines.length >= 6) formatScore += 2;

  const avgWordLen = wordCount > 0 ? normalized.replace(/\s+/g, "").length / wordCount : 0;
  if (avgWordLen >= 3.5 && avgWordLen <= 9) formatScore += 3;

  // 5. Technical Depth & Academics (0..20)
  const detectedSkills = detectKnownSkills(lower);
  const hasAcademicMention = /\b(cgpa|gpa|b\.?tech|b\.?e\.?|bachelor|master|m\.?tech|10th|12th|diploma|university|college)\b/i.test(
    normalized
  );
  let techScore = Math.min(15, detectedSkills.length * 2);
  if (hasAcademicMention) techScore += 5;

  const atsScore = Math.min(100, contactScore + sectionsScore + impactScore + formatScore + techScore);

  // 6. JD Match Analysis
  const jdText = (input.jobDescription ?? "").trim();
  const targetRole = (input.targetRole ?? "").trim();
  const explicitSkills = (input.requiredSkills ?? []).map((s) => s.trim()).filter(Boolean);
  const hasJdTarget = jdText.length > 0 || explicitSkills.length > 0 || targetRole.length > 0;

  let jdMatchScore: number | null = null;
  const matchedSkills: string[] = [];
  const missingSkills: string[] = [];
  const matchedKeywords: string[] = [];
  const missingKeywords: string[] = [];

  if (hasJdTarget) {
    for (const reqSkill of explicitSkills) {
      const knownEntry = KNOWN_SKILLS.find(
        (k) =>
          k.canonical.toLowerCase() === reqSkill.toLowerCase() ||
          k.aliases.some((a) => a.toLowerCase() === reqSkill.toLowerCase())
      );
      const found = knownEntry
        ? knownEntry.aliases.some((alias) => containsTerm(lower, alias)) || containsTerm(lower, reqSkill)
        : containsTerm(lower, reqSkill);
      if (found) matchedSkills.push(reqSkill);
      else missingSkills.push(reqSkill);
    }

    const jdKnownSkills = detectKnownSkills(`${targetRole} ${jdText}`.toLowerCase());
    const knownLowerSet = new Set<string>();
    for (const s of KNOWN_SKILLS) {
      knownLowerSet.add(s.canonical.toLowerCase());
      for (const a of s.aliases) knownLowerSet.add(a.toLowerCase());
    }
    const extraJdKeywords = extractAdditionalJdKeywords(jdText, targetRole, knownLowerSet);

    const combinedKeywords = new Map<string, string>();
    for (const sk of jdKnownSkills) combinedKeywords.set(sk.toLowerCase(), sk);
    for (const kw of extraJdKeywords) {
      if (!combinedKeywords.has(kw.toLowerCase())) combinedKeywords.set(kw.toLowerCase(), kw);
    }

    for (const [, kw] of combinedKeywords) {
      const knownEntry = KNOWN_SKILLS.find((k) => k.canonical === kw);
      const found = knownEntry
        ? knownEntry.aliases.some((alias) => containsTerm(lower, alias))
        : containsTerm(lower, kw);
      if (found) matchedKeywords.push(kw);
      else missingKeywords.push(kw);
    }

    const skillRatio = explicitSkills.length > 0 ? matchedSkills.length / explicitSkills.length : null;
    const kwTotal = matchedKeywords.length + missingKeywords.length;
    const kwRatio = kwTotal > 0 ? matchedKeywords.length / kwTotal : null;

    if (skillRatio !== null && kwRatio !== null) {
      jdMatchScore = Math.round((skillRatio * 0.6 + kwRatio * 0.4) * 100);
    } else if (skillRatio !== null) {
      jdMatchScore = Math.round(skillRatio * 100);
    } else if (kwRatio !== null) {
      jdMatchScore = Math.round(kwRatio * 100);
    } else {
      jdMatchScore = Math.min(100, Math.round(atsScore * 0.6));
    }
  }

  // 7. Actionable Fix Suggestions
  const suggestions: AtsFixSuggestion[] = [];

  if (wordCount < 150) {
    suggestions.push({
      severity: "high",
      category: "Content Depth",
      title: "Resume text is too sparse for ATS screening",
      fix: `Only ${wordCount} words were extracted. Aim for 300–700 words detailing your education, 2–3 concrete projects, internships, and technical stack.`,
    });
  } else if (wordCount > 1100) {
    suggestions.push({
      severity: "low",
      category: "Conciseness",
      title: "Resume exceeds typical 1-page campus length",
      fix: `${wordCount} words detected. Trim older/redundant bullet points so recruiters can scan key projects and outcomes within 30 seconds.`,
    });
  }

  if (missingSkills.length > 0) {
    suggestions.push({
      severity: "high",
      category: "Required Drive Skills",
      title: `Missing ${missingSkills.length} required skill(s) for this role`,
      fix: `Add genuine experience or projects covering: ${missingSkills.join(", ")}. Mirror the exact terminology in your Skills and Project bullets.`,
    });
  }

  if (missingKeywords.length > 0) {
    const topMissing = missingKeywords.slice(0, 8);
    suggestions.push({
      severity: missingSkills.length > 0 ? "medium" : "high",
      category: "JD Keyword Alignment",
      title: `Strengthen alignment with ${topMissing.length} job description keyword(s)`,
      fix: `Incorporate relevant terms where applicable in your resume: ${topMissing.join(", ")}.`,
    });
  }

  if (missingSections.includes("Projects") || missingSections.includes("Experience / Internships")) {
    const missingHandsOn = missingSections.filter(
      (s) => s === "Projects" || s === "Experience / Internships"
    );
    suggestions.push({
      severity: "high",
      category: "ATS Structure",
      title: `Missing standard section heading(s): ${missingHandsOn.join(", ")}`,
      fix: `Use clear, single-column headings named "${missingHandsOn[0]}" so ATS parsers categorize your hands-on work correctly.`,
    });
  }

  if (missingSections.includes("Education") || missingSections.includes("Skills")) {
    const coreMissing = missingSections.filter((s) => s === "Education" || s === "Skills");
    suggestions.push({
      severity: "high",
      category: "ATS Structure",
      title: `Add clear "${coreMissing.join(" / ")}" section heading(s)`,
      fix: `Include an explicit "${coreMissing.join('" and "')}" heading with degree, CGPA, graduation year, and categorized tools/languages.`,
    });
  }

  if (metricMatches.length < 2) {
    suggestions.push({
      severity: "medium",
      category: "Measurable Impact",
      title: "Add quantified metrics to project and internship bullets",
      fix: "Include numbers showing scale or outcome (e.g., 'Reduced API latency by 35%', 'Served 500+ students', '99.2% accuracy').",
    });
  }

  if (usedVerbs.length < 4) {
    suggestions.push({
      severity: "medium",
      category: "Action Verbs",
      title: "Start bullet points with strong engineering action verbs",
      fix: "Lead bullets with verbs like Built, Designed, Implemented, Optimized, Automated, or Deployed instead of passive phrases.",
    });
  }

  if (contactMissing.length > 0) {
    suggestions.push({
      severity: contactMissing.includes("email") || contactMissing.includes("phone") ? "high" : "low",
      category: "Contact & Links",
      title: `Missing ${contactMissing.join(", ")} inside the resume PDF`,
      fix: `Ensure your header includes ${contactMissing.join(", ")} as selectable text (not inside an image or icon-only banner).`,
    });
  }

  if (suggestions.length === 0) {
    suggestions.push({
      severity: "low",
      category: "Optimization",
      title: "Strong ATS structure and keyword coverage",
      fix: "Keep tailoring your top 2 project bullets to highlight architecture decisions and measurable outcomes for each interview round.",
    });
  }

  const dimensions: AtsDimensionScore[] = [
    {
      key: "contact_and_links",
      label: "Contact & Links",
      score: contactScore,
      max: 20,
      summary: contactMissing.length === 0 ? "Email, phone, and links detected" : `Missing: ${contactMissing.join(", ")}`,
    },
    {
      key: "sections_and_structure",
      label: "ATS Sections",
      score: sectionsScore,
      max: 25,
      summary: `${detectedSections.length}/${SECTION_DEFINITIONS.length} standard headings detected`,
    },
    {
      key: "quantified_impact",
      label: "Impact & Action Verbs",
      score: impactScore,
      max: 20,
      summary: `${usedVerbs.length} action verbs, ${metricMatches.length} quantified metric(s)`,
    },
    {
      key: "formatting_and_length",
      label: "Formatting & Length",
      score: formatScore,
      max: 15,
      summary: `${wordCount} words, ${bulletLines} bullet line(s)`,
    },
    {
      key: "technical_depth",
      label: "Technical & Academic Depth",
      score: techScore,
      max: 20,
      summary: `${detectedSkills.length} technical skill(s) detected`,
    },
  ];

  return {
    advisory_notice:
      "Advisory ATS & keyword alignment check only — does not determine drive eligibility or hiring decisions.",
    ats_score: atsScore,
    jd_match_score: jdMatchScore,
    word_count: wordCount,
    detected_sections: detectedSections,
    missing_sections: missingSections,
    detected_skills: detectedSkills,
    matched_skills: matchedSkills,
    missing_skills: missingSkills,
    matched_keywords: matchedKeywords,
    missing_keywords: missingKeywords,
    dimensions,
    suggestions,
  };
}
