// Shared types for the Cite & Slay pipeline.

export interface ParsedReference {
  id: string; // "1", "2"… in list order
  raw: string; // the reference exactly as written
  label?: string; // the marker used in text, e.g. "3" for [3]
  authors: string[]; // surnames, best effort
  year?: number;
  title?: string;
  venue?: string;
  doi?: string;
}

export interface Claim {
  id: string;
  sentence: string; // the sentence that carries the citation
  start: number; // char offset into the body text
  end: number;
  refIds: string[]; // references this sentence cites
  marker: string; // the citation marker as written, e.g. "[2]" or "(Lee, 2019)"
}

export interface ParsedDocument {
  body: string;
  references: ParsedReference[];
  claims: Claim[];
  style: "numeric" | "author-year" | "unknown";
}

export interface ScholarWork {
  id: string; // OpenAlex id or DOI
  title: string;
  authors: string[]; // full display names
  year?: number;
  venue?: string;
  doi?: string;
  abstract?: string;
  citedBy?: number;
  url?: string;
  source: "openalex" | "crossref" | "semanticscholar";
}

export type ExistenceVerdict = "verified" | "mismatch" | "not_found";

export interface FieldIssue {
  field: "title" | "authors" | "year" | "venue" | "doi";
  written: string;
  actual: string;
}

export interface ResolveResult {
  refId: string;
  verdict: ExistenceVerdict;
  confidence: number; // 0..1 match score of the best candidate
  match?: ScholarWork;
  issues: FieldIssue[];
  note: string;
}

export type SupportVerdict =
  | "supports"
  | "partial"
  | "unrelated"
  | "contradicts"
  | "unverifiable";

export interface SupportResult {
  claimId: string;
  refId: string;
  verdict: SupportVerdict;
  evidence?: string; // the passage of the abstract that the judgement rests on
  reason: string;
  judge: "llm" | "heuristic";
}

export interface Suggestion {
  claimId: string;
  works: (ScholarWork & { why: string })[];
}

export type StreamEvent =
  | { type: "parsed"; doc: ParsedDocument }
  | { type: "resolved"; result: ResolveResult }
  | { type: "support"; result: SupportResult }
  | { type: "suggestions"; result: Suggestion }
  | { type: "status"; message: string }
  | { type: "done"; ms: number; aiMode: "llm" | "heuristic" }
  | { type: "error"; message: string };
