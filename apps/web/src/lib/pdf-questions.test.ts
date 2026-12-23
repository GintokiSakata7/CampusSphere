import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { extractTextFromPdfBytes, parseMockTestFromText } from "./pdf-questions.js";

function buildMockPdf(contentStream: string, compress: boolean): Uint8Array {
  const rawBody = Buffer.from(contentStream, "latin1");
  const encodedBody = compress ? deflateSync(rawBody) : rawBody;
  const dict = compress ? `<< /Length ${encodedBody.length} /Filter /FlateDecode >>` : `<< /Length ${encodedBody.length} >>`;
  const prefix = Buffer.from(`%PDF-1.4\n1 0 obj\n${dict}\nstream\n`, "latin1");
  const suffix = Buffer.from(`\nendstream\nendobj\n%%EOF`, "latin1");
  return new Uint8Array(Buffer.concat([prefix, encodedBody, suffix]));
}

describe("pdf-questions extractor and MCQ parser", () => {
  it("extracts readable text from uncompressed and FlateDecode PDF streams", async () => {
    const stream = [
      "BT",
      "/F1 12 Tf",
      "72 720 Td",
      "(1. What is the time complexity of binary search?) Tj",
      "T*",
      "(A\\) O\\(n\\)  B\\) O\\(log n\\)  C\\) O\\(1\\)  D\\) O\\(n^2\\)) Tj",
      "T*",
      "(Answer: B) Tj",
      "ET",
    ].join("\n");

    const plainText = await extractTextFromPdfBytes(buildMockPdf(stream, false));
    expect(plainText).toContain("What is the time complexity of binary search?");
    expect(plainText).toContain("Answer: B");

    const compressedText = await extractTextFromPdfBytes(buildMockPdf(stream, true));
    expect(compressedText).toContain("What is the time complexity of binary search?");
    expect(compressedText).toContain("O(log n)");
  });

  it("parses structured MCQ questions, inline answers, explanations, and metadata", () => {
    const sample = `
Test Title: Quantitative & DSA Mock #2
Duration: 45 minutes
Pass Score: 65%

1. What is 25% of 240?
(A) 45
(B) 60
(C) 75
(D) 80
Answer: B
Explanation: 0.25 * 240 = 60.

Q2. What is the time complexity of prepending to a singly linked list with a head pointer?
A) O(1)  B) O(n)  C) O(log n)  D) O(n log n)
Correct Answer: O(1)
`;

    const parsed = parseMockTestFromText(sample, "ignored.pdf");
    expect(parsed.suggestedTitle).toBe("Quantitative & DSA Mock #2");
    expect(parsed.suggestedDurationMinutes).toBe(45);
    expect(parsed.suggestedPassScorePct).toBe(65);
    expect(parsed.suggestedTopic).toBe("aptitude");
    expect(parsed.questions).toHaveLength(2);

    expect(parsed.questions[0]).toEqual({
      prompt: "What is 25% of 240?",
      options: ["45", "60", "75", "80"],
      correct_index: 1,
      explanation: "0.25 * 240 = 60.",
    });
    expect(parsed.questions[1]).toEqual({
      prompt: "What is the time complexity of prepending to a singly linked list with a head pointer?",
      options: ["O(1)", "O(n)", "O(log n)", "O(n log n)"],
      correct_index: 0,
      explanation: "",
    });
  });

  it("resolves answers from a bottom Answer Key section and infers title from filename", () => {
    const sample = `
Question 1: Which SQL clause filters grouped rows?
a. WHERE
b. HAVING
c. ORDER BY
d. LIMIT

Question 2: Which data structure follows LIFO?
a. Queue
b. Stack
c. Tree
d. Graph

Answer Key:
1. B
2. B
`;

    const parsed = parseMockTestFromText(sample, "sql_and_dsa_quiz.pdf");
    expect(parsed.suggestedTitle).toBe("Sql And Dsa Quiz");
    expect(parsed.suggestedTopic).toBe("technical");
    expect(parsed.questions).toHaveLength(2);
    expect(parsed.questions[0]?.correct_index).toBe(1);
    expect(parsed.questions[1]?.correct_index).toBe(1);
  });
});
