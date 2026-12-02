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
PDF upload ─► document_parse ─► Extractor agent ──────────────────────────────────► Ranker agent ─► ranked findings
              (MCP server,       1. chunk pages into the knowledge store            own model calls, in parallel batches:
               stdio, one        2. ReAct: the model plans searches, up to 3        - critic: does each explanation
               per scan)            rounds; document_search through MCP               match its quote? rewrite only if not
                                 3. model reads the pages retrieval matched ±1      - may raise severity, sets order
                                    (6+ page documents) and extracts quotes         code limits: no new findings,
                                 4. citation check drops unquoted findings ──┐      quotes frozen, never lowers severity
                                 5. re-quote pass for refused quotes         └─► the Ranker starts on the verified
                                 └── HandoffPayload: findings + reasoning trace     findings while step 5 runs; re-quoted
                                     + dropped quotes                               findings join after the same check
```

Every step emits a live event. The progress screen follows them over Server-Sent Events, and **Mission Control** (`/mission-control`) shows each agent working in real time.

## CHANGES (final integration — ownership, reminders, redaction, Nov 30)

Merged onto `main` for the Final deliverable (see also [docs/TeamProject7_Final_completion.md](docs/TeamProject7_Final_completion.md)):

- **Scan ownership (Diego):** signed `fineprint_session` cookie; owner checks on scan/detail/events/file/report. Requires `SCAN_SESSION_SECRET` (≥32 chars) in `.env`.
- **Mailbox reminders + PII redaction (Nolan, ported by Krish onto six-page UI):** FinePrint inbox reminders after Google/`.ics` picks; redaction keeps rent/fees; reminder timing + rent Yes/No asks; Contract Review black-box locate handles pdf.js-split phones/SSNs.
- **Real email (Diego + LAN fix):** Resend path, schedule/dispatch APIs, reminder worker. Works in `next dev` (any host) when `RESEND_*` + `FINEPRINT_ENABLE_DUE_EMAILS=true` are set — see `.env.example` and [docs/real-email-delivery.md](docs/real-email-delivery.md).
- **Final report PDF:** [docs/TeamProject7_Final_complete.pdf](docs/TeamProject7_Final_complete.pdf) (base report + completion pass). Screen-recording **script** is ready ([docs/screen-recording-script.md](docs/screen-recording-script.md)); hosted video URL still needed on the cover.

## CHANGES (interface consolidation and analysis speed, Nov 28)

Full write-up with every measurement: [docs/ui-performance-report.md](docs/ui-performance-report.md). `PROMPT_VERSION` is `m4.v3` (Ranker output format); `PIPELINE_VERSION` is `2026-11-28.1`.

**Interface.** Seven overlapping result pages became six: **Overview** (was Overview + Summary), **Contract Review** (was Clauses + Document + Sources: the original PDF rendered in the browser with pdf.js, verified quotes highlighted at their real position, a searchable list of findings, and the selected finding's Potential Impact and Suggested Actions), **Finances** (was Costs & Fees: a statement in seven categories, quoted vs calculated amounts, totals only where sound), **Timeline** (was Key Terms: dated deadlines, calendar vs business days, confirm missing dates, Google Calendar / `.ics` export kept), plus two new tools: **Scenario Lab** (early termination, late payment, returned payment, missed renewal and late move-out, including charges stated per hour, day or week; all plain arithmetic on verified clauses) and **Compare Contracts** (a second PDF through the same pipeline; differences from verified quotes; a missing clause is checked against the other document's text before it is reported). The app keeps its existing visual design: a new one was tried during this work and dropped after review, and the new pages use the existing styles. The AI disclaimer appears on the upload screen, every analysis page, the PDF report and an About this analysis dialog; explanations are labelled AI-generated, quotes verified, numbers quoted / calculated / your input. Analyses are addressable by URL (`/?scan=<id>&view=review`).

**PDF report.** **Download as PDF** builds a paginated report on the server (`/api/scans/:id/report`, pdfkit, fonts vendored in `apps/web/assets/fonts` under their open licenses, no model calls): executive brief, financial exposure, timeline and responsibilities, questions and recommended actions, and an evidence register of exact quotations with page and clause citations, ending with the AI disclaimer. Sections with nothing to show are left out. Every figure is labelled quoted, calculated (with its arithmetic), conditional or unknown; the document's text stays on the server. Headers, footers and page numbers repeat on every page, table rows never split, and the text is selectable. Ctrl+P still prints the page layout.

**Progress.** The upload request used to wait for the whole scan, so the progress screen never moved. It now returns at once (`?async=1`) and the screen follows the scan's own events over Server-Sent Events through four real stages.

**Speed** (interleaved old/new runs on the live model, median of 2 each, `scripts/bench-pipeline.mjs`):

| Document | Old | New | |
|---|---:|---:|---:|
| Sample lease, 3 pages | 57.0 s | 39.6 s | −30% |
| HUD lease, 15 pages | 139.8 s | 89.3 s | −36% |
| CUAD hosting agreement, 30 pages | 108.7 s | 75.0 s | −31% |
| Same file again (cache hit) | 0.56–1.09 s | 0.02–0.05 s | |

The Ranker's single call was 50–57% of scan time. It now returns rewrites only for explanations its critic rejects, reviews findings in parallel batches (each finding's review is independent), and starts on the findings that passed the citation check while the re-quote pass runs. Every code-enforced guard is unchanged. Cost: more model calls (e.g. 8 → 11–12 on the HUD lease) and 6–8% more tokens on medium and long documents; `FINEPRINT_RANKER_BATCH=100` turns batching off. The content-hash cache now also keys on the owner and the analysis configuration, and a hit reuses stored pages instead of parsing again.

**Accuracy** (the 10-case suite on the live model, two runs per build, `eval/results/baseline-ui*/` and `eval/results/after-ui*/`): 7/10 → 8/10 cases passed in each run; HUD lease recall 63% and 58% → 74% and 79%; CUAD recall 48% and 60% → 64% and 68%; every shown quote verified in all four runs. Extraction is the same code in both builds and the Ranker cannot add or remove findings, so the recall differences are run-to-run variance; the point is that accuracy did not drop. The extra pass is case 10 (retrieval ablation), whose recall comparison also varies between runs.

Tests: 194, all passing (32 for the interface logic in [tests/ui-redesign.test.ts](tests/ui-redesign.test.ts), 10 for the pipeline in [tests/perf-pipeline.test.ts](tests/perf-pipeline.test.ts), 16 for the PDF report in [tests/report.test.ts](tests/report.test.ts)).

## CHANGES (after the M3 feedback, Nov 28)

Made in response to the instructor's M3 comments. Tests: [tests/feedback-fixes.test.ts](tests/feedback-fixes.test.ts) (15 tests); the suite is 136 tests, all passing. `PROMPT_VERSION` is `m4.v2`.

| # | Comment | Change | Files |
|---|---|---|---|
| F1 | The agent imported `document_parse` instead of calling the MCP server | Each scan starts the `fineprint-document` MCP server as a child process and calls `document_parse` (PDF bytes as base64) and `document_search` through an MCP client over stdio. A failed start shows a warning event before falling back to in-process calls; `FINEPRINT_MCP=inprocess` skips the server on purpose | `packages/agent/src/documentTools.ts`, `orchestrator.ts`, `packages/mcp-document/src/server.ts` |
| F2 | The Ranker is rule-based and makes no model call | The Ranker makes its own model call: a critic check of each explanation against its quote, rewrites, severity raises and the order. Code refuses rewrites that add an amount, ignores invented ids, never lowers severity or raises a scheduled payment, and keeps the per-type floors. Rules run only for the mock or an unusable reply | `packages/agent/src/ranker.ts` |
| F3 | The ReAct queries are a fixed script | The model writes each thought and chooses up to 4 `document_search` queries per round from the outline and earlier results, for up to 3 rounds (1 on documents under 6 pages). Code skips rewordings of earlier queries. The fixed list runs only for the mock or an unusable reply | `packages/agent/src/reasoning.ts` |
| F4 | Retrieval does not change what the model reads | Default `FINEPRINT_RETRIEVAL=retrieved`: documents of 6+ pages send only the pages retrieval matched ±1 (the mode eval case 10 measured). Every extraction prompt carries retrieval notes (clause types and queries per page, no document text). `FINEPRINT_RETRIEVAL=full` restores full pages | `reasoning.ts`, `persona.ts`, `extractor.ts` |
| F5 | No live failure in the screen recording | Recording script built around a real failure: the citation check refusing a quote, then the re-quote pass; the image-only PDF as backup | [docs/screen-recording-script.md](docs/screen-recording-script.md) |
| F6 | Evaluation plan, cost model, sustainability | Chapter 7 method named and justified; two failure modes stated as gaps in the suite; maintenance hours costed; viability assessment | [docs/TeamProject7_M3.tex](docs/TeamProject7_M3.tex), [docs/m3-eval-plan.md](docs/m3-eval-plan.md), [docs/m3-cost-analysis.md](docs/m3-cost-analysis.md) |

`scripts/eval-m4.mjs` now awaits the Ranker, records which Ranker, planner and document tools each scan used, and for case 10 compares the build's default page selection with the other mode.

**Measured on the 10-case suite** (NRP `gpt-oss`, Nov 28, [eval/results/feedback-run1/results.csv](eval/results/feedback-run1/results.csv)):

- **Pass rate:** 8/10, the same as the M4 build.
- **Recall:** HUD lease 74% (M4: 63%, target 80%) and CUAD 62% (M4: 57%). Both gains are within run-to-run variance.
- **Precision:** 136/136 shown quotes verified.
- **New components:** every scan used the model planner, the model Ranker and the MCP server. The Ranker's critic flagged 27 explanations and rewrote 31.
- **Case 10:** recall 68% with retrieved pages and with full pages; 17% fewer tokens.
- **Cost:** tokens per page 1,599 → 1,644.

The run's own metric shows `mcp_scans 13/14`. That is a runner bug, since fixed: the image-only PDF connected to the MCP server and then failed as expected.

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
- **Parsing:** `pdfjs-dist` instead of `pdf-parse`; letter-spaced headings are collapsed; filled-in form values are put back into their blanks (`placeFormFieldText`); unreadable (symbol-font) and scanned pages are read with local OCR (`tesseract.js`, English model in `node_modules`; `FINEPRINT_OCR=off` disables it), and pages OCR cannot read either are skipped and listed.
- **Long documents:** the model reads 12,000-character parts, up to 4 at once, with an 8,000-token output budget. A part the model cannot read is reported with its page numbers instead of the scan claiming to be complete. On the 15-page HUD lease this took a scan from 13 minutes (most pages skipped) to 77 seconds.
- **Live-run evaluation:** `scripts/live-scan.mjs` runs PDFs through the real model and prints events, findings, drops, tokens and time. Results and the bugs they found are in [docs/m3-live-run.md](docs/m3-live-run.md).
- **Fixture mailbox MCP** (`packages/mcp-mailbox`) and inbox/calendar API routes for deadline demos — fixture data only, no Gmail OAuth.
- **Planned, not live:** pgvector embeddings (`supabase/migrations/20261026_m3_chunks.sql` is written but not applied), Supabase storage path, auth UI.
- `PROMPT_VERSION` is `m3.v3`; cached scans from older prompts are not reused.

## What is intentionally not implemented yet

- Legal advice or enforceability opinions
- Negotiation / redlining
- Gmail OAuth (fixture mailbox only; FinePrint inbox + optional Resend when env is set)
- Embedding search (keyword retrieval is live; pgvector migration is written but unused)
- Background worker fleet (scans run in the web process; reminder worker is optional/local)
- Enforced 30-day document retention

## Repository map

See **[docs/ui-performance-report.md](docs/ui-performance-report.md)**, **[docs/architecture.md](docs/architecture.md)**, **[docs/m3-live-run.md](docs/m3-live-run.md)**, **[docs/m3-eval-plan.md](docs/m3-eval-plan.md)**, **[docs/m3-cost-analysis.md](docs/m3-cost-analysis.md)**, **[docs/user-testing-script.md](docs/user-testing-script.md)**.

```
apps/web/                 Next.js UI + API, Mission Control (Diego lane)
packages/shared/          Shared types / contracts, HandoffPayload (Nolan lane)
packages/mcp-document/    document_parse + document_search MCP server (Nolan lane)
packages/mcp-mailbox/     Fixture inbox / calendar MCP
packages/agent/           Extractor, Ranker, knowledge, reasoning, orchestrator, events (Krish lane)
supabase/migrations/      RLS schema + M3 chunks table (Diego lane)
scripts/                  live-scan.mjs, eval-m4.mjs, bench-pipeline.mjs: real-model evaluation and speed runs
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

Open http://localhost:3000. For offline use, set `MODEL_PROVIDER=mock` in the local environment.

Set `SCAN_SESSION_SECRET` in your local environment before uploading.
Generate a value with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`.
Keep the same value across restarts so existing browser sessions can still open their scans.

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
2. **Two more model calls per scan.** The search planner and the Ranker each call the model (sample lease: 2,845 → 6,632 tokens, about 20 seconds longer). The Ranker's critic has no measured accuracy yet: we count its rewrites, not whether they are right.
3. **Retrieval narrows only when searches leave pages unmatched.** Lease clauses are spread across the document, so on the 15-page HUD lease the matched pages ±1 covered all 15 pages in the Nov 28 run. The savings come from long business contracts (71 → 45 pages, 42 → 29). Documents under 6 pages are always read whole.
4. **Keyword retrieval misses paraphrases.** Embeddings are planned for M4.
5. **Recall on long documents.** HUD lease recall is about 63% against an 80% target (M4 eval case 8). Clauses over 300 characters are still refused, and the model proposes some clauses in one run and not the next, so recall varies between runs.
6. **Speed depends on NRP.** Short documents took 30 seconds to 3 minutes in our runs and the 15-page HUD lease about 80 seconds, but the endpoint has been as slow as ~15 tokens a second and occasionally returns `503`.
7. **Knowledge store is one JSON file** with no locking — fine for demos, not for concurrent uploads.
8. **Scans run in the web process** — large PDFs can hit serverless timeouts on Vercel.
9. **Same file, cached result.** A re-uploaded file reuses its saved findings only for the same owner and the same analysis configuration (prompt version, `PIPELINE_VERSION`, model, retrieval mode, reasoning efforts, Ranker batch size, re-quote setting). Bump `PIPELINE_VERSION` in `packages/agent/src/analysisKey.ts` when code changes what a scan returns.
10. **No legal advice** — quotes only; citation validation fails closed on invented fees.
11. **Browser sessions** — scans belong to the signed session that created them. Use the same browser session to reopen results, download reports, and compare your scans.
12. **Not built for B2B contracts.** On CUAD service contracts recall stays well under 70% per clause type (eval case 9); the M4 decision scopes the product to consumer leases.
13. **Contract Review** — the owner’s browser can reopen the PDF after a reload. The viewer covers detected sensitive values on screen and links verified quotes to their pages.
14. **Scenario Lab and Compare read common clause wording.** Unusual wording leaves a scenario marked unavailable or incomplete with the reason; a heavily rewritten clause can appear in Compare as one clause not found plus one new clause, each labelled for checking.
15. **The PDF report's lists are chosen by wording rules.** Responsibilities, restrictions, favorable terms and missing attachments are exact sentences from the document, picked by fixed patterns; on unusual or form-filled documents the sorting can be rough.

## Stack

| Layer | Choice |
|---|---|
| Model | NRP `gpt-oss` (OpenAI-compatible); Anthropic fallback; `mock` for tests |
| Agents | Extractor (model-planned ReAct retrieval + extract + citation check) → Ranker (model critic + ranking) |
| MCP | `document_parse`, `document_search` (the agent calls them through the server over stdio); fixture mailbox server |
| Front end | Next.js App Router: Overview, Contract Review (pdf.js viewer), Finances, Timeline, Scenario Lab, Compare Contracts; live progress over SSE; Mission Control |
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
