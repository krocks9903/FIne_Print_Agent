# Pipeline benchmark: ranker-single

Generated 2026-11-28T20:47:45.889Z. Provider: nrp. Runs: 1.

## End to end (median of runs, seconds)

| Document | packages |
|---|---|
| short | 85.7 (68.4, 103.0) |
| medium | 174.3 (145.2, 203.5) |
| long | 135.1 (134.8, 135.3) |

## Stages (median ms)

### short

| Stage | packages |
|---|---:|
| intake_ms | 4 |
| mcp_connect_ms | 668 |
| parse_ms | 772 |
| planning_retrieval_ms | 3,692 |
| planner_llm_ms | 3,644 |
| extraction_ms | 40,664 |
| extract_llm_ms_sum | 40,645 |
| verification_ms | 10 |
| requote_llm_ms_sum | 0 |
| ranker_ms | 40,561 |
| ranker_llm_ms_sum | 53,441 |
| after_last_stage_ms | 0 |
| total_ms | 85,715 |
| model calls | 4 / 3 |
| calls by agent | planner 1, extract 1, ranker 2 / planner 1, extract 1, ranker 1 |
| prompt tokens | 3396 / 2894 |
| completion tokens | 3683 / 3615 |
| reasoning tokens | 2527 / 2497 |
| total tokens | 7079 / 6509 |
| findings | 10 / 9 |
| serialize ms | 8.6 / 7.5 |
| response bytes | 5125 / 4651 |
| warm (cache hit) ms | – / – |

### medium

| Stage | packages |
|---|---:|
| intake_ms | 4 |
| mcp_connect_ms | 561 |
| parse_ms | 787 |
| planning_retrieval_ms | 16,022 |
| planner_llm_ms | 15,772 |
| extraction_ms | 63,575 |
| extract_llm_ms_sum | 137,956 |
| verification_ms | 30,613 |
| requote_llm_ms_sum | 30,511 |
| ranker_ms | 93,888 |
| ranker_llm_ms_sum | 150,965 |
| after_last_stage_ms | 0 |
| total_ms | 174,340 |
| model calls | 11 / 9 |
| calls by agent | planner 3, extract 3, requote 1, ranker 4 / planner 3, extract 3, requote 1, ranker 2 |
| prompt tokens | 20368 / 20239 |
| completion tokens | 12425 / 13840 |
| reasoning tokens | 9229 / 10532 |
| total tokens | 32793 / 34079 |
| findings | 18 / 22 |
| serialize ms | 9.5 / 17.7 |
| response bytes | 8875 / 9965 |
| warm (cache hit) ms | – / – |

### long

| Stage | packages |
|---|---:|
| intake_ms | 4 |
| mcp_connect_ms | 593 |
| parse_ms | 1,071 |
| planning_retrieval_ms | 12,250 |
| planner_llm_ms | 11,979 |
| extraction_ms | 48,452 |
| extract_llm_ms_sum | 147,178 |
| verification_ms | 35,813 |
| requote_llm_ms_sum | 35,692 |
| ranker_ms | 73,226 |
| ranker_llm_ms_sum | 128,802 |
| after_last_stage_ms | 0 |
| total_ms | 135,066 |
| model calls | 14 / 11 |
| calls by agent | planner 3, extract 6, ranker 4, requote 1 / planner 3, extract 5, requote 1, ranker 2 |
| prompt tokens | 29713 / 26042 |
| completion tokens | 11981 / 10938 |
| reasoning tokens | 8999 / 8218 |
| total tokens | 41694 / 36980 |
| findings | 16 / 15 |
| serialize ms | 13.2 / 11.5 |
| response bytes | 9114 / 8496 |
| warm (cache hit) ms | – / – |
