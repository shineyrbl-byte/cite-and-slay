// Deterministic parsing: split a document into body + reference list, parse each
// reference into fields, find in-text citations and link them to references.
// No AI here on purpose: the parse must be predictable and testable.

import type { Claim, ParsedDocument, ParsedReference } from "./types";

const REF_HEADING =
  /^\s*(?:#+\s*)?(references|reference list|bibliography|works cited|sources|citations|literature cited)\s*:?\s*$/im;

const DOI_RE = /\b(10\.\d{4,9}\/[^\s"<>]+?)(?=[.,;)\]]?(?:\s|$))/i;
const YEAR_RE = /\b(1[89]\d{2}|20\d{2})[a-z]?\b/;

/** Split text into body and reference block. */
export function splitReferences(text: string): { body: string; refBlock: string } {
  const normalized = text.replace(/\r\n?/g, "\n");
  const m = REF_HEADING.exec(normalized);
  if (m) {
    return {
      body: normalized.slice(0, m.index).trim(),
      refBlock: normalized.slice(m.index + m[0].length).trim(),
    };
  }
  // No heading: take the trailing run of lines that look like references.
  const lines = normalized.split("\n");
  let i = lines.length - 1;
  while (i >= 0 && (lines[i].trim() === "" || looksLikeReference(lines[i]))) i--;
  const tail = lines.slice(i + 1).filter((l) => l.trim());
  if (tail.length >= 1) {
    return { body: lines.slice(0, i + 1).join("\n").trim(), refBlock: tail.join("\n") };
  }
  return { body: normalized.trim(), refBlock: "" };
}

function looksLikeReference(line: string): boolean {
  const l = line.trim();
  if (!l) return false;
  if (/^\[\d+\]/.test(l) || /^\d{1,3}[.)]\s/.test(l)) return YEAR_RE.test(l) || DOI_RE.test(l);
  // "Surname, A. (2020)." style
  return /^[A-Z][\p{L}'’-]+,\s+(?:[A-Z]\.\s?)+.*\(\d{4}[a-z]?\)/u.test(l);
}

/** Break the reference block into individual entries. */
export function splitEntries(refBlock: string): { label?: string; raw: string }[] {
  if (!refBlock.trim()) return [];
  const lines = refBlock.split("\n").map((l) => l.trim());
  const entries: { label?: string; raw: string }[] = [];
  const startRe = /^(?:\[(\d+)\]|(\d{1,3})[.)])\s+/;
  const numbered = lines.filter((l) => startRe.test(l)).length;

  if (numbered >= 1) {
    for (const line of lines) {
      if (!line) continue;
      const m = startRe.exec(line);
      if (m) entries.push({ label: m[1] ?? m[2], raw: line.slice(m[0].length).trim() });
      else if (entries.length) entries[entries.length - 1].raw += " " + line;
    }
    return entries;
  }
  // Un-numbered: blank lines separate entries if present, otherwise one per line.
  const hasBlank = /\n\s*\n/.test(refBlock);
  const chunks = hasBlank ? refBlock.split(/\n\s*\n/) : lines;
  for (const c of chunks) {
    const raw = c.replace(/^[-*•]\s+/, "").replace(/\s+/g, " ").trim();
    if (raw) entries.push({ raw });
  }
  return entries;
}

/** Pull fields out of one reference string. Handles APA, MLA, IEEE and loose formats. */
export function parseReference(raw: string, id: string, label?: string): ParsedReference {
  const ref: ParsedReference = { id, raw, label, authors: [] };

  const doi = DOI_RE.exec(raw);
  if (doi) ref.doi = doi[1].replace(/[.,;]+$/, "").toLowerCase();
  const clean = raw.replace(/https?:\/\/(dx\.)?doi\.org\/\S+/gi, "").replace(/doi:\s*\S+/gi, "").trim();

  // Year: prefer "(2020)" then any plausible year.
  const paren = /\((1[89]\d{2}|20\d{2})[a-z]?(?:,[^)]*)?\)/.exec(clean);
  const anyYear = YEAR_RE.exec(clean);
  if (paren) ref.year = Number(paren[1]);
  else if (anyYear) ref.year = Number(anyYear[1]);

  // Title: quoted title wins (IEEE / MLA).
  const quoted = /["“]([^"”]{8,})["”]/.exec(clean);
  if (quoted) {
    ref.title = quoted[1].replace(/[,.]\s*$/, "").trim();
    ref.authors = extractSurnames(clean.slice(0, quoted.index));
    const after = clean.slice(quoted.index + quoted[0].length);
    ref.venue = firstSegment(after.replace(/^[\s,.]*(in\s+)?/i, ""));
    return ref;
  }

  // APA: Authors (Year). Title. Venue, vol(issue), pages.
  if (paren) {
    ref.authors = extractSurnames(clean.slice(0, paren.index));
    const after = clean.slice(paren.index + paren[0].length).replace(/^[\s.]+/, "");
    const segs = splitSentences(after);
    ref.title = segs[0];
    if (segs[1]) ref.venue = firstSegment(segs[1]);
    return ref;
  }

  // Loose: "Authors. Title. Venue, Year."
  const segs = splitSentences(clean);
  if (segs.length >= 2) {
    ref.authors = extractSurnames(segs[0]);
    ref.title = segs[1];
    if (segs[2]) ref.venue = firstSegment(segs[2]);
  } else {
    ref.title = clean;
  }
  return ref;
}

/** Split on ". " while keeping initials like "J. R." and "et al." together. */
function splitSentences(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  const tokens = s.split(/(\.\s+|\?\s+|!\s+)/);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^[.?!]\s+$/.test(t)) {
      const lastWord = cur.trim().split(/\s+/).pop() ?? "";
      const rest = tokens.slice(i + 1).join("");
      // An initial only glues when more author names follow ("J. R. Smith,", "A. Lee and")
      const isInitial =
        (/^[A-Z]$/.test(lastWord) && /^(?:[A-Z]\.|[A-Z][\p{L}'’-]+(?:,|\s+(?:and|&)\s+[A-Z]|\.))/u.test(rest)) ||
        /^(al|vol|no|pp|ed|eds|Jr|Dr|St|Inc|Proc)$/i.test(lastWord);
      if (isInitial) {
        cur += t;
        continue;
      }
      if (t.startsWith("?") || t.startsWith("!")) cur += t.trim();
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    } else {
      cur += t;
    }
  }
  if (cur.trim()) out.push(cur.trim().replace(/\.$/, ""));
  return out.filter(Boolean);
}

function firstSegment(s: string): string | undefined {
  const v = s.split(/,|\.\s|\d+\(|\bvol\b/i)[0]?.trim().replace(/\.$/, "");
  return v && v.length > 1 ? v : undefined;
}

/** Best-effort surname extraction from an author string. */
export function extractSurnames(authorPart: string): string[] {
  const s = authorPart
    .replace(/\bet al\.?/gi, "")
    .replace(/\band\b|&/gi, ",")
    .replace(/[“"]/g, "")
    .trim()
    .replace(/[.,\s]+$/, "");
  if (!s) return [];
  const parts = s.split(/,|;/).map((p) => p.trim()).filter(Boolean);
  const names: string[] = [];
  for (const p of parts) {
    // Skip pure initials ("A.", "J. R.")
    if (/^(?:[A-Z]\.?\s?-?)+$/.test(p)) continue;
    const words = p.split(/\s+/).filter((w) => !/^[A-Z]\.?$/.test(w) && !/^[A-Z]\.[A-Z]\.?$/.test(w));
    if (!words.length) continue;
    // "Surname, A." -> words = [Surname]; "Alice Smith" -> take last word; "A. Smith" -> Smith
    names.push(words[words.length - 1].replace(/[^\p{L}'’-]/gu, ""));
  }
  return names.filter((n) => n.length > 1);
}

/** Split body into sentences with offsets (abbreviation-aware scanner). */
const ABBREV = /\b(?:al|e\.g|i\.e|etc|vs|cf|Fig|fig|Dr|Mr|Mrs|Ms|Prof|No|vol|pp|approx)\.$/;
export function sentencesWithOffsets(body: string): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = [];
  let start = 0;
  const push = (end: number) => {
    const raw = body.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    if (text) out.push({ text, start: start + lead, end: start + lead + text.length });
    start = end;
  };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "\n" && (body[i + 1] === "\n" || /^\s*([-*•]|\d+[.)])\s/.test(body.slice(i + 1, i + 6)))) {
      push(i + 1);
      continue;
    }
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    if (ch === "." && /\d/.test(body[i - 1] ?? "") && /\d/.test(body[i + 1] ?? "")) continue; // 3.5
    let j = i + 1;
    // A citation right after the period belongs to this sentence: "... done. [2]"
    const trail = /^\s*\[[\d,\s–-]+\]/.exec(body.slice(j));
    if (trail) j += trail[0].length;
    const next = body.slice(j);
    if (next.length && !/^\s+["“(\[]?[A-Z0-9]/.test(next) && !/^\s*$/.test(next)) continue;
    if (ch === "." && ABBREV.test(body.slice(Math.max(0, i - 6), i + 1))) continue;
    if (ch === "." && /\b[A-Z]\.$/.test(body.slice(Math.max(0, i - 2), i + 1)) && /^\s+[A-Z][a-z]/.test(next) === false) continue;
    push(j);
  }
  push(body.length);
  return out;
}

const NUMERIC_CITE = /\[(\d+(?:\s*[-–,]\s*\d+)*)\]/g;
const AUTHOR_YEAR_PAREN = /\(([^()]*?\b(?:1[89]\d{2}|20\d{2})[a-z]?[^()]*?)\)/g;
const AUTHOR_YEAR_NARRATIVE =
  /\b([A-Z][\p{L}'’-]+)(?:\s+(?:et al\.|and|&)\s*(?:[A-Z][\p{L}'’-]+)?)?\s*\((1[89]\d{2}|20\d{2})[a-z]?\)/gu;

function expandNumeric(spec: string): string[] {
  const out: string[] = [];
  for (const part of spec.split(",")) {
    const [a, b] = part.split(/[-–]/).map((x) => parseInt(x.trim(), 10));
    if (!isNaN(a) && !isNaN(b) && b >= a && b - a < 50) for (let i = a; i <= b; i++) out.push(String(i));
    else if (!isNaN(a)) out.push(String(a));
  }
  return out;
}

function matchAuthorYear(refs: ParsedReference[], surname: string, year: number): ParsedReference | undefined {
  const s = surname.toLowerCase();
  return (
    refs.find((r) => r.year === year && r.authors[0]?.toLowerCase() === s) ??
    refs.find((r) => r.year === year && r.authors.some((a) => a.toLowerCase() === s)) ??
    refs.find((r) => r.year === year && r.raw.toLowerCase().includes(s))
  );
}

/** Find citation markers in each body sentence and link them to references. */
export function findClaims(body: string, refs: ParsedReference[]): { claims: Claim[]; style: ParsedDocument["style"] } {
  const sentences = sentencesWithOffsets(body);
  const claims: Claim[] = [];
  let numericHits = 0;
  let ayHits = 0;
  const byLabel = new Map(refs.map((r) => [r.label ?? r.id, r]));

  for (const s of sentences) {
    const ids = new Set<string>();
    const markers: string[] = [];

    for (const m of s.text.matchAll(NUMERIC_CITE)) {
      const linked = expandNumeric(m[1]).map((n) => byLabel.get(n)?.id).filter(Boolean) as string[];
      if (linked.length) {
        numericHits++;
        markers.push(m[0]);
        linked.forEach((x) => ids.add(x));
      }
    }

    for (const m of s.text.matchAll(AUTHOR_YEAR_PAREN)) {
      let any = false;
      for (const chunk of m[1].split(";")) {
        const y = YEAR_RE.exec(chunk);
        const name = /([A-Z][\p{L}'’-]+)/u.exec(chunk.replace(/\b(e\.g\.|see|cf\.)\s*/gi, ""));
        if (!y || !name) continue;
        const ref = matchAuthorYear(refs, name[1], Number(y[1]));
        if (ref) {
          ids.add(ref.id);
          any = true;
        }
      }
      if (any) {
        ayHits++;
        markers.push(m[0]);
      }
    }

    for (const m of s.text.matchAll(AUTHOR_YEAR_NARRATIVE)) {
      const ref = matchAuthorYear(refs, m[1], Number(m[2]));
      if (ref && !ids.has(ref.id)) {
        ayHits++;
        ids.add(ref.id);
        markers.push(m[0]);
      }
    }

    if (ids.size) {
      claims.push({
        id: `c${claims.length + 1}`,
        sentence: s.text,
        start: s.start,
        end: s.end,
        refIds: [...ids],
        marker: markers.join(" "),
      });
    }
  }

  const style = numericHits > ayHits ? "numeric" : ayHits > 0 ? "author-year" : "unknown";
  return { claims, style };
}

export function parseDocument(text: string): ParsedDocument {
  const { body, refBlock } = splitReferences(text);
  const references = splitEntries(refBlock).map((e, i) => parseReference(e.raw, String(i + 1), e.label));
  const { claims, style } = findClaims(body, references);
  return { body, references, claims, style };
}
