# Interface consolidation and analysis speed (Nov 28, 2026)

What changed in the FinePrint web app and scan pipeline, how speed was measured before and after, and
what the measurements show. Every number here comes from a run recorded under `eval/results/`; the
commands to reproduce them are at the end.

## 1. Summary

- **Six pages instead of seven overlapping ones**, in the app's existing visual design: Overview,
  Contract Review, Finances, Timeline, plus Scenario Lab and Compare Contracts.
- **Contract Review renders the original PDF in the browser** (pdf.js, nothing sent anywhere for
  viewing) and highlights each verified quote at its real position. Quotes it cannot place are
  reported, never drawn at a guessed position.
- **Two new tools.** Scenario Lab works out early-termination, late-payment, returned-payment,
  missed-renewal and late move-out costs with plain arithmetic on verified clauses, including charges
  stated per hour, day or week. Compare Contracts analyzes a second
  PDF with the same pipeline and reports differences, checking the other document's text before
  calling anything added or removed.
- **AI transparency.** The required disclaimer appears on the upload screen, at the foot of every
  analysis page, in the PDF report and in an About This Analysis dialog. Every explanation is labeled
  AI-generated; every quote is labeled verified; every number is labeled quoted, calculated or your
  input. No confidence scores.
- **Real progress.** The upload used to wait for the whole scan inside one request, so the progress
  screen never moved. It now returns at once and the screen follows the scan's own events over
  Server-Sent Events, stage by stage.
- **A downloadable PDF report** built on the server from the analysis, with no model calls (section 3).
- **Faster scans, same safeguards.** Scans on the live model took 30–36% less time (sample lease
  57.0 s → 39.6 s), a repeat upload of the same file returns in under 0.05 s, and the 10-case suite
  passed as many cases or more with every shown quote verified (section 5.6). Every code-enforced guard
  is unchanged.

## 2. Pages: what went where

| Before (7 pages) | After | Notes |
|---|---|---|
| Overview, Summary | **Overview** | One briefing: summary sentence, key figures (highest severity, largest quoted amount, notice requirement, total findings) and the top risks to review |
| Clauses, Document (map), Sources | **Contract Review** | PDF viewer with each verified quote highlighted, a searchable list of findings, and the selected finding with its Potential Impact and Suggested Actions |
| Costs & Fees | **Finances** | Statement in seven categories: recurring, upfront, refundable deposits, non-refundable fees, conditional penalties, interest rates, unknown obligations |
| Key Terms (deadlines, calendar) | **Timeline** | Vertical timeline of payment dates, notice deadlines and quoted dates; confirm missing dates; Google Calendar and `.ics` export kept |
| — | **Scenario Lab** | New |
| — | **Compare Contracts** | New |

Old `?view=` values (`results`, `summary`, `terms`, `costs`, `clauses`, `map`, `sources`) still open
the page that now holds that content. Analyses are addressable by URL (`/?scan=<id>&view=review`), so
a reload keeps the user where they were.

Information kept from the old pages: every finding, quote, page citation, severity, explanation,
extracted amount, deadline, the calendar export, copy-summary, the printable report, and the
unreadable-pages notice.

### Design

The app keeps its existing visual design (landing page, sidebar, Newsreader and Inter, mountain
backdrop). A new visual design was built during this work and dropped after review; the six pages
above use the existing styles.

## 3. New features

### Scenario Lab

`apps/web/src/lib/scenarios.ts` reads the facts a scenario needs from verified findings (monthly
rent, "two months' rent" or a flat termination fee, late fee and grace period, interest rate,
returned-payment charge, renewal notice and term) and keeps the quote each came from. Calculations are
plain TypeScript. Rules it follows:

- Termination fee and remaining rent are shown separately; remaining rent is added only when the
  clause says "in addition to" (or similar), and the fee is said to replace rent only when the clause
  says so. Otherwise the result states that the clause does not say.
- Late charges respect the quoted grace period; interest is simple interest on one month's rent from
  the due date, and the assumption is listed.
- Missed renewal works out the last notice day from the term end (calendar or business days as the
  clause says; calendar days, the earlier date, when it does not say) and the rent committed for the
  renewed term, assuming rent does not change (stated).
- A charge stated per hour, per day or per week (a late fee, or a holdover charge for moving out
  late) is multiplied by the hours, days or weeks the user enters, in the clause's own unit.
- Missing information produces a limitation, never a guess.

On the sample lease the early-termination result is **$3,700 = 2 × $1,850, calculated**, with rent for
the remaining months shown for comparison and not added.

### Compare Contracts

The second PDF goes through the same pipeline (a normal scan). `apps/web/src/lib/compare.ts`, run on
the server by `/api/compare`, pairs verified findings by clause category and wording, compares the
amounts, rates, day counts and dates in their quotes, and shows a word-level diff. A finding with no
partner is checked against the other document's page text first: a matching sentence is reported as
"different terms" with that sentence; no match is reported as "not found in the other document's
text", worded as a lead to verify, not as proof of removal. The response carries quotes and matched
sentences only, never whole pages, and both scans must belong to the same owner.

### PDF report

**Download as PDF** calls `GET /api/scans/:id/report`, which builds the report on the server from the
stored analysis (`apps/web/src/lib/report/`): `model.ts` turns findings and page text into sections,
`render.ts` lays them out with pdfkit (MIT). Fonts are DejaVu Serif, DejaVu Sans (symbols) and Lato,
vendored in `apps/web/assets/fonts` with their licenses. No model is called, and only the finished PDF
leaves the server.

- Sections: executive brief, financial exposure, timeline and responsibilities, decision support
  (questions, recommended actions, missing information), and an evidence register of exact quotations
  with page and clause citations, ending with scope, limitations and the AI disclaimer. A section with
  nothing to show is left out and the rest renumber.
- Every figure is labelled quoted, calculated (with its arithmetic), conditional or unknown.
  Responsibilities, restrictions and favorable terms are exact sentences from the document; a total is
  calculated only from quoted amounts and the quoted term, and is left out when two amounts conflict.
- Each section starts on a new page; headers, footers and page numbers repeat; table rows never split
  and table headers repeat on the next page; the text is selectable.

On the fictional lease in `tests/fixtures/report/` (rebuilt from the clauses the reference report
quotes) the report gives a scheduled cost of
**$22,350 = 12 × $1,850 + $150, calculated**, a first possible late fee on January 7 and a renewal
notice deadline of November 1, and flags Addendum A as referenced but not attached.

## 4. AI disclaimer and transparency

| Where | What |
|---|---|
| Upload screen | Full disclaimer under the FAQ, plus a storage note under the upload area |
| Every analysis page | Full disclaimer in small type at the foot, with a link to About this analysis |
| PDF report | Scope, limitations and the full disclaimer as the last section; "AI-assisted analysis \| Not legal advice" in every footer; explanations labeled AI-generated, quotes labeled verified |
| About this analysis (dialog) | How the four stages work, what is verified and what is not, limits, and this analysis's model, prompt version, pages read and date |
| Top bar | Small "AI-assisted analysis" label next to the status; opens the dialog |

The Overview says how many clauses were verified and that others may have been missed; the empty
state says the same. There are no confidence percentages or safety scores.

## 5. Performance

### 5.1 Method

`scripts/bench-pipeline.mjs` runs each document in its own child process with an empty data directory
(cold cache), then scans the same bytes again in the same store (warm cache). It wraps the OpenAI SDK's
`chat.completions.create` to record every model call (agent, start/end, prompt, completion and
reasoning tokens, finish reason) and reads stage boundaries from the scan's own event timestamps. The
SDK wrapper is installed in the benchmark process only, so the frozen pre-change build
(`eval/.baseline-ui`) is measured without modification.

The shared NRP endpoint's speed varies a lot between minutes (the same document and build took 176 s
and 452 s in the M4 runs). Before/after runs are therefore **interleaved**: for every document and run,
the old build and the new build scan back to back. Documents: the sample lease (3 pages, short), the
HUD model lease (15 pages, medium), and a CUAD hosting agreement (30 pages, long). Model:
`gpt-oss` on NRP for both builds.

### 5.2 Where the time went (baseline)

Old build, median of the two interleaved runs (`eval/results/bench-compare-live/`). Stage times come
from event timestamps; "model time" sums the calls in that stage.

| Stage | Short (3 p) | Medium (15 p) | Long (30 p) |
|---|---:|---:|---:|
| Upload checks + PDF parse (incl. 0.5–0.7 s MCP server start) | 0.6 s | 1.0 s | 0.9 s |
| Search planning (1 or 3 sequential planner calls) + `document_search` | 1.5 s | 8.6 s | 7.3 s |
| Extraction (parts in parallel; the slowest part decides) | 22.2 s | 45.0 s | 36.7 s |
| Citation check + re-quote pass | 0.0 s | 9.4 s | 8.9 s |
| **Ranker (one model call)** | **32.6 s (57%)** | **75.8 s (54%)** | **54.9 s (50%)** |
| Total | 57.0 s | 139.8 s | 108.7 s |
| Model calls | 3 | 8 | 10–11 |
| Tokens | 6,936 | 31,163 | 38,122 |
| Cache hit (same file again) | 0.57 s | 0.74 s | 1.06 s |

A first baseline run earlier the same day (`bench-baseline-live/`), which shared the endpoint with
another evaluation run, showed the same shape: the Ranker took 36–58% of each scan. In every Ranker call,
most of the output was reasoning (2,097–3,461 reasoning tokens of 2,592–4,669 completion tokens).

Non-model work (upload, parse including the MCP server start, keyword searches, citation checks,
storage) was 0.8–1.3 s per scan (total minus model time on the critical path), and serializing the
result for the browser took under 25 ms. With the mock model and a store pre-filled with 60
documents, a whole scan took 0.9–2.5 s. The model calls are the cost.

### 5.3 Bottlenecks found

1. **The Ranker's single model call was 50–57% of scan time** (36–58% in the first run). Its prompt asked for a `plain_english`
   for every finding, and code accepted a rewrite even when the Ranker's own critic had marked the
   explanation correct: explanations were regenerated that nobody asked to change. It also reviewed
   every finding in one call although each finding's review is independent.
2. **The re-quote pass ran strictly before the Ranker** (10.6 s on the medium document, 30.8 s on the
   long one), although the findings that had already passed the citation check did not depend on it.
3. **The slowest extraction part sets the extraction time** (one 61.6 s part among parts of 7–22 s on
   the long document).
4. **Cache hits still parsed the PDF**, starting an MCP server to do it (0.6–1.3 s), and the cache key
   ignored analysis settings, the pipeline version and the owner.
5. **The browser never saw progress**: the upload request waited for the whole scan.

### 5.4 Changes

| # | Change | Why it is safe |
|---|---|---|
| P1 | Ranker returns a rewrite only for explanations its critic rejects; code ignores (and counts) a rewrite of an accepted explanation | Removes regeneration nobody asked for (measured effect on tokens is small; see 5.5). The amount guard, severity floors, "never lower severity", frozen quotes/pages/types and the neutral line for a rejected explanation are unchanged |
| P2 | Ranker reviews findings in balanced batches of up to 6, up to 4 in flight; up to 6 findings is one call with the same prompt as before | Each finding's critique and severity call is independent. Batches are cut from the list in severity order, so the model's within-batch order still breaks ties; the final sort rule is unchanged. A batch whose reply is unusable falls back to the rules for its findings only, and the scan says so (`model-partial`) |
| P3 | The Ranker starts on the findings that passed the first citation check while the re-quote pass runs; re-quoted findings are reviewed in a second, concurrent call when they pass the same check | The Ranker never sees an unverified quote; first-pass findings are final (re-quoting only adds findings). A test asserts the paraphrase the check refused never reaches the Ranker |
| P4 | Cache: key = content hash + owner + hash of (prompt version, pipeline version, provider, model, retrieval mode, reasoning efforts, Ranker batch size, re-quote setting); a hit reuses stored pages instead of parsing | Results are never shared between owners; any setting or code-version change forces a fresh analysis (fixes README limitation 9). The storage policy is unchanged: the PDF and results were already stored |
| P5 | One process-wide limit on model calls in flight (8, `FINEPRINT_MAX_MODEL_CALLS`) | Several simultaneous scans cannot flood the endpoint; a single scan never reaches the limit |
| P6 | Upload returns at once (`?async=1`); the browser follows `/api/scans/:id/events` over SSE (polling fallback); the stream no longer closes after 30 s without an event | Progress shows real stages only; results appear only after the Ranker finishes. Verified-quote counts are shown during the last stage, explanations are not |

Not changed, on purpose: the model, extraction reasoning effort, the number of planning rounds, the
re-quote pass, the citation check, page repair, typography folding and the explanation guard.
Arithmetic, dates, sorting, deduplication, quote matching and totals were already deterministic code,
and the new Finances, Timeline, Scenario Lab and Compare logic is also plain code.

### 5.5 Results

Interleaved, two runs per document and build, same model and settings (`eval/results/bench-compare-live/`):

| Document | Old build | New build | Change |
|---|---:|---:|---:|
| Short, 3 pages | 57.0 s (54.1, 59.8) | 39.6 s (39.7, 39.5) | **−30%** |
| Medium, 15 pages | 139.8 s (128.7, 151.0) | 89.3 s (98.2, 80.4) | **−36%** |
| Long, 30 pages | 108.7 s (120.6, 96.8) | 75.0 s (74.2, 75.8) | **−31%** |
| Cache hit (same bytes, owner, settings) | 0.56–1.09 s | 0.02–0.05 s | −96% or more |

Medians, individual runs in brackets.

| Stage (median) | Short old → new | Medium old → new | Long old → new |
|---|---|---|---|
| Planning + search | 1.5 → 1.7 s | 8.6 → 9.0 s | 7.3 → 8.0 s |
| Extraction | 22.2 → 22.9 s | 45.0 → 47.0 s | 36.7 → 34.7 s |
| Citation check + re-quote | 0.0 → 0.0 s | 9.4 → 10.5 s (now overlapped with the Ranker) | 8.9 → 6.5 s (overlapped) |
| **Ranker** | **32.6 → 14.4 s (−56%)** | **75.8 → 32.5 s (−57%)** | **54.9 → 31.2 s (−43%)** |

Planning, extraction and re-quote times are the same code in both builds; their differences are
endpoint noise. The whole gain comes from the Ranker changes (P1–P3) and, for repeat uploads, the cache
(P4).

#### Model calls and tokens

| Document | Calls old → new | Tokens old → new (median) |
|---|---|---|
| Short | 3 → 4 | 6,936 → 6,858 (−1%) |
| Medium | 8 → 11–12 | 31,163 → 33,163 (+6%) |
| Long | 10–11 → 12–15 | 38,122 → 41,119 (+8%) |

Per agent, the planner, extraction and re-quote calls are unchanged. The Ranker now makes one call per
batch: critique-only output cut its completion tokens on the short document by about 20%, but each
batch re-reads the instructions and reasons on its own, so across all six scans the Ranker used 436
tokens per finding against 354 before (+23%). **The speed-up costs about 6–8% more tokens on medium and
long documents.**

To separate the two Ranker changes, the new build ran once more per document with batching switched
off (`FINEPRINT_RANKER_BATCH=100`: one critique-only call, plus one for re-quoted findings), interleaved
with the default (`eval/results/bench-ranker-single/`; an evaluation run shared the endpoint, so only
the relative numbers mean anything):

| Document | Ranker tokens per finding, batched → single | Ranker stage time, batched → single |
|---|---|---|
| Short | 351 → 305 | 31.9 → 49.2 s |
| Medium | 501 → 377 | 70.6 → 117.1 s |
| Long | 511 → 400 | 69.5 → 76.9 s |

With batching off, Ranker tokens per finding (305–400) are back to the old build's level (311–396), so
critique-only output by itself saves little: the Ranker's cost is mostly reasoning, not the rewritten
text. Batching is what buys the speed. A deployment that cares more about tokens than seconds can set
`FINEPRINT_RANKER_BATCH=100` and keep the overlap (P3) and cache (P4) gains.

### 5.6 Accuracy

The 10-case suite (`scripts/eval-m4.mjs`) on the live model, two runs per build, alternating between
builds (`eval/results/baseline-ui*/` for the build before this work, `eval/results/after-ui*/` for the
new build):

| | Before (run 1, run 2) | After (run 1, run 2) |
|---|---|---|
| Cases passed | 7/10, 7/10 | 8/10, 8/10 |
| Case 8, HUD lease recall (target 80%) | 63%, 58% | 74%, 79% |
| Case 9, CUAD recall (target 70% per type) | 48%, 60% | 64%, 68% |
| Case 10, retrieved vs full pages | −20, −11 pts (fail) | +2, +7 pts (pass) |
| Shown quotes verified | 173/173, 163/163 | 179/179, 175/175 |
| Tokens per page | 1,447, 1,406 | 1,518, 1,492 |

Cases 1–7 passed in all four runs. Extraction is the same code in both builds and the Ranker cannot add
or remove findings, so the recall differences, and case 10 passing only after, are run-to-run variance
rather than an improvement; what the runs show is that accuracy did not drop and no unverified quote
was shown. Whole-suite time ranged from 345 s to 1,378 s across the four runs, so these runs are not
used to compare speed (section 5.5 is).

### 5.7 Frontend

Production build, local server, sample lease, five runs (Edge headless, `performance.now()` from
navigation). Measured with the dropped visual design; data loading and the pdf.js path are the same
in the kept design:

| Step | Time |
|---|---|
| Reopen an analysis by URL until the Overview is drawn | 57–235 ms (235 ms is the first, cold load) |
| Switch to Contract Review | 9–28 ms; no network request (pages reuse the loaded analysis) |
| Open the PDF in the browser → SHA-256 check → pdf.js render → first highlight drawn | 65–295 ms (295 ms includes loading the pdf.js worker) |

### 5.8 Investigated, not adopted

- **Lower reasoning effort for the Ranker.** Likely the largest single speed-up left, but there is no
  measure of the Ranker critic's accuracy to show it would stay acceptable. Available as
  `FINEPRINT_RANKER_EFFORT`; off by default.
- **Smaller extraction parts.** Would cut the slowest part's time, but changes what the model sees per
  call; recall would need to be measured on cases 8–9 first.
- **Merging the Ranker into the extraction call, or fewer planning rounds.** Would cut calls, but undoes
  agent boundaries the M3 feedback asked for and reduces verification.
- **A pooled MCP server.** Saves about 0.6 s per scan; the M3 feedback asked for one server per scan.

## 6. Tests

| | Before | After |
|---|---|---|
| `npm test` | 136 pass, 0 fail | 194 pass, 0 fail |
| Web typecheck (`tsc --noEmit`) | clean | clean |
| Production build (`next build`) | — | succeeds |

Changes to the suite: 32 new tests for the interface logic (`tests/ui-redesign.test.ts`: Scenario Lab
arithmetic, per-hour/day/week charges and its refusals to guess, Finances categories and totals,
guidance, progress stages from real events, PDF highlight matching, Compare pairing and its "not found ≠
removed" rule); 16 new tests for the PDF report (`tests/report.test.ts`: the fictional lease's figures
and dates, every quote verbatim in the source and every amount present in it, empty sections left out,
wording rules on real contracts, and the rendered layout: margins, headers, page numbers, repeated
table headers, long quotes split across pages, symbol fallback); 10 new tests
for the pipeline (`tests/perf-pipeline.test.ts`: no regeneration of accepted explanations, parallel and
balanced Ranker batches with every guard intact, partial batch failure, the Ranker starting before the
re-quote pass ends without ever seeing a refused quote, cache scoping by owner and configuration, cache
hits without a parse). One existing Ranker test failed during the work and exposed a
real change in the prompt (findings were re-ordered before ids were assigned); fixed by keeping the
prompt identical whenever the findings fit in one batch.

In the browser (headless Edge against the production build, mock model): upload of the sample lease,
all six pages, the finding selector, both accordions, Timeline with a confirmed end date, Scenario Lab,
a comparison against a revised lease, reopening an analysis by URL (verified-quotation view), the mobile
drawer, and the printed report (checked for the disclaimer, AI-generated labels and quoted/calculated
tags). No console errors. The progress screen was captured during a live-model scan of the HUD lease.
After the existing design was restored, the pages and **Download as PDF** were checked again in
headless Edge, and reports were generated for 12 stored analyses (1 to 59 pages, 0.15–0.6 s each),
all passing the layout checks.

## 7. Known limitations

- The PDF viewer needs the PDF in the browser. After a reload, Contract Review shows a labelled
  verified-quotation view until the user opens their copy (checked against the analyzed file's
  SHA-256).
- Highlight boxes for part of a text item are sized by character share, which is close but not exact
  for proportional fonts; rotated text is not highlighted.
- Scenario Lab reads common clause wording ("two months' rent", "more than five days past due",
  "successive one-year terms"). Other wording leaves a scenario marked unavailable or incomplete,
  with the reason.
- Compare pairs clauses by wording; a heavily rewritten clause can show up as one clause not found plus
  one new clause, each labelled for verification.
- Anyone with a scan id can load its results (`GET /api/scans/:id` has no owner check; this predates the
  redesign). The compare endpoint does check the owner.
- Run-to-run variance on the NRP endpoint is large, both in speed and in recall; see the ranges above.

## 8. Reproduce

```bash
npm run build
# speed: old build vs new build, interleaved, 2 runs, with a warm-cache rescan
node scripts/bench-pipeline.mjs --label compare-live --builds before=eval/.baseline-ui,after=packages --runs 2 --warm
# accuracy: the 10-case suite on each build
node scripts/eval-m4.mjs --label after-ui
node scripts/eval-m4.mjs --label baseline-ui --build eval/.baseline-ui
node eval/summarize.mjs
# overhead without a model, with a pre-filled store
node scripts/bench-pipeline.mjs --label overhead --provider mock --populated 60 --warm
```

`eval/.baseline-ui` is a copy of `packages/*/dist` taken before any change in this work (gitignored).
