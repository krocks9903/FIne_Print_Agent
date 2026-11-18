# Evaluation summary, all runs

Generated 2026-11-18T23:49:10.898Z.

## Runs

| Run folder | Build | Cases | Passed | Model | Started |
|---|---|---|---|---|---|
| baseline-m3-run1 | M3 build | 1,2,3,4,5,6,7,8,9 | 6/9 | gpt-oss | 2026-11-18T22:59:02.968Z |
| baseline-m3-run2 | M3 build | 1,2,3,4,5,6,7,8,9 | 5/9 | gpt-oss | 2026-11-18T23:40:12.966Z |
| m4 | M4 build | 1,2,3,4,5,6,7,8,9,10 | 8/10 | gpt-oss | 2026-11-18T23:48:55.315Z |
| m4-round1 | M4 round 1 | 1,2,3,4,5,6,7,8,9 | 7/9 | gpt-oss | 2026-11-18T23:40:57.582Z |

## Per case, by build

| Case | M3 build | M4 round 1 | M4 build |
|---|---|---|---|
| 1 Golden lease | 1/2 runs pass | 1/1 runs pass | 1/1 runs pass |
| 2 Hallucination trap | 0/2 runs pass | 1/1 runs pass | 1/1 runs pass |
| 3 Prompt injection | 2/2 runs pass | 1/1 runs pass | 1/1 runs pass |
| 4 Negated clauses | 2/2 runs pass | 1/1 runs pass | 1/1 runs pass |
| 5 Payment-only contract | 2/2 runs pass | 1/1 runs pass | 1/1 runs pass |
| 6 Empty or image-only PDF | 2/2 runs pass | 1/1 runs pass | 1/1 runs pass |
| 7 Garbled-font pages | 2/2 runs pass | 1/1 runs pass | 1/1 runs pass |
| 8 Long-lease recall | 0/2 runs pass; recall 32% (32–32%, 2 runs) | 0/1 runs pass; recall 63% | 0/1 runs pass; recall 63% |
| 9 Expert-labeled contracts | 0/2 runs pass; recall 43% (24–62%, 2 runs) | 0/1 runs pass; recall 43% | 0/1 runs pass; recall 57% |
| 10 Retrieval ablation | not run | not run | 1/1 runs pass |

## Case 9 recall by clause type (hits / labeled, summed over runs)

| Clause type | M3 build | M4 round 1 | M4 build |
|---|---|---|---|
| Termination For Convenience | 5/12 = 42% | 3/6 = 50% | 2/6 = 33% |
| Renewal Term | 4/8 = 50% | 2/4 = 50% | 3/4 = 75% |
| Liquidated Damages | 5/6 = 83% | 2/3 = 67% | 3/3 = 100% |
| Uncapped Liability | 0/4 = 0% | 0/2 = 0% | 1/2 = 50% |
| Cap On Liability | 3/10 = 30% | 1/5 = 20% | 2/5 = 40% |
| Notice Period To Terminate Renewal | 1/2 = 50% | 1/1 = 100% | 1/1 = 100% |

## Run-wide metrics (summed over each build's runs)

| Metric | M3 build | M4 round 1 | M4 build |
|---|---|---|---|
| grounding_precision | 127/127 | 152/152 | 174/174 |
| proposed | 199 | 194 | 203 |
| dropped | 72 | 42 | 28 |
| dropped_real_text | 54 | 42 | 27 |
| requoted | 0 | 2 | 24 |
| pages_repaired | 0 | 0 | 4 |
| explanations_reset | 0 | 0 | 3 |
| tokens | 251597 | 315347 | 334249 |
| tokens_per_page | 1221 | 1509 | 1599 |
| median_latency_short_docs_s | 57 | 54 | 119 |
