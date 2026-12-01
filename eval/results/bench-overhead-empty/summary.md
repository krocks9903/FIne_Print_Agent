# Pipeline benchmark: overhead-empty

Generated 2026-11-28T19:30:35.019Z. Provider: nrp (forced mock). Runs: 2.

## End to end (median of runs, seconds)

| Document | eval/.baseline-ui |
|---|---|
| short | 1.5 (1.1, 1.8) |
| medium | 1.3 (0.9, 1.7) |
| long | 1.9 (1.8, 2.1) |

## Stages (median ms)

### short

| Stage | eval/.baseline-ui |
|---|---:|
| intake_ms | 4 |
| mcp_connect_ms | 1,149 |
| parse_ms | 1,324 |
| planning_retrieval_ms | 72 |
| planner_llm_ms | 0 |
| extraction_ms | 15 |
| extract_llm_ms_sum | 0 |
| verification_ms | 7 |
| requote_llm_ms_sum | 0 |
| ranker_ms | 14 |
| ranker_llm_ms_sum | 0 |
| after_last_stage_ms | 0 |
| total_ms | 1,466 |
| model calls | 0 / 0 |
| calls by agent |  /  |
| prompt tokens | 0 / 0 |
| completion tokens | 0 / 0 |
| reasoning tokens | 0 / 0 |
| total tokens | 0 / 0 |
| findings | 8 / 8 |
| serialize ms | 10.1 / 11.1 |
| response bytes | 4180 / 4180 |
| warm (cache hit) ms | 779 / 1247 |

### medium

| Stage | eval/.baseline-ui |
|---|---:|
| intake_ms | 4 |
| mcp_connect_ms | 867 |
| parse_ms | 1,130 |
| planning_retrieval_ms | 62 |
| planner_llm_ms | 0 |
| extraction_ms | 41 |
| extract_llm_ms_sum | 0 |
| verification_ms | 13 |
| requote_llm_ms_sum | 0 |
| ranker_ms | 14 |
| ranker_llm_ms_sum | 0 |
| after_last_stage_ms | 0 |
| total_ms | 1,294 |
| model calls | 0 / 0 |
| calls by agent |  /  |
| prompt tokens | 0 / 0 |
| completion tokens | 0 / 0 |
| reasoning tokens | 0 / 0 |
| total tokens | 0 / 0 |
| findings | 5 / 5 |
| serialize ms | 9.3 / 14.3 |
| response bytes | 2924 / 2924 |
| warm (cache hit) ms | 786 / 1269 |

### long

| Stage | eval/.baseline-ui |
|---|---:|
| intake_ms | 4 |
| mcp_connect_ms | 777 |
| parse_ms | 1,663 |
| planning_retrieval_ms | 112 |
| planner_llm_ms | 0 |
| extraction_ms | 72 |
| extract_llm_ms_sum | 0 |
| verification_ms | 20 |
| requote_llm_ms_sum | 0 |
| ranker_ms | 25 |
| ranker_llm_ms_sum | 0 |
| after_last_stage_ms | 0 |
| total_ms | 1,942 |
| model calls | 0 / 0 |
| calls by agent |  /  |
| prompt tokens | 0 / 0 |
| completion tokens | 0 / 0 |
| reasoning tokens | 0 / 0 |
| total tokens | 0 / 0 |
| findings | 0 / 0 |
| serialize ms | 14.1 / 11.3 |
| response bytes | 857 / 857 |
| warm (cache hit) ms | 1536 / 2041 |
