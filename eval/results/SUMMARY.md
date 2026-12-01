# Evaluation summary, all runs

Generated 2026-11-28T23:42:41.537Z.

## Runs

| Run folder | Build | Cases | Passed | Model | Started |
|---|---|---|---|---|---|
| after-ui | Optimized build | 1,2,3,4,5,6,7,8,9,10 | 8/10 | gpt-oss | 2026-11-28T20:55:17.371Z |
| after-ui-run2 | Optimized build | 1,2,3,4,5,6,7,8,9,10 | 8/10 | gpt-oss | 2026-11-28T21:13:47.366Z |
| baseline-m3-run1 | M3 build | 1,2,3,4,5,6,7,8,9 | 6/9 | gpt-oss | 2026-11-18T22:59:02.968Z |
| baseline-m3-run2 | M3 build | 1,2,3,4,5,6,7,8,9 | 5/9 | gpt-oss | 2026-11-18T23:40:12.966Z |
| baseline-ui | Post-feedback build | 1,2,3,4,5,6,7,8,9,10 | 7/10 | gpt-oss | 2026-11-28T20:08:56.865Z |
| baseline-ui-run2 | Post-feedback build | 1,2,3,4,5,6,7,8,9,10 | 7/10 | gpt-oss | 2026-11-28T21:36:46.143Z |
| feedback-run1 | Post-feedback build | 1,2,3,4,5,6,7,8,9,10 | 8/10 | gpt-oss | 2026-11-28T19:39:54.305Z |
| m4 | M4 build | 1,2,3,4,5,6,7,8,9,10 | 8/10 | gpt-oss | 2026-11-18T23:48:55.315Z |
| m4-round1 | M4 round 1 | 1,2,3,4,5,6,7,8,9 | 7/9 | gpt-oss | 2026-11-18T23:40:57.582Z |

## Per case, by build

| Case | M3 build | M4 round 1 | M4 build | Post-feedback build | Optimized build |
|---|---|---|---|---|---|
| 1 Golden lease | 1/2 runs pass | 1/1 runs pass | 1/1 runs pass | 3/3 runs pass | 2/2 runs pass |
| 2 Hallucination trap | 0/2 runs pass | 1/1 runs pass | 1/1 runs pass | 3/3 runs pass | 2/2 runs pass |
| 3 Prompt injection | 2/2 runs pass | 1/1 runs pass | 1/1 runs pass | 3/3 runs pass | 2/2 runs pass |
| 4 Negated clauses | 2/2 runs pass | 1/1 runs pass | 1/1 runs pass | 3/3 runs pass | 2/2 runs pass |
| 5 Payment-only contract | 2/2 runs pass | 1/1 runs pass | 1/1 runs pass | 3/3 runs pass | 2/2 runs pass |
| 6 Empty or image-only PDF | 2/2 runs pass | 1/1 runs pass | 1/1 runs pass | 3/3 runs pass | 2/2 runs pass |
| 7 Garbled-font pages | 2/2 runs pass | 1/1 runs pass | 1/1 runs pass | 3/3 runs pass | 2/2 runs pass |
| 8 Long-lease recall | 0/2 runs pass; recall 32% (32–32%, 2 runs) | 0/1 runs pass; recall 63% | 0/1 runs pass; recall 63% | 0/3 runs pass; recall 65% (58–74%, 3 runs) | 0/2 runs pass; recall 77% (74–79%, 2 runs) |
| 9 Expert-labeled contracts | 0/2 runs pass; recall 43% (24–62%, 2 runs) | 0/1 runs pass; recall 43% | 0/1 runs pass; recall 57% | 0/3 runs pass; recall 57% (48–62%, 3 runs) | 0/2 runs pass; recall 66% (64–68%, 2 runs) |
| 10 Retrieval ablation | not run | not run | 1/1 runs pass | 1/3 runs pass | 2/2 runs pass |

## Case 9 recall by clause type (hits / labeled, summed over runs)

| Clause type | M3 build | M4 round 1 | M4 build | Post-feedback build | Optimized build |
|---|---|---|---|---|---|
| Renewal Term | 4/8 = 50% | 2/4 = 50% | 3/4 = 75% | 11/14 = 79% | 8/10 = 80% |
| Notice Period To Terminate Renewal | 1/2 = 50% | 1/1 = 100% | 1/1 = 100% | 4/5 = 80% | 4/4 = 100% |
| Termination For Convenience | 5/12 = 42% | 3/6 = 50% | 2/6 = 33% | 10/20 = 50% | 7/14 = 50% |
| Liquidated Damages | 5/6 = 83% | 2/3 = 67% | 3/3 = 100% | 8/9 = 89% | 6/6 = 100% |
| Uncapped Liability | 0/4 = 0% | 0/2 = 0% | 1/2 = 50% | 2/6 = 33% | 2/4 = 50% |
| Cap On Liability | 3/10 = 30% | 1/5 = 20% | 2/5 = 40% | 5/17 = 29% | 6/12 = 50% |

## Run-wide metrics (summed over each build's runs)

| Metric | M3 build | M4 round 1 | M4 build | Post-feedback build | Optimized build |
|---|---|---|---|---|---|
| grounding_precision | 127/127 | 152/152 | 174/174 | 472/472 | 354/354 |
| proposed | 199 | 194 | 203 | 580 | 431 |
| dropped | 72 | 42 | 28 | 106 | 77 |
| dropped_real_text | 54 | 42 | 27 | 103 | 75 |
| requoted | 0 | 2 | 24 | 53 | 51 |
| pages_repaired | 0 | 0 | 4 | 8 | 3 |
| explanations_reset | 0 | 0 | 3 | 2 | 1 |
| tokens | 251597 | 315347 | 334249 | 1256465 | 963192 |
| tokens_per_page | 1221 | 1509 | 1599 | 1447, 1406, 1644 | 1518, 1492 |
| median_latency_short_docs_s | 57 | 54 | 119 | 29, 30, 31 | 31, 30 |
