# Pipeline benchmark: compare-live

Generated 2026-11-28T20:33:58.968Z. Provider: nrp. Runs: 2.

## End to end (median of runs, seconds)

| Document | eval/.baseline-ui | packages |
|---|---|---|
| short | 57.0 (54.1, 59.8) | 39.6 (39.7, 39.5) |
| medium | 139.8 (128.7, 151.0) | 89.3 (98.2, 80.4) |
| long | 108.7 (120.6, 96.8) | 75.0 (74.2, 75.8) |

## Stages (median ms)

### short

| Stage | eval/.baseline-ui | packages |
|---|---:|---:|
| intake_ms | 5 | 3 |
| mcp_connect_ms | 537 | 497 |
| parse_ms | 623 | 579 |
| planning_retrieval_ms | 1,469 | 1,714 |
| planner_llm_ms | 1,415 | 1,661 |
| extraction_ms | 22,239 | 22,875 |
| extract_llm_ms_sum | 22,224 | 22,859 |
| verification_ms | 7 | 14 |
| requote_llm_ms_sum | 0 | 0 |
| ranker_ms | 32,615 | 14,430 |
| ranker_llm_ms_sum | 32,592 | 27,678 |
| after_last_stage_ms | 0 | 0 |
| total_ms | 56,980 | 39,627 |
| model calls | 3 / 3 | 4 / 4 |
| calls by agent | planner 1, extract 1, ranker 1 / planner 1, extract 1, ranker 1 | planner 1, extract 1, ranker 2 / planner 1, extract 1, ranker 2 |
| prompt tokens | 2924 / 2931 | 3336 / 3344 |
| completion tokens | 3759 / 4257 | 3612 / 3424 |
| reasoning tokens | 2331 / 2818 | 2500 / 2332 |
| total tokens | 6683 / 7188 | 6948 / 6768 |
| findings | 10 / 10 | 9 / 9 |
| serialize ms | 6.8 / 20.3 | 17.7 / 21.1 |
| response bytes | 5059 / 5093 | 4692 / 4739 |
| warm (cache hit) ms | 582 / 560 | 43 / 24 |

### medium

| Stage | eval/.baseline-ui | packages |
|---|---:|---:|
| intake_ms | 5 | 3 |
| mcp_connect_ms | 715 | 519 |
| parse_ms | 1,016 | 723 |
| planning_retrieval_ms | 8,573 | 8,986 |
| planner_llm_ms | 8,389 | 8,710 |
| extraction_ms | 45,026 | 47,022 |
| extract_llm_ms_sum | 90,702 | 95,819 |
| verification_ms | 9,420 | 10,545 |
| requote_llm_ms_sum | 9,371 | 10,449 |
| ranker_ms | 75,750 | 32,525 |
| ranker_llm_ms_sum | 75,721 | 99,196 |
| after_last_stage_ms | 0 | 0 |
| total_ms | 139,841 | 89,307 |
| model calls | 8 / 8 | 12 / 11 |
| calls by agent | planner 3, extract 3, requote 1, ranker 1 / planner 3, extract 3, requote 1, ranker 1 | planner 3, extract 3, requote 1, ranker 5 / planner 3, extract 3, requote 1, ranker 4 |
| prompt tokens | 18424 / 19607 | 21111 / 19649 |
| completion tokens | 11469 / 12826 | 14586 / 10979 |
| reasoning tokens | 8081 / 9387 | 10848 / 8243 |
| total tokens | 29893 / 32433 | 35697 / 30628 |
| findings | 21 / 20 | 23 / 17 |
| serialize ms | 23.3 / 10.4 | 15.7 / 14.5 |
| response bytes | 9612 / 9531 | 10935 / 8144 |
| warm (cache hit) ms | 675 / 809 | 26 / 46 |

### long

| Stage | eval/.baseline-ui | packages |
|---|---:|---:|
| intake_ms | 4 | 4 |
| mcp_connect_ms | 495 | 613 |
| parse_ms | 921 | 998 |
| planning_retrieval_ms | 7,307 | 8,022 |
| planner_llm_ms | 7,017 | 7,762 |
| extraction_ms | 36,651 | 34,709 |
| extract_llm_ms_sum | 103,183 | 106,701 |
| verification_ms | 8,897 | 6,543 |
| requote_llm_ms_sum | 8,832 | 6,504 |
| ranker_ms | 54,902 | 31,239 |
| ranker_llm_ms_sum | 54,859 | 85,289 |
| after_last_stage_ms | 0 | 0 |
| total_ms | 108,732 | 75,013 |
| model calls | 11 / 10 | 12 / 15 |
| calls by agent | planner 3, extract 6, requote 1, ranker 1 / planner 3, extract 6, ranker 1 | planner 3, extract 6, ranker 3 / planner 3, extract 7, requote 1, ranker 4 |
| prompt tokens | 28517 / 26384 | 27523 / 31237 |
| completion tokens | 12065 / 9277 | 9885 / 13592 |
| reasoning tokens | 8820 / 6795 | 7255 / 10340 |
| total tokens | 40582 / 35661 | 37408 / 44829 |
| findings | 15 / 14 | 16 / 16 |
| serialize ms | 11.3 / 16.6 | 16.6 / 10.2 |
| response bytes | 8759 / 7583 | 8940 / 9498 |
| warm (cache hit) ms | 1090 / 1035 | 28 / 23 |
