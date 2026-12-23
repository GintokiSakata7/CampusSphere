export interface ParsedQuestionDraft {
  prompt: string;
  options: string[];
  correct_index: number;
  explanation: string;
}

export interface ParsedMockTestImport {
  suggestedTitle?: string;
  suggestedTopic?: "aptitude" | "coding" | "technical" | "verbal" | "company_specific";
  suggestedDurationMinutes?: number;
  suggestedPassScorePct?: number;
  questions: ParsedQuestionDraft[];
}

function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next === "(" || next === ")" || next === "\\") out += next;
    else if (next >= "0" && next <= "7") {
      let oct = next;
      if (raw[i + 1] && raw[i + 1]! >= "0" && raw[i + 1]! <= "7") oct += raw[++i];
      if (raw[i + 1] && raw[i + 1]! >= "0" && raw[i + 1]! <= "7") oct += raw[++i];
      out += String.fromCharCode(Number.parseInt(oct, 8));
    } else if (next === "\r" || next === "\n") {
      if (next === "\r" && raw[i + 1] === "\n") i++;
    } else {
      out += next;
    }
  }
  return out;
}

function decodeHexToUnicode(hex: string, cmap: Map<string, string>): string {
  const clean = hex.replace(/\s+/g, "").toUpperCase();
  if (!clean) return "";

  if (cmap.size > 0) {
    if (clean.length % 4 === 0) {
      let mapped = "";
      let hits = 0;
      for (let i = 0; i < clean.length; i += 4) {
        const key = clean.slice(i, i + 4);
        const val = cmap.get(key);
        if (val !== undefined) {
          mapped += val;
          hits++;
        } else {
          const code = Number.parseInt(key, 16);
          if (code >= 32 && code < 127) mapped += String.fromCharCode(code);
        }
      }
      if (hits > 0) return mapped;
    }
    if (clean.length % 2 === 0) {
      let mapped = "";
      let hits = 0;
      for (let i = 0; i < clean.length; i += 2) {
        const key = clean.slice(i, i + 2);
        const val = cmap.get(key);
        if (val !== undefined) {
          mapped += val;
          hits++;
        } else {
          const code = Number.parseInt(key, 16);
          if (code >= 32 && code < 127) mapped += String.fromCharCode(code);
        }
      }
      if (hits > 0) return mapped;
    }
  }

  if (clean.startsWith("FEFF") && clean.length % 4 === 0) {
    let out = "";
    for (let i = 4; i < clean.length; i += 4) {
      out += String.fromCharCode(Number.parseInt(clean.slice(i, i + 4), 16));
    }
    return out;
  }

  let out = "";
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const code = Number.parseInt(clean.slice(i, i + 2), 16);
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
    else if (code === 10 || code === 13) out += "\n";
  }
  return out;
}

function hexToUtf16String(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length === 0) return "";
  if (clean.length <= 2) {
    return String.fromCharCode(Number.parseInt(clean, 16));
  }
  let out = "";
  for (let i = 0; i + 3 < clean.length; i += 4) {
    out += String.fromCodePoint(Number.parseInt(clean.slice(i, i + 4), 16));
  }
  return out;
}

function parseToUnicodeCmap(streamText: string, cmap: Map<string, string>) {
  const bfcharBlocks = streamText.match(/beginbfchar([\s\S]*?)endbfchar/g) ?? [];
  for (const block of bfcharBlocks) {
    const pairs = block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g);
    for (const m of pairs) {
      cmap.set(m[1]!.toUpperCase(), hexToUtf16String(m[2]!));
    }
  }

  const bfrangeBlocks = streamText.match(/beginbfrange([\s\S]*?)endbfrange/g) ?? [];
  for (const block of bfrangeBlocks) {
    const lines = block.split(/\r?\n/);
    for (const line of lines) {
      const simple = line.match(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/);
      if (simple) {
        const start = Number.parseInt(simple[1]!, 16);
        const end = Number.parseInt(simple[2]!, 16);
        const destStart = Number.parseInt(simple[3]!, 16);
        const pad = simple[1]!.length;
        for (let code = start; code <= end && code - start <= 512; code++) {
          const key = code.toString(16).toUpperCase().padStart(pad, "0");
          cmap.set(key, String.fromCodePoint(destStart + (code - start)));
        }
      }
    }
  }
}

function extractTextOperators(content: string, cmap: Map<string, string>): string[] {
  const chunks: string[] = [];
  const textBlocks = content.match(/BT[\s\S]*?ET/g) ?? [content];

  for (const block of textBlocks) {
    let lineText = "";
    const ops = block.matchAll(
      /\[((?:[^[\]]|\([^)]*\)|<[0-9a-fA-F\s]*>)*)\]\s*TJ|\(((?:\\.|[^\\()])*)\)\s*(?:Tj|'|")|<([0-9a-fA-F\s]+)>\s*(?:Tj|'|")|\bT\*\b|\b(?:Td|TD|Tm)\b/g
    );
    for (const m of ops) {
      if (m[1] !== undefined) {
        const inner = m[1].matchAll(/\(((?:\\.|[^\\()])*)\)|<([0-9a-fA-F\s]+)>|(-?\d+(?:\.\d+)?)/g);
        for (const item of inner) {
          if (item[1] !== undefined) lineText += decodePdfLiteralString(item[1]);
          else if (item[2] !== undefined) lineText += decodeHexToUnicode(item[2], cmap);
          else if (item[3] !== undefined && Number(item[3]) < -120) lineText += " ";
        }
      } else if (m[2] !== undefined) {
        lineText += decodePdfLiteralString(m[2]);
      } else if (m[3] !== undefined) {
        lineText += decodeHexToUnicode(m[3], cmap);
      } else {
        if (lineText.trim()) {
          chunks.push(lineText.trim());
          lineText = "";
        }
      }
    }
    if (lineText.trim()) {
      chunks.push(lineText.trim());
    }
  }

  return chunks;
}

function bytesToLatin1(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let result = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    result += String.fromCharCode(...slice);
  }
  return result;
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

async function decompressWithFormat(bytes: Uint8Array, format: "deflate" | "deflate-raw"): Promise<string | null> {
  if (typeof DecompressionStream === "undefined" || typeof ReadableStream === "undefined") return null;
  try {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(copy);
        controller.close();
      },
    });
    const reader = source.pipeThrough(new DecompressionStream(format) as unknown as TransformStream<Uint8Array, Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytesToLatin1(merged);
  } catch {
    return null;
  }
}

async function tryDecompressStream(bytes: Uint8Array): Promise<string | null> {
  const standard = await decompressWithFormat(bytes, "deflate");
  if (standard !== null) return standard;
  return decompressWithFormat(bytes, "deflate-raw");
}

/**
 * Extracts readable text from PDF bytes directly in the browser using Web Streams
 * (`DecompressionStream` for `/FlateDecode`) and PDF text operator / `ToUnicode` decoding.
 */
export async function extractTextFromPdfBytes(pdfBytes: Uint8Array): Promise<string> {
  const rawLatin1 = bytesToLatin1(pdfBytes);
  const cmap = new Map<string, string>();
  const streams: string[] = [];

  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)(?:\r?\n)?endstream/g;
  for (const match of rawLatin1.matchAll(streamRegex)) {
    const dict = match[1] ?? "";
    const bodyLatin1 = match[2] ?? "";
    const bodyBytes = latin1ToBytes(bodyLatin1);

    const decoded = /\/FlateDecode\b/.test(dict) ? await tryDecompressStream(bodyBytes) : bodyLatin1;
    if (!decoded) continue;

    if (decoded.includes("beginbfchar") || decoded.includes("beginbfrange")) {
      parseToUnicodeCmap(decoded, cmap);
    } else if (decoded.includes("BT") || /\b(?:Tj|TJ)\b/.test(decoded)) {
      streams.push(decoded);
    }
  }

  if (streams.length === 0 && rawLatin1.includes("BT")) {
    streams.push(rawLatin1);
  }

  const lines: string[] = [];
  for (const st of streams) {
    lines.push(...extractTextOperators(st, cmap));
  }

  return lines
    .join("\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanOptionText(raw: string): { text: string; markedCorrect: boolean } {
  let text = raw.trim();
  let markedCorrect = false;

  if (/\((?:correct|ans(?:wer)?)\)\s*$/i.test(text) || /\[(?:correct|ans(?:wer)?)\]\s*$/i.test(text)) {
    markedCorrect = true;
    text = text.replace(/\s*(?:\((?:correct|ans(?:wer)?)\)|\[(?:correct|ans(?:wer)?)\])\s*$/i, "").trim();
  }
  if (/[✓✔]\s*$/.test(text) || /^\*\s+/.test(text) || /\s+\*$/.test(text)) {
    markedCorrect = true;
    text = text.replace(/^\*\s+/, "").replace(/\s*[✓✔*]+$/, "").trim();
  }

  return { text, markedCorrect };
}

function splitInlineOptions(line: string): Array<{ label: string; text: string }> | null {
  const normalized = line.trim();
  if (!normalized) return null;

  // Match markers like "(A) ...", "A) ...", "A. ...", "(a) ...", "Option A: ..."
  const markerRegex = /(?:^|\s)(?:Option\s+)?\(?([A-Da-d])\)?[.):]\s+/g;
  const matches = Array.from(normalized.matchAll(markerRegex));
  if (matches.length === 0) return null;

  // Require first marker to start near the beginning of the line (so normal prose like "A. Einstein" isn't split)
  if ((matches[0]?.index ?? 0) > 2) return null;

  // If there's only 1 marker, make sure lowercase "a. " isn't a stray sentence word unless uppercase or parenthesized/Option
  if (matches.length === 1) {
    const firstRaw = matches[0]![0]!.trim();
    const isUpperOrParen = /^\(?[A-D]\)|^[A-D][.:]|^Option/i.test(firstRaw) || /^\([a-d]\)/.test(firstRaw) || /^[a-d]\)/.test(firstRaw);
    if (!isUpperOrParen) return null;
  }

  const out: Array<{ label: string; text: string }> = [];
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i]!;
    const label = cur[1]!.toUpperCase();
    const contentStart = (cur.index ?? 0) + cur[0].length;
    const contentEnd = i + 1 < matches.length ? (matches[i + 1]!.index ?? normalized.length) : normalized.length;
    const text = normalized.slice(contentStart, contentEnd).trim();
    if (text) {
      out.push({ label, text });
    }
  }
  return out.length > 0 ? out : null;
}

function resolveAnswerIndex(rawAnswer: string, options: string[]): number | null {
  const trimmed = rawAnswer.trim();
  if (!trimmed) return null;

  const letterMatch = trimmed.match(/^\(?([A-Fa-f])\)?(?:[.):\s]|$)/);
  if (letterMatch) {
    const idx = letterMatch[1]!.toUpperCase().charCodeAt(0) - 65;
    if (idx >= 0 && idx < Math.max(options.length, 4)) {
      return Math.min(idx, Math.max(0, options.length - 1));
    }
  }

  const optionWordMatch = trimmed.match(/^Option\s*([A-F1-6])/i);
  if (optionWordMatch) {
    const token = optionWordMatch[1]!.toUpperCase();
    const idx = token >= "1" && token <= "6" ? Number(token) - 1 : token.charCodeAt(0) - 65;
    if (idx >= 0 && idx < Math.max(options.length, 4)) {
      return Math.min(idx, Math.max(0, options.length - 1));
    }
  }

  const numMatch = trimmed.match(/^([1-6])(?:[.):\s]|$)/);
  if (numMatch) {
    const idx = Number(numMatch[1]) - 1;
    if (idx >= 0 && idx < options.length) return idx;
  }

  const normalized = trimmed.toLowerCase();
  const exactIdx = options.findIndex((o) => o.trim().toLowerCase() === normalized);
  if (exactIdx >= 0) return exactIdx;

  const partialIdx = options.findIndex(
    (o) => o.trim().length > 1 && (normalized.includes(o.trim().toLowerCase()) || o.trim().toLowerCase().includes(normalized))
  );
  return partialIdx >= 0 ? partialIdx : null;
}

function normalizeTitleFromFilename(filename?: string): string | undefined {
  if (!filename) return undefined;
  const stem = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return stem ? stem.replace(/\b\w/g, (ch) => ch.toUpperCase()) : undefined;
}

function detectTopicFromText(text: string): ParsedMockTestImport["suggestedTopic"] {
  const sample = text.slice(0, 600).toLowerCase();
  if (/\baptitude|quantitative|probability|ratio|percentage|reasoning\b/.test(sample)) return "aptitude";
  if (/\bcoding|dsa|algorithm|linked list|binary tree|complexity|leetcode\b/.test(sample)) return "coding";
  if (/\btechnical|sql|dbms|operating system|networking|react|typescript|java\b/.test(sample)) return "technical";
  if (/\bverbal|grammar|synonym|antonym|comprehension\b/.test(sample)) return "verbal";
  if (/\bcompany|placement prep|tcs|infosys|accenture\b/.test(sample)) return "company_specific";
  return undefined;
}

interface WorkingQuestion {
  numberHint?: number;
  promptLines: string[];
  options: Array<{ label: string; text: string }>;
  correctIndex: number | null;
  pendingAnswerText: string | null;
  explanationLines: string[];
  mode: "prompt" | "options" | "explanation";
}

/**
 * Parses extracted question-paper text into structured MCQ questions, options,
 * correct answers (inline or bottom Answer Key), explanations, and test metadata.
 */
export function parseMockTestFromText(rawText: string, filename?: string): ParsedMockTestImport {
  const lines = rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^page\s+\d+(?:\s+of\s+\d+)?$/i.test(l));

  let suggestedTitle: string | undefined;
  let suggestedDurationMinutes: number | undefined;
  let suggestedPassScorePct: number | undefined;

  const workingQuestions: WorkingQuestion[] = [];
  const answerKeyByNumber = new Map<number, { answer: string; explanation?: string }>();
  let current: WorkingQuestion | null = null;
  let inAnswerKeySection = false;

  function finalizeCurrent() {
    if (!current) return;
    if (current.promptLines.length > 0 || current.options.length > 0) {
      workingQuestions.push(current);
    }
    current = null;
  }

  for (const line of lines) {
    // Bottom Answer Key heading
    if (/^(?:Answer\s*Key|Answers|Solutions)\s*:?$/i.test(line)) {
      finalizeCurrent();
      inAnswerKeySection = true;
      continue;
    }

    if (inAnswerKeySection) {
      const pairMatches = Array.from(
        line.matchAll(/(?:^|\s|[,;|])(?:Q(?:uestion)?\s*\.?\s*)?(\d+)\s*[-.):]\s*\(?([A-Fa-f1-6])\)?(?:\s*[-:(]\s*([^,;|]+))?/gi)
      );
      if (pairMatches.length > 0) {
        for (const pm of pairMatches) {
          const qNum = Number(pm[1]);
          const ans = pm[2]!;
          const exp = pm[3]?.trim();
          if (Number.isInteger(qNum) && qNum > 0) {
            answerKeyByNumber.set(qNum, { answer: ans, ...(exp ? { explanation: exp } : {}) });
          }
        }
        continue;
      }
      const singleExp = line.match(/^(?:Explanation|Solution|Reason)\s*[:.-]\s*(.+)$/i);
      if (singleExp && answerKeyByNumber.size > 0) {
        const lastKey = Array.from(answerKeyByNumber.keys()).pop()!;
        const prev = answerKeyByNumber.get(lastKey)!;
        answerKeyByNumber.set(lastKey, {
          ...prev,
          explanation: prev.explanation ? `${prev.explanation} ${singleExp[1]!.trim()}` : singleExp[1]!.trim(),
        });
        continue;
      }
    }

    // Top metadata before questions begin
    if (!current && workingQuestions.length === 0) {
      const titleMatch = line.match(/^(?:Test\s*Title|Title|Quiz|Assessment)\s*[:.-]\s*(.+)$/i);
      if (titleMatch) {
        suggestedTitle = titleMatch[1]!.trim();
        continue;
      }
      const durMatch = line.match(/^(?:Duration|Time(?:\s*Limit)?)\s*[:.-]\s*(\d+)\s*(?:min|mins|minutes)?/i);
      if (durMatch) {
        const mins = Number(durMatch[1]);
        if (mins >= 5 && mins <= 180) suggestedDurationMinutes = mins;
        continue;
      }
      const passMatch = line.match(/^(?:Pass(?:ing)?\s*(?:Score|Marks|Percentage)?)\s*[:.-]\s*(\d+)\s*%?/i);
      if (passMatch) {
        const pct = Number(passMatch[1]);
        if (pct >= 1 && pct <= 100) suggestedPassScorePct = pct;
        continue;
      }
    }

    // Question start: "1. ...", "1) ...", "Q1. ...", "Q.1 ...", "Question 1: ..."
    const qStartMatch = line.match(/^(?:(?:Question|Ques|Q)\s*\.?\s*(\d+)\s*[.):-]\s*|(\d+)\s*[.)]\s+)(.+)$/i);
    const shouldStartNewQuestion =
      Boolean(qStartMatch) &&
      (!current || current.options.length >= 2 || current.correctIndex !== null || /^Question|Ques|Q/i.test(line));

    if (shouldStartNewQuestion && qStartMatch) {
      finalizeCurrent();
      const qNum = Number(qStartMatch[1] ?? qStartMatch[2]);
      const rest = qStartMatch[3]!.trim();
      const inlineOpts = splitInlineOptions(rest);
      if (inlineOpts && current === null) {
        // Rare case where options appear immediately
        current = {
          numberHint: Number.isInteger(qNum) ? qNum : undefined,
          promptLines: [],
          options: inlineOpts,
          correctIndex: null,
          pendingAnswerText: null,
          explanationLines: [],
          mode: "options",
        };
      } else {
        // Check if prompt + inline options sit on the same line (e.g. "Q1. What is 2+2? A) 3 B) 4")
        const splitAtOpt = rest.match(/^(.*?\?)\s+(\(?[A-Da-d]\)[.):]?\s+.+|(?:[A-D][).]\s+.+))$/);
        if (splitAtOpt) {
          const maybeOpts = splitInlineOptions(splitAtOpt[2]!);
          current = {
            numberHint: Number.isInteger(qNum) ? qNum : undefined,
            promptLines: [splitAtOpt[1]!.trim()],
            options: maybeOpts ?? [],
            correctIndex: null,
            pendingAnswerText: null,
            explanationLines: [],
            mode: maybeOpts ? "options" : "prompt",
          };
        } else {
          current = {
            numberHint: Number.isInteger(qNum) ? qNum : undefined,
            promptLines: [rest],
            options: [],
            correctIndex: null,
            pendingAnswerText: null,
            explanationLines: [],
            mode: "prompt",
          };
        }
      }
      continue;
    }

    if (!current) {
      // Unlabeled header line before Question 1 can act as a fallback title
      if (!suggestedTitle && line.length >= 4 && line.length <= 90 && !/[.?]$/.test(line)) {
        suggestedTitle = line;
      }
      continue;
    }

    // Inline Answer line
    const ansMatch = line.match(/^(?:Correct\s*Answer|Correct\s*Option|Answer|Ans|Correct|Key)\s*[:.-]\s*(.+)$/i);
    if (ansMatch) {
      const answerContent = ansMatch[1]!.trim();
      // Support trailing explanation on same line: "Answer: B (Explanation: ...)" or "Answer: B - because ..."
      const withInlineExp = answerContent.match(/^(\(?[A-Fa-f1-6]\)?)\s*(?:[-–—|]|\((?:Explanation|Exp|Reason)\s*:)\s*(.+?)\)?$/i);
      if (withInlineExp) {
        current.pendingAnswerText = withInlineExp[1]!.trim();
        current.explanationLines.push(withInlineExp[2]!.trim());
      } else {
        current.pendingAnswerText = answerContent;
      }
      current.mode = "explanation";
      continue;
    }

    // Inline Explanation line
    const expMatch = line.match(/^(?:Explanation|Solution|Reason|Hint)\s*[:.-]\s*(.+)$/i);
    if (expMatch) {
      current.explanationLines.push(expMatch[1]!.trim());
      current.mode = "explanation";
      continue;
    }

    // Option lines
    const inlineOpts = splitInlineOptions(line);
    if (inlineOpts) {
      for (const opt of inlineOpts) {
        const cleaned = cleanOptionText(opt.text);
        const idx = current.options.length;
        current.options.push({ label: opt.label, text: cleaned.text });
        if (cleaned.markedCorrect && current.correctIndex === null) {
          current.correctIndex = idx;
        }
      }
      current.mode = "options";
      continue;
    }

    // Numbered sub-options 1)..4) when prompt is already captured and we haven't hit options/answer yet
    const numericOpt = line.match(/^([1-6])\)\s+(.+)$/);
    if (numericOpt && current.promptLines.length > 0 && current.mode !== "explanation") {
      const cleaned = cleanOptionText(numericOpt[2]!);
      const idx = current.options.length;
      current.options.push({ label: numericOpt[1]!, text: cleaned.text });
      if (cleaned.markedCorrect && current.correctIndex === null) {
        current.correctIndex = idx;
      }
      current.mode = "options";
      continue;
    }

    // Continuation lines
    if (current.mode === "explanation") {
      current.explanationLines.push(line);
    } else if (current.mode === "options" && current.options.length > 0) {
      const last = current.options[current.options.length - 1]!;
      const cleaned = cleanOptionText(line);
      last.text = `${last.text} ${cleaned.text}`.trim();
      if (cleaned.markedCorrect && current.correctIndex === null) {
        current.correctIndex = current.options.length - 1;
      }
    } else {
      current.promptLines.push(line);
    }
  }

  finalizeCurrent();

  const questions: ParsedQuestionDraft[] = [];
  for (let i = 0; i < workingQuestions.length; i++) {
    const wq = workingQuestions[i]!;
    const prompt = wq.promptLines.join("\n").trim();
    const optionTexts = wq.options.map((o) => o.text.trim()).filter(Boolean);
    if (!prompt || optionTexts.length < 2) continue;

    const paddedOptions = optionTexts.slice(0, 6);
    while (paddedOptions.length < 4) paddedOptions.push("");

    let correctIndex = wq.correctIndex;
    if (correctIndex === null && wq.pendingAnswerText) {
      correctIndex = resolveAnswerIndex(wq.pendingAnswerText, optionTexts);
    }
    const qNumber = wq.numberHint ?? i + 1;
    const keyEntry = answerKeyByNumber.get(qNumber);
    if (correctIndex === null && keyEntry) {
      correctIndex = resolveAnswerIndex(keyEntry.answer, optionTexts);
    }

    const explanationParts = [...wq.explanationLines];
    if (keyEntry?.explanation) explanationParts.push(keyEntry.explanation);

    questions.push({
      prompt,
      options: paddedOptions,
      correct_index:
        correctIndex !== null && correctIndex >= 0 && correctIndex < optionTexts.length ? correctIndex : 0,
      explanation: explanationParts.join(" ").trim(),
    });
  }

  return {
    suggestedTitle: suggestedTitle || normalizeTitleFromFilename(filename),
    suggestedTopic: detectTopicFromText(rawText),
    suggestedDurationMinutes,
    suggestedPassScorePct,
    questions,
  };
}
