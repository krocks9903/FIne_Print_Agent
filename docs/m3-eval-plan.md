# M3 evaluation plan — FinePrint Agent

**Team DNK · Due with M3 (~Oct 28, 2026) · revised Nov 28 after the M3 feedback**  
Goal: prove multi-agent + retrieval improve **grounded** money-loss findings without inventing fees.

> The submitted plan is the Evaluation Plan section of [TeamProject7_M3.tex](./TeamProject7_M3.tex): 10 cases with input, pass rule and judge for each. This file is the earlier working draft; the two sections below were added to match the revised report.

## Evaluation method (Chapter 7): TDAD with a grounding check

- **Test-driven agent development.** The 10 cases and their pass rules are fixed before the changes they judge; every change re-runs all 10 (`node scripts/eval-m4.mjs`); every failure becomes a regression test before its fix is merged.
- **Grounding check as the precision judge.** The evaluation runner re-reads every shown quote against raw page text, separate from the agent's validator. Grounding is a yes/no fact, so it is checked exactly, not scored.
- **Human labels for recall.** Two team members label the HUD lease; CUAD expert labels cover the contracts.
- **Not a critic agent as judge:** a model scoring the agent's quotes adds run-to-run variance to the numbers we compare and can be fooled the same way. The Ranker's in-agent critic is something we test, not how we score.
- **Not Phoenix:** every scan already logs each thought, tool call, model call, token count and refused quote as live events.

## Two failure modes the suite would not catch

1. **Correct quote, wrong explanation with no amount** (an auto-renewal quote explained as "you can cancel any time"). The grounding check reads only quotes, case 2 only catches invented amounts, and the recall cases never read explanations. The Ranker's critic targets this, but no case checks whether its verdicts are right.
2. **A real clause found but ranked too low to be seen** (auto-renewal at position 14 of 19, low severity). Recall counts a clause wherever it appears; only case 5 looks at severity. A per-document gold ranking (top 3 a reader must see) would catch it; user-testing task 1 is the only check today.

## Metrics

| Metric | Definition | Target (M3) |
|---|---|---|
| Grounding rate | Findings whose quote is a substring of page text / all shown findings | **100%** (validator fail-closed) |
| Hallucination traps caught | Synthetic quotes with invented $ amounts dropped | **100%** on fixture suite |
| Coverage | Distinct risk_types recovered on gold leases (early term, auto-renew, late fee, notice, payment) | ≥ 4 of 5 on mock; note NRP variance |
| Latency | `createAndProcess` wall time, mock provider, ≤5 page PDF | < 5 s local |
| Reasoning audit | `HandoffPayload.reasoning_trace` length ≥ 2 with `document_search` actions | Always on M3 path |

## Fixtures

1. **Happy lease** — explicit early termination + auto-renew + late fee (existing M2 PDF).
2. **Hallucination trap** — model tempted to invent `$99999`; must not appear in API output.
3. **Payment-only** — rent / retainer language → `payment_obligation` without false “trap” severity inflation by Ranker beyond planned boosts.
4. **Empty / scanned junk** — empty text → scan `failed`, no fabricated findings.

Automated: `npm test` (`tests/*.test.ts` including `m3-pipeline.test.ts`).

## Ablations (manual notebook, 30 min)

| Run | Config | What we record |
|---|---|---|
| A | Mock, M2-style single extract (disable Ranker rewrite mentally — compare quotes) | Quote set |
| B | Mock, full M3 Extractor→Ranker | Quote set + plain_english |
| C | NRP once on same PDF | Finding count, any ungrounded drops in logs |

Success: B quotes ⊆ page text; B plain_english clearer (“Trap:” / “You will owe”); C no worse grounding than B.

## User testing (feeds M4)

Follow [user-testing-script.md](./user-testing-script.md). M3 deliverable is the **plan + script**; sessions can start after M3 if schedule slips — note dates in the cost doc.

## Failure modes we accept for M3

- Keyword RAG misses paraphrased clauses (document for M4 embedding upgrade).
- Mock extractor keyword-bound; NRP demos may differ in wording but not in grounding rule.
