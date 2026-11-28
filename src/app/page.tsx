"use client";

import { useMemo, useRef, useState } from "react";
import type { ParsedDocument, ResolveResult, StreamEvent, Suggestion, SupportResult, SupportVerdict } from "@/lib/types";
import { SAMPLES } from "@/lib/samples";
import { claimTone, healthScore, headline, pairTone, type Tone } from "@/lib/score";
import { correctedBibliography } from "@/lib/format";

const REF_LABEL: Record<ResolveResult["verdict"], [string, Tone]> = {
  verified: ["Real & correct", "ok"],
  mismatch: ["Real, details wrong", "warn"],
  not_found: ["Not found: likely fake", "bad"],
};
const SUPPORT_LABEL: Record<SupportVerdict, [string, Tone]> = {
  supports: ["Backs the claim", "ok"],
  partial: ["Partly / overclaimed", "warn"],
  unrelated: ["Doesn't back the claim", "bad"],
  contradicts: ["Contradicts the claim", "bad"],
  unverifiable: ["Can't check (no abstract)", "neutral"],
};

export default function Home() {
  const [text, setText] = useState("");
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [doc, setDoc] = useState<ParsedDocument | null>(null);
  const [resolved, setResolved] = useState<Record<string, ResolveResult>>({});
  const [supports, setSupports] = useState<SupportResult[]>([]);
  const [suggestions, setSuggestions] = useState<Record<string, Suggestion>>({});
  const [done, setDone] = useState<{ ms: number; aiMode: "llm" | "heuristic" } | null>(null);
  const [active, setActive] = useState<{ claim?: string; ref?: string }>({});
  const [fmt, setFmt] = useState<"apa" | "bibtex">("apa");
  const [copied, setCopied] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);

  async function check() {
    if (running) return;
    setRunning(true);
    setError("");
    setDoc(null);
    setResolved({});
    setSupports([]);
    setSuggestions({});
    setDone(null);
    setActive({});
    setStatus("Reading your references…");
    setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    try {
      const res = await fetch("/api/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? `Request failed (${res.status})`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) if (line.trim()) handle(JSON.parse(line) as StreamEvent);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setRunning(false);
      setStatus("");
    }
  }

  function handle(e: StreamEvent) {
    switch (e.type) {
      case "parsed":
        setDoc(e.doc);
        break;
      case "resolved":
        setResolved((r) => ({ ...r, [e.result.refId]: e.result }));
        break;
      case "support":
        setSupports((s) => [...s, e.result]);
        break;
      case "suggestions":
        setSuggestions((s) => ({ ...s, [e.result.claimId]: e.result }));
        break;
      case "status":
        setStatus(e.message);
        break;
      case "done":
        setDone({ ms: e.ms, aiMode: e.aiMode });
        break;
      case "error":
        setError(e.message);
        break;
    }
  }

  const resolvedList = useMemo(() => Object.values(resolved), [resolved]);
  const score = useMemo(() => healthScore(resolvedList, supports), [resolvedList, supports]);
  const counts = useMemo(
    () => ({
      verified: resolvedList.filter((r) => r.verdict === "verified").length,
      mismatch: resolvedList.filter((r) => r.verdict === "mismatch").length,
      fake: resolvedList.filter((r) => r.verdict === "not_found").length,
      backed: supports.filter((s) => s.verdict === "supports").length,
      weak: supports.filter((s) => s.verdict === "partial").length,
      unbacked: supports.filter((s) => s.verdict === "unrelated" || s.verdict === "contradicts").length,
    }),
    [resolvedList, supports]
  );

  function focusRef(refId: string, claimId?: string) {
    setActive({ ref: refId, claim: claimId });
    document.getElementById(`ref-${refId}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function focusClaim(claimId: string) {
    setActive((a) => ({ ...a, claim: claimId }));
    document.getElementById(`claim-${claimId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const bibliography = useMemo(
    () => (doc && done ? correctedBibliography(doc.references, resolved, fmt) : ""),
    [doc, done, resolved, fmt]
  );

  return (
    <>
      <div className="wrap">
        <header className="top">
          <a className="logo" href="#">
            Cite <span className="amp">&amp;</span> Slay
          </a>
          <nav>
            <a href="#how">How it works</a>
            <a href="https://github.com/shineyrbl-byte/cite-and-slay" target="_blank" rel="noreferrer">
              GitHub
            </a>
          </nav>
        </header>

        <section className="hero">
          <h1>
            Catch fake citations <em>before</em> your professor does.
          </h1>
          <p>
            AI writes references that look perfect and don&apos;t exist. Paste an essay or a chatbot answer, and Cite &amp; Slay
            checks every source against 250M+ real papers, reads what each one actually says, and hands you real replacements.
          </p>
          <div className="steps">
            <span className="chip"><b>1</b> Does it exist?</span>
            <span className="chip"><b>2</b> Are the details right?</span>
            <span className="chip"><b>3</b> Does it back the claim?</span>
            <span className="chip"><b>4</b> What to cite instead</span>
          </div>
        </section>

        <section className="card input-card" aria-label="Your text">
          <label htmlFor="text" className="panel-sub" style={{ display: "block" }}>
            Paste text with in-text citations ([1] or (Author, 2020)) and a References list at the end.
          </label>
          <textarea
            id="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"Sleep helps memory consolidation [1]…\n\nReferences\n[1] Walker, M. P., & Stickgold, R. (2004). Sleep-dependent learning and memory consolidation. Neuron, 44(1), 121-133."}
            spellCheck={false}
          />
          <div className="input-row">
            <div className="samples">
              Try a sample:
              {SAMPLES.map((s) => (
                <button key={s.name} className="ghost" onClick={() => setText(s.text)} type="button">
                  {s.name}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span className="counter">{text.length.toLocaleString()} / 30,000</span>
              <button className="primary" onClick={check} disabled={running || text.trim().length < 20} type="button">
                {running ? "Checking…" : "Check my citations"}
              </button>
            </div>
          </div>
        </section>

        <div ref={resultsRef} style={{ scrollMarginTop: 12 }}>
          {status && (
            <p className="status" role="status">
              <span className="spinner" aria-hidden /> {status}
            </p>
          )}
          {error && <div className="error" role="alert">{error}</div>}

          {doc && doc.references.length > 0 && (
            <>
              <Summary score={score} counts={counts} done={done} total={doc.references.length} claims={doc.claims.length} />

              <div className="results">
                <section className="card doc" aria-label="Your text, annotated">
                  <h2 className="panel-title">Your text</h2>
                  <p className="panel-sub">
                    {doc.claims.length} cited sentence{doc.claims.length === 1 ? "" : "s"} found ({doc.style} style). Click one to see
                    its sources.
                  </p>
                  <AnnotatedBody doc={doc} resolved={resolved} supports={supports} active={active.claim} onClick={(c, r) => focusRef(r, c)} />
                  <div className="legend">
                    <span><i style={{ background: "var(--ok)" }} /> backed by a real source</span>
                    <span><i style={{ background: "var(--warn)" }} /> overclaimed or details wrong</span>
                    <span><i style={{ background: "var(--bad)" }} /> fake or unrelated source</span>
                  </div>
                </section>

                <section aria-label="References">
                  <h2 className="panel-title">References</h2>
                  <p className="panel-sub">Each source, checked against OpenAlex and Crossref.</p>
                  <div className="refs">
                    {doc.references.map((ref) => {
                      const r = resolved[ref.id];
                      const claims = doc.claims.filter((c) => c.refIds.includes(ref.id));
                      return (
                        <article key={ref.id} id={`ref-${ref.id}`} className={`card ref ${active.ref === ref.id ? "active" : ""}`}>
                          <div className="ref-head">
                            <span className="ref-num">REF {ref.label ? `[${ref.label}]` : ref.id}</span>
                            {r ? (
                              <span className={`pill ${REF_LABEL[r.verdict][1]}`}>
                                <span className="dot" /> {REF_LABEL[r.verdict][0]}
                              </span>
                            ) : (
                              <span className="pill neutral">Looking up…</span>
                            )}
                          </div>
                          <p className="ref-raw">{ref.raw}</p>
                          {!r && <div className="skeleton" style={{ width: "70%" }} />}
                          {r && <p className="ref-note">{r.note}</p>}
                          {r && r.issues.length > 0 && (
                            <div className="diff">
                              {r.issues.map((i) => (
                                <div key={i.field} className="diff-row">
                                  <span className="f">{i.field}</span>
                                  <span>
                                    <del>{i.written}</del> → <ins>{i.actual}</ins>
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                          {r?.match && (
                            <div className="real">
                              <a href={r.match.url} target="_blank" rel="noreferrer">
                                {r.match.title} ↗
                              </a>
                              <div className="meta">
                                {r.match.authors.slice(0, 3).join(", ")}
                                {r.match.authors.length > 3 ? " et al." : ""} · {r.match.year ?? "n.d."}
                                {r.match.venue ? ` · ${r.match.venue}` : ""}
                                {typeof r.match.citedBy === "number" ? ` · cited ${r.match.citedBy.toLocaleString()}×` : ""}
                              </div>
                            </div>
                          )}
                          {claims.map((c) => {
                            const s = supports.find((x) => x.claimId === c.id && x.refId === ref.id);
                            const sug = suggestions[c.id];
                            const tone = pairTone(r, s);
                            return (
                              <div key={c.id} className="claim">
                                <p className="claim-text" onClick={() => focusClaim(c.id)} title="Show in text">
                                  “{c.sentence}”
                                </p>
                                {r?.verdict === "not_found" ? (
                                  <span className="pill bad"><span className="dot" /> Cites a source that doesn&apos;t exist</span>
                                ) : s ? (
                                  <>
                                    <span className={`pill ${SUPPORT_LABEL[s.verdict][1]}`}>
                                      <span className="dot" /> {SUPPORT_LABEL[s.verdict][0]}
                                    </span>
                                    <p className="reason">{s.reason}</p>
                                    {s.evidence && (
                                      <blockquote className="evidence">
                                        “{s.evidence}”<cite>Quoted from the paper&apos;s abstract{s.judge === "llm" ? ", verified word-for-word" : ""}</cite>
                                      </blockquote>
                                    )}
                                  </>
                                ) : r ? (
                                  <div className="skeleton" style={{ width: "50%" }} />
                                ) : null}
                                {tone === "bad" && sug && (
                                  <div className="suggest">
                                    <h4>{sug.works.length ? "Real sources you could cite instead" : "No good replacement found. Consider rewording or cutting this claim."}</h4>
                                    {sug.works.length > 0 && (
                                      <ol>
                                        {sug.works.map((w) => (
                                          <li key={w.id}>
                                            <a href={w.url} target="_blank" rel="noreferrer">{w.title}</a> ({w.year ?? "n.d."})
                                            <span className="why">{w.why}</span>
                                          </li>
                                        ))}
                                      </ol>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </article>
                      );
                    })}
                  </div>

                  {done && (
                    <div className="card export" style={{ marginTop: 14 }}>
                      <div className="export-row">
                        <h2 className="panel-title" style={{ margin: 0 }}>Corrected reference list</h2>
                        <button
                          className="small-btn"
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(bibliography).then(() => {
                              setCopied(true);
                              setTimeout(() => setCopied(false), 1500);
                            });
                          }}
                        >
                          {copied ? "Copied ✓" : "Copy"}
                        </button>
                      </div>
                      <div className="tabs" role="tablist">
                        {(["apa", "bibtex"] as const).map((f) => (
                          <button key={f} role="tab" aria-selected={fmt === f} className="tab" onClick={() => setFmt(f)} type="button">
                            {f === "apa" ? "APA 7" : "BibTeX"}
                          </button>
                        ))}
                      </div>
                      <p className="panel-sub">Rebuilt from the real paper&apos;s metadata. Fake entries are marked for removal.</p>
                      <pre>{bibliography}</pre>
                    </div>
                  )}
                </section>
              </div>
            </>
          )}
        </div>

        <section id="how" className="how">
          {[
            ["01", "Parse", "Finds your reference list and every in-text citation, numeric or author-year, and links each sentence to its sources."],
            ["02", "Verify", "Looks each reference up in OpenAlex and Crossref by DOI and title. Flags fakes, wrong years and authors, and real DOIs stuck on fake papers."],
            ["03", "Read", "An AI reads each real paper's abstract and judges whether it backs your sentence. Its quotes are checked word-for-word, so it can't invent evidence."],
            ["04", "Fix", "For claims with bad sources, it searches for real, well-cited papers that support them and rebuilds a clean bibliography."],
          ].map(([n, h, p]) => (
            <div key={n} className="card">
              <span className="n">{n}</span>
              <h3>{h}</h3>
              <p>{p}</p>
            </div>
          ))}
        </section>
      </div>
      <footer>
        <div className="wrap">
          <p>Cite &amp; Slay is a checking aid, not a final verdict: always open the source yourself before you cite it.</p>
          <p>Your text is processed to check it and never stored. Paper data from OpenAlex and Crossref. Built for SLAY HACKS 2026.</p>
        </div>
      </footer>
    </>
  );
}

function Summary({
  score,
  counts,
  done,
  total,
  claims,
}: {
  score: number | null;
  counts: { verified: number; mismatch: number; fake: number; backed: number; weak: number; unbacked: number };
  done: { ms: number; aiMode: "llm" | "heuristic" } | null;
  total: number;
  claims: number;
}) {
  const pct = score ?? 0;
  const tone = score === null ? "var(--muted)" : pct >= 80 ? "var(--ok)" : pct >= 55 ? "var(--warn)" : "var(--bad)";
  const C = 2 * Math.PI * 56;
  return (
    <section className="card summary" aria-label="Summary">
      <div className="gauge" aria-label={`Citation health ${score ?? "pending"} out of 100`}>
        <svg width="132" height="132" viewBox="0 0 132 132" aria-hidden>
          <circle cx="66" cy="66" r="56" fill="none" stroke="var(--line)" strokeWidth="12" />
          <circle
            cx="66" cy="66" r="56" fill="none" stroke={tone} strokeWidth="12" strokeLinecap="round"
            strokeDasharray={C} strokeDashoffset={C * (1 - pct / 100)}
            style={{ transition: "stroke-dashoffset 0.6s ease" }}
          />
        </svg>
        <div className="num">
          <div>
            <strong>{score ?? "…"}</strong>
            <span>health</span>
          </div>
        </div>
      </div>
      <div>
        <p className="verdict-line">{done ? headline(score, counts.fake, counts.mismatch + counts.weak) : "Checking your sources…"}</p>
        <div className="tally">
          <span className="pill ok"><span className="dot" /> {counts.verified} real &amp; correct</span>
          <span className="pill warn"><span className="dot" /> {counts.mismatch} wrong details</span>
          <span className="pill bad"><span className="dot" /> {counts.fake} not found</span>
          <span className="pill info">{counts.backed}/{counts.backed + counts.weak + counts.unbacked || claims} claims backed</span>
        </div>
        <p className="mode">
          {total} references · {claims} cited sentences
          {done &&
            ` · ${(done.ms / 1000).toFixed(1)}s · ${done.aiMode === "llm" ? "AI judge: reads abstracts, quotes verified" : "Keyword mode (no AI key configured)"}`}
        </p>
      </div>
    </section>
  );
}

function AnnotatedBody({
  doc,
  resolved,
  supports,
  active,
  onClick,
}: {
  doc: ParsedDocument;
  resolved: Record<string, ResolveResult>;
  supports: SupportResult[];
  active?: string;
  onClick: (claimId: string, refId: string) => void;
}) {
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const c of doc.claims) {
    if (c.start < pos) continue;
    parts.push(doc.body.slice(pos, c.start));
    const tone = claimTone(c, resolved, supports);
    const pending = c.refIds.some((id) => !resolved[id]);
    parts.push(
      <mark
        key={c.id}
        id={`claim-${c.id}`}
        className={`mark ${pending ? "neutral" : tone} ${active === c.id ? "active" : ""}`}
        tabIndex={0}
        role="button"
        onClick={() => onClick(c.id, c.refIds[0])}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onClick(c.id, c.refIds[0])}
      >
        {doc.body.slice(c.start, c.end)}
      </mark>
    );
    pos = c.end;
  }
  parts.push(doc.body.slice(pos));
  return <div className="doc-body">{parts}</div>;
}
