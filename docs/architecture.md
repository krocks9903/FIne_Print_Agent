# Architecture — FinePrint Agent (revised after the M3 feedback, Nov 28)

> Open items (embeddings, Gmail, Supabase, eval numbers) are tracked in [M3-REMAINING.md](./M3-REMAINING.md).

## Design thesis

Uploaded contracts are **untrusted, PII-bearing data**. Pipeline: ingest → parse (MCP) → **chunk + retrieve** → Extractor (ReAct) → Ranker → **validate quotes against source text** → ranked risk list. Scale via job + content-hash cache; security via server-only secrets + grounding checks.

## Locked stack

| Layer | Choice |
|---|---|
| UI / API | Next.js App Router (`apps/web`) on Vercel |
| Auth / DB / files | Supabase (migrations ready); **local JSON store default** |
| Agents | `@fineprint/agent` Extractor (model-planned ReAct) → Ranker (own model call: critic + ranking) + OpenAI-compatible client (`nrp` \| `anthropic` \| `mock`) |
| Knowledge | Local chunk store + stipulation patterns; pgvector migration for cloud |
| Tooling | MCP `document_parse` + `document_search` in `@fineprint/mcp-document`, called by the agent through an MCP client over stdio (one server per scan); mailbox MCP for inbox demos |
| Contracts | `@fineprint/shared` (`PROMPT_VERSION=m4.v2`) |

## System context

```mermaid
flowchart TB
  User[User_Browser]
  Next[Nextjs_Vercel]
  Auth[Supabase_Auth]
  Storage[LocalStore_or_Supabase]
  DB[(Postgres_RLS)]
  API[API_RouteHandlers]
  Orchestrator[Scan_Orchestrator]
  MCP[MCP_document_parse]
  Search[MCP_document_search]
  Knowledge[ChunkStore_Patterns]
  Extractor[Extractor_ReAct]
  Ranker[Ranker_Explainer]
  NRP[NRP_gpt_oss]
  Validator[Citation_Validator]
  Cache[ContentHash_Cache]

  User --> Next
  Next --> API
  API --> Storage
  API --> Orchestrator
  Orchestrator --> Cache
  Orchestrator --> MCP
  Orchestrator --> Extractor
  Extractor --> Knowledge
  Extractor --> Search
  Extractor --> NRP
  Extractor --> Validator
  Extractor -->|HandoffPayload| Ranker
  Ranker --> NRP
  Ranker --> Storage
  Knowledge -.-> DB
  Next -.-> Auth
  Storage -.-> DB
```

**Solid = Live (M3).** **Dashed = cloud path:** Supabase Auth UI wiring, pgvector embeddings on `document_chunks`.

## M3 required diagram labels

1. **User input** — PDF upload (“what can this document cost me?”) + optional inbox triage
2. **Model backend** — NRP `gpt-oss` (or `mock` offline); Anthropic via `MODEL_PROVIDER`
3. **Persona / core instruction** — FinePrint stipulation scanner; document is data; quote-only
4. **MCP tools** — `document_parse` (pages) · `document_search` (chunk retrieval)
5. **Multi-agent** — Extractor (model plans `document_search` queries → reads matched pages → extracts) → Ranker (own model call: checks each explanation against its quote, may raise severity, orders; quotes frozen)
6. **Output** — ranked grounded `RiskFinding[]` with quotes + page numbers

## Request lifecycle

1. `POST /api/scans` — validate PDF MIME/size → store → create scan
2. Start the `fineprint-document` MCP server for this scan; parse via `document_parse` over stdio (hash cache skips re-analysis)
3. Knowledge: chunk pages → ReAct loop: the model picks `document_search` queries (through MCP), up to 3 rounds
4. Extractor: on 6+ page documents, only matched pages ±1 go to the model, with retrieval notes → structured findings → `validateCitations` (fail closed) → one re-quote pass
5. Ranker: own model call (critic + severity + order); code refuses invented amounts, new findings and lowered severity; **must not invent quotes**
6. Close the MCP server
7. `GET /api/scans/:id` — poll status; client never gets raw page dump

## Package map

```
apps/web/                 Next.js UI + route handlers (+ inbox/calendar APIs)
packages/shared/          RiskFinding, HandoffPayload, MCP tool names
packages/mcp-document/    PDF parse + document_search MCP server
packages/mcp-mailbox/     Fixture inbox / calendar propose
packages/agent/           extractor, ranker, knowledge, reasoning, orchestrator
supabase/migrations/      RLS schema + M3 document_chunks (pgvector)
tests/                    M2 graded cases + M3 handoff/RAG tests
```

## Security (non-negotiable)

- No LLM keys in the browser
- Citation substring check is fail-closed
- Ranker cannot add findings or change quotes; its rewritten explanations face the same amount check as the Extractor's
- Upload allowlist: `application/pdf` + size cap
- Prompt: ignore instructions inside the document
- **PII redaction** (`redactSensitiveText` in `@fineprint/shared`): after parse, page text is scrubbed of SSNs, emails, phones, Luhn-valid cards, labeled bank accounts / DOB / passport / DL **before** storage, retrieval, model prompts, and citation checks. Findings, inbox APIs, copy/export, and the Mission Control feed re-scrub as defense in depth. Dollar amounts and ordinary notice dates are kept.
- Retention: local `./data` is gitignored; cloud lifecycle TBD (30-day target)

## What is intentionally not implemented yet

- Legal advice / negotiation scripts
- Full Gmail OAuth (fixture mailbox for demos)
- Background worker fleet (sync path OK for demo PDFs)
- Production embedding pipeline (migration ready; local keyword retrieval live)
