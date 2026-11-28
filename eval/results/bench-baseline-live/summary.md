# Pipeline benchmark: baseline-live

Generated 2026-11-28T19:38:31.253Z. Provider: nrp. Runs: 1.

## End to end (median of runs, seconds)

| Document | eval/.baseline-ui |
|---|---|
| short | 103.5 (103.5) |
| medium | 150.4 (150.4) |
| long | 162.6 (162.6) |

## Stages (median ms)

### short

| Stage | eval/.baseline-ui |
|---|---:|
| intake_ms | 3 |
| mcp_connect_ms | 682 |
| parse_ms | 813 |
| planning_retrieval_ms | 2,827 |
| planner_llm_ms | 2,777 |
| extraction_ms | 39,644 |
| extract_llm_ms_sum | 39,625 |
| verification_ms | 7 |
| requote_llm_ms_sum | 0 |
| ranker_ms | 60,166 |
| ranker_llm_ms_sum | 60,146 |
| after_last_stage_ms | 0 |
| total_ms | 103,495 |
| model calls | 3 |
| calls by agent | planner 1, extract 1, ranker 1 |
| prompt tokens | 2855 |
| completion tokens | 4477 |
| reasoning tokens | 3194 |
| total tokens | 7332 |
| findings | 9 |
| serialize ms | 8.8 |
| response bytes | 4613 |
| warm (cache hit) ms | 641 |

### medium

| Stage | eval/.baseline-ui |
|---|---:|
| intake_ms | 4 |
| mcp_connect_ms | 605 |
| parse_ms | 826 |
| planning_retrieval_ms | 10,316 |
| planner_llm_ms | 10,081 |
| extraction_ms | 42,432 |
| extract_llm_ms_sum | 101,284 |
| verification_ms | 10,664 |
| requote_llm_ms_sum | 10,625 |
| ranker_ms | 86,152 |
| ranker_llm_ms_sum | 86,131 |
| after_last_stage_ms | 0 |
| total_ms | 150,430 |
| model calls | 8 |
| calls by agent | planner 3, extract 3, requote 1, ranker 1 |
| prompt tokens | 18277 |
| completion tokens | 9258 |
| reasoning tokens | 6606 |
| total tokens | 27535 |
| findings | 17 |
| serialize ms | 9 |
| response bytes | 8084 |
| warm (cache hit) ms | 801 |

### long

| Stage | eval/.baseline-ui |
|---|---:|
| intake_ms | 3 |
| mcp_connect_ms | 622 |
| parse_ms | 1,035 |
| planning_retrieval_ms | 10,389 |
| planner_llm_ms | 10,120 |
| extraction_ms | 61,675 |
| extract_llm_ms_sum | 146,151 |
| verification_ms | 30,895 |
| requote_llm_ms_sum | 30,799 |
| ranker_ms | 58,544 |
| ranker_llm_ms_sum | 58,490 |
| after_last_stage_ms | 0 |
| total_ms | 162,587 |
| model calls | 11 |
| calls by agent | planner 3, extract 6, requote 1, ranker 1 |
| prompt tokens | 28501 |
| completion tokens | 11375 |
| reasoning tokens | 8087 |
| total tokens | 39876 |
| findings | 16 |
| serialize ms | 18.8 |
| response bytes | 9383 |
| warm (cache hit) ms | 1110 |
