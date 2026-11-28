// Small text-similarity helpers used for matching references to real works.

const STOP = new Set(
  "a an the of and or in on for to with by from at as is are be using via into its their this that toward towards".split(" ")
);

export function normalize(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/<[^>]+>/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokens(s: string, dropStop = true): string[] {
  return normalize(s)
    .split(" ")
    .filter((t) => t && (!dropStop || !STOP.has(t)));
}

function bigrams(s: string): Map<string, number> {
  const n = normalize(s).replace(/\s/g, "");
  const m = new Map<string, number>();
  for (let i = 0; i < n.length - 1; i++) {
    const b = n.slice(i, i + 2);
    m.set(b, (m.get(b) ?? 0) + 1);
  }
  return m;
}

/** Sørensen–Dice on character bigrams: robust to small typos and punctuation. */
export function dice(a: string, b: string): number {
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  let total = 0;
  for (const v of A.values()) total += v;
  for (const v of B.values()) total += v;
  for (const [k, v] of A) inter += Math.min(v, B.get(k) ?? 0);
  return total === 0 ? 0 : (2 * inter) / total;
}

/** Title similarity: max of bigram Dice and token containment (handles subtitles). */
export function titleSimilarity(written: string, actual: string): number {
  const d = dice(written, actual);
  const wt = new Set(tokens(written));
  const at = new Set(tokens(actual));
  if (!wt.size || !at.size) return d;
  let inter = 0;
  for (const t of wt) if (at.has(t)) inter++;
  // Containment of the shorter in the longer, so "Attention is all you need" ~ same title + subtitle.
  const contain = inter / Math.min(wt.size, at.size);
  const jaccard = inter / (wt.size + at.size - inter);
  return Math.max(d, 0.6 * contain + 0.4 * jaccard);
}

export function surname(fullName: string): string {
  const parts = normalize(fullName).split(" ").filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

/** Fraction of written surnames that appear among the real authors. */
export function authorOverlap(writtenSurnames: string[], actualNames: string[]): number {
  if (!writtenSurnames.length || !actualNames.length) return 0;
  const actual = actualNames.map((n) => normalize(n));
  let hit = 0;
  for (const w of writtenSurnames) {
    const s = normalize(w);
    if (s && actual.some((a) => sameSurname(s, a))) hit++;
  }
  return hit / writtenSurnames.length;
}

// Words that appear in almost every abstract and say nothing about the topic.
const GENERIC = new Set(
  "study studies found find finds showed shows show research results result evidence large small high higher low lower less more most many much also after before during between among which while than those these other such have been were was will would could should can may might into over under about across within without because however although therefore thus whether often lead leads increase increased decrease reduced improve improves effect effects role significant significantly longitudinal recent scored using based paper data analysis review people years year time times new first known well".split(" ")
);

/** Keyword overlap between a claim and a passage, for the no-LLM fallback judge. */
export function keywordOverlap(claim: string, passage: string): { score: number; shared: string[] } {
  const c = [...new Set(tokens(claim))].filter((t) => t.length > 3 && !/^\d+$/.test(t) && !GENERIC.has(t));
  const p = new Set(tokens(passage).map(stem));
  const shared = c.filter((t) => p.has(stem(t)));
  return { score: c.length ? shared.length / c.length : 0, shared };
}

export function stem(t: string): string {
  return t.replace(/(ations?|ings?|ed|es|s|ly|ment|ity)$/, "");
}

/** Surname matches a full name, tolerating index typos/OCR ("Wahlstrom" ~ "Wahistrom"). */
export function sameSurname(writtenSurname: string, fullName: string): boolean {
  const s = normalize(writtenSurname);
  const a = normalize(fullName);
  if (!s || !a) return false;
  if (a.split(" ").includes(s) || a.endsWith(s)) return true;
  const last = a.split(" ").pop() ?? "";
  return s.length >= 5 && dice(s, last) >= 0.75;
}

export function isGeneric(t: string): boolean {
  return GENERIC.has(t);
}
