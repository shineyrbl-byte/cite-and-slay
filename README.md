# 📚💅 Cite & Slay

![Cite & Slay: catch fake citations before your professor does](docs/banner.png)

**Catch fake citations before your professor does.**

AI chatbots write references that look perfect and don't exist. Students lose marks for them, and lawyers have been sanctioned for filing them in court. Cite & Slay takes an essay or a chatbot answer and checks every citation in four steps:

| | Question | How |
|---|---|---|
| 1 | **Does it exist?** | Looks up each reference by DOI and title in OpenAlex, Semantic Scholar and Crossref (250M+ works) |
| 2 | **Are the details right?** | Compares title, authors, year and DOI with the real record and shows a written → real diff |
| 3 | **Does it back the claim?** | An LLM reads the real paper's abstract and judges *supports / partial / unrelated / contradicts*. Its evidence quote is checked word for word against the abstract |
| 4 | **What should I cite instead?** | Searches for real, well-cited papers that back the claim, and rebuilds a corrected APA or BibTeX reference list |

| | |
|---|---|
| 🌐 **Live app** | https://cite-and-slay.vercel.app |
| 🎬 **Demo video** | https://youtu.be/Y8ooMUsoou4 |
| 🏆 **Hackathon** | [SLAY HACKS 2026](https://slayy-hacks.devpost.com/), submitted ✅ |

**Try it in 10 seconds:** open the live app, click **"AI-written essay on sleep"**, then **Check my citations**.

## Screenshots

| | |
|---|---|
| ![Results overview](docs/screenshots/2-results-overview.png) | ![Wrong year and fake DOI](docs/screenshots/3-wrong-year-and-fake-doi.png) |
| **Health score + annotated text**: every sentence coloured by its weakest source | **Field diffs**: wrong year, and a real DOI attached to a paper that doesn't exist |
| ![Misattribution and replacement](docs/screenshots/4-misattribution-and-replacement.png) | ![Overclaim with verified quote](docs/screenshots/6-overclaim-with-verified-quote.png) |
| **Misattribution**: a real paper cited for something it never says, with real replacements | **Overclaiming**: "every vision task" marked partial, with a word-for-word verified quote |

## What it catches

- **Invented papers**: no such work in any index
- **Real DOI, fake paper**: a real DOI attached to a title that doesn't exist (a classic hallucination pattern)
- **Wrong details**: real paper, wrong year, authors or DOI
- **Misattribution**: a real paper cited for something it never says ("Attention Is All You Need" cited for a claim about the immune system)
- **Overclaiming**: the paper found a correlation in mice and the essay says it causes the effect in people (needs the LLM judge)

## Responsible AI by design

- **Facts come from databases, not the model.** Whether a paper exists, and its metadata, comes only from OpenAlex, Semantic Scholar and Crossref. The LLM never decides whether a paper exists.
- **No invented evidence.** The judge may only use the abstract and must quote it. Every quote is checked against the abstract, and any quote that isn't really there is thrown out and the user is told.
- **Honest uncertainty.** If there's no abstract, the result is *Can't check*, not a guess. A later reprint is never blamed on the writer as a "wrong year".
- **Works without AI.** With no API key, a transparent keyword-overlap judge takes over and the UI says so.
- **Private.** Text is processed in memory and never stored.

## Architecture

```
text ──► parse.ts ──► references + cited sentences (deterministic, unit-tested)
              │
              ▼
        resolve.ts ──► scholar.ts ──► OpenAlex ║ Semantic Scholar ║ Crossref (parallel, cached)
              │          verified / mismatch / not_found + field diffs
              ▼
        support.ts ──► llm.ts (Gemini / Groq, JSON mode, temp 0) ──► quote verification
              │
              ▼
        suggest.ts ──► claim search + LLM rerank ──► replacement papers
              │
              ▼
  /api/check streams NDJSON events ──► React UI updates live
```

- `src/lib/parse.ts`: reference-list detection; APA, IEEE, MLA and loose formats; numeric (`[1-3]`) and author-year (`(Lee et al., 2019; Wong, 2021)`, `Lee (2019)`) citations
- `src/lib/resolve.ts`: candidate scoring (title Dice + token containment, author overlap with typo tolerance, year) and the DOI cross-check
- `src/lib/support.ts`: batched LLM judge with verbatim-quote verification and a heuristic fallback
- `src/lib/format.ts`: APA 7 and BibTeX output built from the real metadata
- `tests/`: 22 Vitest tests

## Run it

```bash
npm install
cp .env.example .env.local   # add a free Gemini key (optional but recommended)
npm run dev                  # http://localhost:3000
npm test
```

| Variable | Needed? | Where to get it (free) |
|---|---|---|
| `GEMINI_API_KEY` | Recommended: turns on the AI judge | https://aistudio.google.com/apikey |
| `GROQ_API_KEY` | Alternative to Gemini | https://console.groq.com/keys |
| `OPENALEX_API_KEY` | Recommended: avoids shared-IP rate limits | https://openalex.org/settings/api |
| `S2_API_KEY` | Optional | https://www.semanticscholar.org/product/api |

Deploys to Vercel as-is (`/api/check` runs as a Node function with a 60s limit).

## Limits

It checks abstracts, not full texts, so a claim backed only by a paper's body may show as *partial* or *can't check*. Books, web pages and very new or obscure work may not be indexed. Treat it as a checking aid and open the source yourself before you cite it.

## Built with

Next.js 15 · React 19 · TypeScript · Vercel · Google Gemini · OpenAlex · Semantic Scholar · Crossref · Vitest

---

Built for **SLAY HACKS 2026** by [@shineyrbl-byte](https://github.com/shineyrbl-byte). It's a checking aid, not a final verdict: always open the source yourself before you cite it.
