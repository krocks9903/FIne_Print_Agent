# FinePrint Agent

An AI agent that reads an important document and tells you the specific ways it can cost you money.

**Team DNK** — Krish Shah, Nolan Stillwell, Diego Guatarasma  
CEN 4930 AI Agent Studio · Florida Gulf Coast University · Fall 2026  
Instructor: Dr. Vinod Kumar Ahuja

**Status:** Milestone 4 — the M3 evaluation suite runs end to end against the live model (`node scripts/eval-m4.mjs`); results for the M3 and M4 builds are in [eval/results/](eval/results/). Report: [docs/TeamProject7_M4.tex](docs/TeamProject7_M4.tex).

---

## The problem

People sign leases, service contracts, insurance and loan paperwork without reading past the first few pages. Clauses that cost money stay buried until the money is already gone.

Upload the PDF. Get a short ranked list of money-loss risks, each quoting the exact sentence and page. Not a summary — a grounded risk list.

## How a scan works

```
PDF upload ─► document_parse (MCP) ─► Extractor agent ─────────────────────────► Ranker agent ─► ranked findings
                                       1. chunk pages into the knowledge store       severity floors per risk type
                                       2. ReAct loop: document_search per query      plain-English rewrite
                                       3. model extracts findings with quotes        cannot add findings or edit quotes
                                       4. citation check drops unquoted findings
                                       └── HandoffPayload: findings + reasoning trace + dropped quotes
```

Every step emits a live event. The scan screen and **Mission Control** (`/mission-control`) show each agent working in real time.

## CHANGES (M3 → M4)

All made after the M3 submission (Oct 28). Effects are measured with the M3 evaluation suite on the live model (`gpt-oss-120b` on NRP), run on the M3 build and the M4 build on Nov 18. **M4 build: 8/10 cases pass (80%); M3 build: 6/10.** Every shown quote stayed grounded (174/174). Full numbers in [eval/results/SUMMARY.md](eval/results/SUMMARY.md); the submitted results file is [eval/results/m4/results.csv](eval/results/m4/results.csv).

| # | Change | Why | Measured effect |
|---|---|---|---|
| 1 | Citation check folds typographic look-alikes (U+2011 hyphen, en/em dashes, curly quotes) before matching (`validator.ts`) | M3 live run lost real HUD clauses typed with U+2011 | Replaying the 72 quotes the M3 build refused: 5 now kept (typography) |
| 2 | Page repair: a refused quote found verbatim on exactly one other page is kept there (`validator.ts`) | The model cited paragraph numbers 18, 19, 22 as pages of a 15-page lease | Same replay: 11 of 72 now kept, with the right page |
| 3 | Prompt: page = the `--- PAGE n ---` header; no `...` in quotes (`persona.ts`) | Same cause, fixed at the source | "Page missing" drops on HUD: 3 (M3 build) → 0 (both M4 runs) |
| 4 | Re-quote loop: refused findings go back to the model once with their page; answers face the same check (`persona.ts`, `extractor.ts`) | M3 next step | Round 1: 2 of 44 refused quotes recovered; final build 24 of 53 |
| 5 | Explanation guard: an explanation naming an amount the quote lacks is replaced (`validator.ts`) | Eval case 2: an invented $400 in an explanation reached the UI | Case 2 FAIL → PASS; fired 3 times on live output in the final run |
| 6 | `FINEPRINT_RETRIEVAL=retrieved`: send only matched pages ±1 (off by default) | M3 open question; eval case 10 | Eval case 10: 28% fewer tokens, recall 63% vs 60% with full pages |
| 7 | Re-quote states why each quote failed (e.g. "too long: 435 characters, limit 300") | Round 1: 51 of 62 remaining drops were real clauses over 300 characters | Re-quote recoveries 2/44 → 24/53; refused quotes 42 → 28 |
| 8 | Prompt names renewals that "continue for successive" periods, price/rent increases, liability caps | Round-1 misses on HUD and CUAD (measured on the same documents, so optimistic) | HUD auto-renewal now found; CUAD liability clauses 3/7 (one run, within run-to-run noise) |

Also new: `scripts/eval-m4.mjs` (runs all 10 cases; `--build` for a frozen build, `--reuse` to re-score), gold labels in `eval/gold/`, fixtures in `eval/fixtures/`, `eval/replay-drops.mjs`, `eval/summarize.mjs`, 12 regression tests in `tests/m4-improvements.test.ts`. `PROMPT_VERSION` is `m4.v1`. Commit `badfd30` (Nov 18, before this work) added the landing page, Google Calendar deadline events with an `.ics` fallback, and the results redesign; it does not touch the agent packages.

## CHANGES (M2 → M3)

- **Multi-agent:** the single extraction pass is now an **Extractor** agent and a **Ranker** agent joined by a typed `HandoffPayload` (`packages/shared`). The handoff fires once the Extractor's findings pass the citation check; the payload carries grounded findings, the reasoning trace, the proposed count and every dropped quote.
- **Reasoning pattern:** ReAct-style retrieval trace on the Extractor (`packages/agent/src/reasoning.ts`). Each step records thought → `document_search` action → observation (pages and pattern hits). The search queries are a fixed list today; the model does not choose them yet.
- **Knowledge layer:** pages are chunked into a local chunk store with a stipulation pattern library (`packages/agent/src/knowledge.ts`, `packages/mcp-document/src/retrieve.ts`), searchable through the new MCP tool `document_search`. Retrieval tags findings with `pattern_hits`; the model still reads every page (retrieval does not narrow the prompt yet).
- **Guardrails:** citation validator fails closed and its drops are reported live; the Ranker can only raise severity, never lower it, and cannot add findings or change quotes; PDF-only upload with a size cap; the prompt treats document text as data.
- **New risk type:** `payment_obligation` for expected amounts (rent, retainers, hourly rates), separate from trap clauses.
- **Live events + Mission Control:** per-scan event stream (`/api/scans/:id/events`) and a sanitized global feed that never contains document text.
- **Parsing:** `pdfjs-dist` instead of `pdf-parse`; letter-spaced headings are collapsed; unreadable (symbol-font) pages are detected and skipped.
- **Long documents:** the model reads 12,000-character parts, up to 4 at once, with an 8,000-token output budget. A part the model cannot read is reported with its page numbers instead of the scan claiming to be complete. On the 15-page HUD lease this took a scan from 13 minutes (most pages skipped) to 77 seconds.
- **Live-run evaluation:** `scripts/live-scan.mjs` runs PDFs through the real model and prints events, findings, drops, tokens and time. Results and the bugs they found are in [docs/m3-live-run.md](docs/m3-live-run.md).
- **Fixture mailbox MCP** (`packages/mcp-mailbox`) and inbox/calendar API routes for deadline demos — fixture data only, no Gmail OAuth.
- **Planned, not live:** pgvector embeddings (`supabase/migrations/20261026_m3_chunks.sql` is written but not applied), Supabase storage path, auth UI.
- `PROMPT_VERSION` is `m3.v3`; cached scans from older prompts are not reused.

## What is intentionally not implemented yet

- Legal advice or enforceability opinions
- Negotiation / redlining
- Gmail OAuth (fixture mailbox only)
- Embedding search (keyword retrieval is live; pgvector migration is written but unused)
- Background worker fleet (scans run in the web process)

## Repository map

See **[docs/architecture.md](docs/architecture.md)**, **[docs/m3-live-run.md](docs/m3-live-run.md)**, **[docs/m3-eval-plan.md](docs/m3-eval-plan.md)**, **[docs/m3-cost-analysis.md](docs/m3-cost-analysis.md)**, **[docs/user-testing-script.md](docs/user-testing-script.md)**.

```
apps/web/                 Next.js UI + API, Mission Control (Diego lane)
packages/shared/          Shared types / contracts, HandoffPayload (Nolan lane)
packages/mcp-document/    document_parse + document_search MCP server (Nolan lane)
packages/mcp-mailbox/     Fixture inbox / calendar MCP
packages/agent/           Extractor, Ranker, knowledge, reasoning, orchestrator, events (Krish lane)
supabase/migrations/      RLS schema + M3 chunks table (Diego lane)
scripts/                  live-scan.mjs: real-model evaluation runs
tests/                    M2 + M3 cases (Nolan lane)
docs/                     Architecture, eval, cost, user testing
```

## Setup (no cloud required)

```bash
git clone https://github.com/krocks9903/TeamProject7_M3.git
cd TeamProject7_M3
cp .env.example .env
npm install
npm test
npm run dev
```

Open http://localhost:3000. Default `MODEL_PROVIDER=mock` needs no API keys.

### NRP / Anthropic (live model)

```
MODEL_PROVIDER=nrp
NRP_BASE_URL=...
NRP_API_KEY=...
# optional: low | medium | high. "low" ran ~2.5x faster but found fewer clauses.
NRP_REASONING_EFFORT=
```

Ask GroupMe for endpoint values. Never commit `.env`.

To run real-model scans from the command line (after `npm run build`):

```bash
node scripts/live-scan.mjs apps/web/public/sample-lease.pdf
```

Each run uses a throwaway data directory, so it never hits the scan cache.

### Supabase (optional)

Apply `supabase/migrations/20260921_m2_init.sql` then `20261026_m3_chunks.sql`. Set `STORAGE_BACKEND=supabase` and keys. Until then the orchestrator uses `./data` (gitignored); knowledge chunks live under `./data/knowledge`.

## Known limitations

1. **Mock provider is keyword matching.** It exists for CI and offline work; real results need `MODEL_PROVIDER=nrp`.
2. **ReAct loop is scripted.** Retrieval queries are a fixed list, and retrieval does not yet narrow what the model reads.
3. **Ranker is rule-based.** It applies severity floors and plain-English templates; it does not call a model.
4. **Keyword retrieval misses paraphrases.** Embeddings are planned for M4.
5. **Recall on long documents.** HUD lease recall is about 63% against an 80% target (M4 eval case 8). Clauses over 300 characters are still refused, and the model proposes some clauses in one run and not the next, so recall varies between runs.
6. **Speed depends on NRP.** Short documents took 30 seconds to 3 minutes in our runs and the 15-page HUD lease about 80 seconds, but the endpoint has been as slow as ~15 tokens a second and occasionally returns `503`.
7. **Knowledge store is one JSON file** with no locking — fine for demos, not for concurrent uploads.
8. **Scans run in the web process** — large PDFs can hit serverless timeouts on Vercel.
9. **Same file, cached result.** A re-uploaded file reuses its saved findings (keyed on file hash, model and prompt version), even if the extraction code changed since.
10. **No legal advice** — quotes only; citation validation fails closed on invented fees.
11. **Demo owner** — uses `DEMO_OWNER_ID` until the auth UI exists.
12. **Not built for B2B contracts.** On CUAD service contracts recall stays well under 70% per clause type (eval case 9); the M4 decision scopes the product to consumer leases.

## Stack

| Layer | Choice |
|---|---|
| Model | NRP `gpt-oss` (OpenAI-compatible); Anthropic fallback; `mock` for tests |
| Agents | Extractor (ReAct retrieval + extract + citation check) → Ranker |
| MCP | `document_parse`, `document_search`; fixture mailbox server |
| Front end | Next.js App Router, live scan events, Mission Control |
| Data | Local store default / Supabase Postgres + Storage (migrations written) |

## Milestones

| | Deliverable | Due |
|---|---|---|
| M1 | Team charter + problem discovery | Sep 2026 |
| M2 | Agent prototype v1 + market research | Sep 23, 2026 |
| M3 | Multi-agent system + cost analysis | Oct 28, 2026 |
| M4 | Evaluated + user-tested agent | Nov 18, 2026 |
| FP | Final pitch + live demo | Nov 23, 2026 |

## Contributing

Branch per topic off `main`. One other member reviews before merge. Commit history is graded — see [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).
