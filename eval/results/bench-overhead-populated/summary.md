# Pipeline benchmark: overhead-populated

Generated 2026-11-28T19:31:09.486Z. Provider: nrp (forced mock). Runs: 2.

## End to end (median of runs, seconds)

| Document | eval/.baseline-ui |
|---|---|
| short | 1.0 (0.9, 1.0) |
| medium | 1.3 (1.2, 1.4) |
| long | 2.1 (1.8, 2.5) |

## Stages (median ms)

### short

| Stage | eval/.baseline-ui |
|---|---:|
| intake_ms | 4 |
| mcp_connect_ms | 566 |
| parse_ms | 692 |
| planning_retrieval_ms | 127 |
| planner_llm_ms | 0 |
| extraction_ms | 18 |
| extract_llm_ms_sum | 0 |
| verification_ms | 6 |
| requote_llm_ms_sum | 0 |
| ranker_ms | 70 |
| ranker_llm_ms_sum | 0 |
| after_last_stage_ms | 0 |
| total_ms | 995 |
| model calls | 0 / 0 |
| calls by agent |  /  |
| prompt tokens | 0 / 0 |
| completion tokens | 0 / 0 |
| reasoning tokens | 0 / 0 |
| total tokens | 0 / 0 |
| findings | 8 / 8 |
| serialize ms | 75.2 / 52.3 |
| response bytes | 4180 / 4180 |
| warm (cache hit) ms | 992 / 781 |

### medium

| Stage | eval/.baseline-ui |
|---|---:|
| intake_ms | 4 |
| mcp_connect_ms | 530 |
| parse_ms | 832 |
| planning_retrieval_ms | 209 |
| planner_llm_ms | 0 |
| extraction_ms | 69 |
| extract_llm_ms_sum | 0 |
| verification_ms | 20 |
| requote_llm_ms_sum | 0 |
| ranker_ms | 71 |
| ranker_llm_ms_sum | 0 |
| after_last_stage_ms | 0 |
| total_ms | 1,314 |
| model calls | 0 / 0 |
| calls by agent |  /  |
| prompt tokens | 0 / 0 |
| completion tokens | 0 / 0 |
| reasoning tokens | 0 / 0 |
| total tokens | 0 / 0 |
| findings | 5 / 5 |
| serialize ms | 40.5 / 48.9 |
| response bytes | 2924 / 2924 |
| warm (cache hit) ms | 1040 / 1053 |

### long

| Stage | eval/.baseline-ui |
|---|---:|
| intake_ms | 4 |
| mcp_connect_ms | 770 |
| parse_ms | 1,591 |
| planning_retrieval_ms | 196 |
| planner_llm_ms | 0 |
| extraction_ms | 124 |
| extract_llm_ms_sum | 0 |
| verification_ms | 16 |
| requote_llm_ms_sum | 0 |
| ranker_ms | 74 |
| ranker_llm_ms_sum | 0 |
| after_last_stage_ms | 0 |
| total_ms | 2,104 |
| model calls | 0 / 0 |
| calls by agent |  /  |
| prompt tokens | 0 / 0 |
| completion tokens | 0 / 0 |
| reasoning tokens | 0 / 0 |
| total tokens | 0 / 0 |
| findings | 0 / 0 |
| serialize ms | 53.9 / 35.3 |
| response bytes | 857 / 857 |
| warm (cache hit) ms | 1343 / 1713 |
