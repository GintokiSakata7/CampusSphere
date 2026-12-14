import { describe, expect, it } from "vitest";
import { analyzeResumeAts } from "./ats.js";

describe("analyzeResumeAts", () => {
  it("scores a well-structured resume with quantified metrics and computes JD match gaps", () => {
    const resumeText = `
      Dhanush A | dhanush@college.edu.in | +91 9876543210
      https://linkedin.com/in/dhanush | https://github.com/dhanush

      Education
      B.Tech in Computer Science and Engineering — CGPA 9.40 (2023 - 2027)

      Technical Skills
      TypeScript, React, Node.js, PostgreSQL, SQL, Git, Docker, Data Structures, Algorithms

      Experience & Internships
      Software Engineering Intern — Built REST API endpoints in TypeScript and PostgreSQL, reducing p95 latency by 35% for 2000 users.
      Implemented automated unit tests and deployed services using Docker.

      Projects
      Campus Placement Portal — Designed database schema and architected role-based workflows in React and SQL.
      Automated CSV export pipeline, saving 10 hours per week.

      Achievements
      AWS Certified Cloud Practitioner, Winner of Smart India Hackathon
    `;

    const result = analyzeResumeAts({
      resumeText,
      targetRole: "Backend Engineer",
      requiredSkills: ["TypeScript", "SQL", "Redis"],
      jobDescription:
        "Looking for a Backend Engineer skilled in TypeScript, PostgreSQL, Redis, Docker, and Kubernetes microservices.",
    });

    expect(result.ats_score).toBeGreaterThanOrEqual(80);
    expect(result.jd_match_score).not.toBeNull();
    expect(result.matched_skills).toEqual(["TypeScript", "SQL"]);
    expect(result.missing_skills).toEqual(["Redis"]);
    expect(result.missing_keywords).toContain("Kubernetes");
    expect(result.suggestions.some((s) => s.category === "Required Drive Skills")).toBe(true);
    expect(result.advisory_notice).toMatch(/advisory/i);
  });

  it("flags sparse resumes and missing sections/contact info with actionable fixes", () => {
    const result = analyzeResumeAts({
      resumeText: "Student interested in coding and learning Python.",
    });

    expect(result.ats_score).toBeLessThan(40);
    expect(result.jd_match_score).toBeNull();
    expect(result.missing_sections).toContain("Education");
    expect(result.missing_sections).toContain("Projects");
    expect(result.suggestions.some((s) => s.severity === "high" && s.category === "Content Depth")).toBe(true);
  });
});
