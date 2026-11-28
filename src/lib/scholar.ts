// Clients for the open scholarly indexes: OpenAlex (primary) and Crossref (fallback).
// Both are free. OpenAlex gives each IP a small daily budget without a key, so an
// optional OPENALEX_API_KEY raises it; Crossref needs no key at all.

import type { ScholarWork } from "./types";

const UA = "cite-and-slay/1.0 (+https://github.com/shineyrbl-byte/cite-and-slay)";
const TIMEOUT_MS = 9000;

const cache = new Map<string, { at: number; value: unknown }>();
const CACHE_TTL = 1000 * 60 * 60;

async function getJson<T>(url: string): Promise<T | null> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value as T;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: ctrl.signal });
    if (res.status === 404) {
      cache.set(url, { at: Date.now(), value: null });
      return null;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const value = (await res.json()) as T;
    cache.set(url, { at: Date.now(), value });
    if (cache.size > 2000) cache.delete(cache.keys().next().value as string);
    return value;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- OpenAlex ----------

interface OAWork {
  id: string;
  display_name?: string;
  title?: string;
  publication_year?: number;
  doi?: string;
  cited_by_count?: number;
  authorships?: { author?: { display_name?: string } }[];
  primary_location?: { source?: { display_name?: string } | null; landing_page_url?: string | null } | null;
  abstract_inverted_index?: Record<string, number[]> | null;
}

const OA_SELECT =
  "id,display_name,publication_year,doi,cited_by_count,authorships,primary_location,abstract_inverted_index";

function oaUrl(path: string, params: Record<string, string> = {}): string {
  const u = new URL(`https://api.openalex.org/${path}`);
  u.searchParams.set("select", OA_SELECT);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (process.env.OPENALEX_API_KEY) u.searchParams.set("api_key", process.env.OPENALEX_API_KEY);
  return u.toString();
}

export function rebuildAbstract(inv?: Record<string, number[]> | null): string | undefined {
  if (!inv) return undefined;
  const words: string[] = [];
  for (const [w, positions] of Object.entries(inv)) for (const p of positions) words[p] = w;
  const s = words.filter(Boolean).join(" ").trim();
  return s || undefined;
}

function fromOA(w: OAWork): ScholarWork {
  const doi = w.doi?.replace(/^https?:\/\/doi\.org\//i, "").toLowerCase();
  return {
    id: w.id,
    title: (w.display_name ?? w.title ?? "").trim(),
    authors: (w.authorships ?? []).map((a) => a.author?.display_name ?? "").filter(Boolean),
    year: w.publication_year,
    venue: w.primary_location?.source?.display_name ?? undefined,
    doi,
    abstract: rebuildAbstract(w.abstract_inverted_index),
    citedBy: w.cited_by_count,
    url: doi ? `https://doi.org/${doi}` : w.primary_location?.landing_page_url ?? w.id,
    source: "openalex",
  };
}

async function openAlexByDoi(doi: string): Promise<ScholarWork | null> {
  const w = await getJson<OAWork>(oaUrl(`works/doi:${encodeURIComponent(doi)}`));
  return w ? fromOA(w) : null;
}

async function openAlexSearch(query: string, perPage = 6, extraFilter?: string): Promise<ScholarWork[]> {
  const params: Record<string, string> = { search: query.slice(0, 300), per_page: String(perPage) };
  if (extraFilter) params.filter = extraFilter;
  const r = await getJson<{ results: OAWork[] }>(oaUrl("works", params));
  return (r?.results ?? []).map(fromOA);
}

// ---------- Crossref ----------

interface CRItem {
  DOI: string;
  title?: string[];
  author?: { given?: string; family?: string; name?: string }[];
  issued?: { "date-parts"?: number[][] };
  "container-title"?: string[];
  abstract?: string;
  "is-referenced-by-count"?: number;
  URL?: string;
}

function fromCR(i: CRItem): ScholarWork {
  return {
    id: `doi:${i.DOI.toLowerCase()}`,
    title: (i.title?.[0] ?? "").trim(),
    authors: (i.author ?? []).map((a) => a.name ?? [a.given, a.family].filter(Boolean).join(" ")).filter(Boolean),
    year: i.issued?.["date-parts"]?.[0]?.[0] ?? undefined,
    venue: i["container-title"]?.[0],
    doi: i.DOI.toLowerCase(),
    abstract: i.abstract?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    citedBy: i["is-referenced-by-count"],
    url: `https://doi.org/${i.DOI}`,
    source: "crossref",
  };
}

async function crossrefByDoi(doi: string): Promise<ScholarWork | null> {
  const r = await getJson<{ message: CRItem }>(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  return r ? fromCR(r.message) : null;
}

async function crossrefSearch(query: string, rows = 6): Promise<ScholarWork[]> {
  const u = new URL("https://api.crossref.org/works");
  u.searchParams.set("query.bibliographic", query.slice(0, 300));
  u.searchParams.set("rows", String(rows));
  u.searchParams.set("select", "DOI,title,author,issued,container-title,abstract,is-referenced-by-count,URL");
  const r = await getJson<{ message: { items: CRItem[] } }>(u.toString());
  return (r?.message.items ?? []).map(fromCR);
}

// ---------- Public API: OpenAlex first, Crossref when OpenAlex fails ----------

export async function lookupDoi(doi: string): Promise<ScholarWork | null> {
  try {
    const w = await openAlexByDoi(doi);
    if (w) return w;
  } catch {
    /* fall through to Crossref */
  }
  try {
    return await crossrefByDoi(doi);
  } catch {
    return null;
  }
}

export async function searchWorks(query: string, n = 6): Promise<ScholarWork[]> {
  let oa: ScholarWork[] = [];
  try {
    oa = await openAlexSearch(query, n);
  } catch {
    /* budget exhausted or down */
  }
  if (oa.length) return oa;
  try {
    return await crossrefSearch(query, n);
  } catch {
    return [];
  }
}

/** Search for works that might support a claim; prefer well-cited works with abstracts. */
export async function searchForClaim(claim: string, n = 8): Promise<ScholarWork[]> {
  try {
    const r = await openAlexSearch(claim, n, "has_abstract:true");
    if (r.length) return r;
  } catch {
    /* fall back */
  }
  try {
    return (await crossrefSearch(claim, n)).filter((w) => w.title);
  } catch {
    return [];
  }
}

/** If a matched work has no abstract (common with Crossref), try to get one from OpenAlex. */
export async function enrichAbstract(w: ScholarWork): Promise<ScholarWork> {
  if (w.abstract || !w.doi || w.source === "openalex") return w;
  try {
    const oa = await openAlexByDoi(w.doi);
    if (oa?.abstract) return { ...w, abstract: oa.abstract };
  } catch {
    /* keep as is */
  }
  return w;
}
