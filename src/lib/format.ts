// Build a corrected bibliography from the real metadata of matched works.
import type { ParsedReference, ResolveResult, ScholarWork } from "./types";

function splitName(full: string): { given: string; family: string } {
  const parts = full.trim().split(/\s+/);
  const family = parts.pop() ?? "";
  return { given: parts.join(" "), family };
}

function initials(given: string): string {
  return given
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((g) => g[0].toUpperCase() + ".")
    .join(" ");
}

export function apa(w: ScholarWork): string {
  const names = w.authors.map(splitName).map((n) => `${n.family}, ${initials(n.given)}`.replace(/, $/, ""));
  let authors = "";
  if (names.length === 1) authors = names[0];
  else if (names.length <= 20) authors = names.slice(0, -1).join(", ") + ", & " + names[names.length - 1];
  else authors = names.slice(0, 19).join(", ") + ", … " + names[names.length - 1];
  const title = w.title.replace(/\.$/, "");
  const parts = [`${authors || "Anonymous"} (${w.year ?? "n.d."}).`, `${title}.`];
  if (w.venue) parts.push(`${w.venue}.`);
  if (w.doi) parts.push(`https://doi.org/${w.doi}`);
  return parts.join(" ");
}

export function bibtexKey(w: ScholarWork): string {
  const fam = splitName(w.authors[0] ?? "anon").family.toLowerCase().replace(/[^a-z]/g, "") || "anon";
  const word = (w.title.toLowerCase().match(/[a-z]{4,}/g) ?? ["work"]).find((t) => !["with", "from", "that", "this"].includes(t)) ?? "work";
  return `${fam}${w.year ?? ""}${word}`;
}

export function bibtex(w: ScholarWork): string {
  const esc = (s: string) => s.replace(/([{}])/g, "\\$1");
  const fields: [string, string | undefined][] = [
    ["title", `{${esc(w.title)}}`],
    ["author", w.authors.map((a) => { const n = splitName(a); return `${n.family}, ${n.given}`; }).join(" and ")],
    ["year", w.year ? String(w.year) : undefined],
    ["journal", w.venue],
    ["doi", w.doi],
  ];
  const body = fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n");
  return `@article{${bibtexKey(w)},\n${body}\n}`;
}

export function correctedBibliography(
  refs: ParsedReference[],
  resolved: Record<string, ResolveResult>,
  fmt: "apa" | "bibtex"
): string {
  const lines: string[] = [];
  for (const r of refs) {
    const res = resolved[r.id];
    const label = r.label ? `[${r.label}] ` : "";
    if (res?.match && res.verdict !== "not_found") {
      lines.push(fmt === "apa" ? `${label}${apa(res.match)}` : bibtex(res.match));
    } else {
      const note = `REMOVED, no such work found: ${r.raw}`;
      lines.push(fmt === "apa" ? `${label}[${note}]` : `% ${note}`);
    }
  }
  return lines.join(fmt === "apa" ? "\n" : "\n\n");
}
