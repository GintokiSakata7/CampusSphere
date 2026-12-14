import { inflateRawSync, inflateSync } from "node:zlib";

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
    // Try 4-hex-digit (2-byte) codes first if divisible by 4, else 2-hex-digit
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

  // UTF-16BE BOM check (FEFF)
  if (clean.startsWith("FEFF") && clean.length % 4 === 0) {
    let out = "";
    for (let i = 4; i < clean.length; i += 4) {
      out += String.fromCharCode(Number.parseInt(clean.slice(i, i + 4), 16));
    }
    return out;
  }

  // Fallback ASCII/Latin-1 bytes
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
    // Match TJ arrays `[ ... ] TJ` or single `( ... ) Tj` or `< ... > Tj`
    const ops = block.matchAll(
      /\[((?:[^[\]]|\([^)]*\)|<[0-9a-fA-F\s]*>)*)\]\s*TJ|\(((?:\\.|[^\\()])*)\)\s*(?:Tj|'|")|<([0-9a-fA-F\s]+)>\s*(?:Tj|'|")|\bT\*\b|\b(?:Td|TD)\b/g
    );
    for (const m of ops) {
      if (m[1] !== undefined) {
        // TJ array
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

function tryDecompress(bytes: Uint8Array): string | null {
  try {
    return inflateSync(bytes).toString("latin1");
  } catch {
    try {
      return inflateRawSync(bytes).toString("latin1");
    } catch {
      return null;
    }
  }
}

/**
 * Extracts readable text from a PDF buffer in pure TypeScript + `node:zlib`
 * (compatible with Node 22 and Cloudflare Workers `nodejs_compat`).
 * Handles uncompressed streams, `/FlateDecode` streams, and `ToUnicode` CMaps.
 */
export function extractTextFromPdfBytes(pdfBytes: Uint8Array): string {
  const rawLatin1 = Buffer.from(pdfBytes).toString("latin1");
  const cmap = new Map<string, string>();
  const streams: string[] = [];

  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)endstream/g;
  for (const match of rawLatin1.matchAll(streamRegex)) {
    const dict = match[1] ?? "";
    const bodyLatin1 = (match[2] ?? "").replace(/[\r\n]+$/, "");
    const bodyBytes = Buffer.from(bodyLatin1, "latin1");

    const decoded = /\/FlateDecode\b/.test(dict) ? tryDecompress(bodyBytes) : bodyLatin1;
    if (!decoded) continue;

    if (decoded.includes("beginbfchar") || decoded.includes("beginbfrange")) {
      parseToUnicodeCmap(decoded, cmap);
    } else if (decoded.includes("BT") || /\b(?:Tj|TJ)\b/.test(decoded)) {
      streams.push(decoded);
    }
  }

  // Fallback for PDFs without explicit stream dictionary pairs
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
