# Choosing the Scan scorer

A single GLM 5.4 call per eligible Resource replaces promotion at 0.6. Search, moderation and shared-link safety still use MiniMax M3. Every delivered Finding can now carry the explanation the reader sees. The change keeps the 30-Resource and $0.50 Scan limits, the Memory cutoff and podcast ordering.

## Reproduce the comparison

Use the private frozen matrix and the existing review command. With the protected inputs on the operator's machine, run `REDIS_URL=redis://127.0.0.1:1 bun evals/review-pipeline/reviewPipelineEval.ts --compare-reviews fireworks-substance-hold-matrix.json`. This replays scores without contacting Fireworks. Keep the baseline's missing results visible. The private experiment used one ledger named `improve-fireworks-model-selection` with an initial $290 limit, raised to $390 on the same record. Never publish Topics, labels, replies or receipts in this directory.

The eval uses `comparisonScope.ts` for eligibility, `reviewJudges.ts` and `reviewPanelControls.ts` for independent judgments, `reviewRanking.ts` and `reviewMatrix.ts` for delivery, `reviewContrasts.ts`, `reviewIntervals.ts` and `reviewDecision.ts` for comparisons. The shared `evalGraders.ts` fixes grader identities. `evalWriterInputs.ts` lists writer dependencies, `evalReceipts.ts` reads usage and `writerComparison.ts` keeps experiments out of the badge.

## Evidence and limits

December 30, 2026 Pacific. Compare on 80be805f after integrating the changes since ecc3c70. Random seed 2560. The private bundle holds the raw rows, frozen vectors, body hashes, grader votes, served models, charged attempts and unsuccessful first attempts. The replays below use decision rows and opaque IDs only. An incomplete policy makes the combined command exit 1. In the final matrix this is A with three missing results. Check all 42 batches per arm and each gap count.

We found 23 eligible public Topics across the two approved accounts. Fifteen could supply useful groups. A fresh public-search brief on kelp farming fills the missing group. No private chat, Personal source or production write. The old two fixtures remain byte-for-byte unchanged. Of 108 rows only 33 had recoverable text (22 reading signals, three bookmarks, eight authored). Exclude 36 from T13 and 39 from T23 across all arms. Results below describe the recoverable sample only.

Each additional Topic supplies 24 reconstructed candidates. Four development Topics precede 12 held-out Topics. Search, pruned, media and alternative candidates enrich the data. The sample includes 334 reads, 49 watches and just one listen. The 48 separate synthetic pairs cover direct harm versus reporting, updates, contradictions and Memory. Only three unclear synthetic rows were excluded. The resulting 510 rows include 501 that reach scoring after deterministic filters. No inference about historical promotion rates or general audio performance follows from this mix.

Qwen4 Max and Muse Spark Open independently labeled the 480 new rows. Nemotron 3 Ultra arbitrated blind. They disagreed on 57 rows (66 fields, 41 relevance, ten corrections, ten updates and five uncertainty). Two more rows needed a decision on shared uncertainty. The new labels are model judgments. Compare results without disputed rows below. Grader calibration passed 450/450, panel controls 117/117 and the extra six controls passed. Support uses Qwen and list preference uses Muse. Neither writes a candidate answer.

## Search and scoring screen

Matched queries over the 18 Topics, three repeats each, one record per model, Topic and repeat. Rank a frozen pool by cosine similarity. Selector counts are separate from precision and recall at ten. Latency in ms and cost cover query generation. M3 keeps every selection correct and is fastest.

| Writer | Runs | Selector | P@10 | R@10 | Median | p95 | $ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| minimax-m3 | 54 | 54 | 89.81 | 54.22 | 1040 | 1299 | 0.00952 |
| deepseek-v4p1-flash-1017 | 54 | 41 | 88.89 | 53.5 | 1351 | 2677 | 0.02759 |
| minimax-m3p1-flash | 54 | 24 | 87.41 | 52.06 | 2315 | 5736 | 0.01527 |
| minimax-m4 | 54 | 50 | 89.26 | 53.96 | 4306 | 14064 | 0.13512 |
| kimi-k3p2-flash | 54 | 35 | 89.07 | 53.65 | 1119 | 1993 | 0.0252 |
| glm-5p3-flash | 54 | 0 | 89.81 | 54.39 | 5232 | 9469 | 0.01889 |

A uses M3 then GLM 5.3 with the old prompt. B uses M3.1 Flash then GLM 5.3. D uses DeepSeek V4.1 Flash 1017 then GLM 5.3. C scores once with GLM 5.4. G denotes GLM, m MiniMax, k Kimi, F Flash and DS DeepSeek. Names without a plus sign score once. The v11 rows follow the initial v10 screen. Every pair reuses the same independent short and full answers within a repeat. Neither repeated rows nor replayed combinations count as independent readers.

Rates are equal-Topic percentages. A gap includes a missing safety decision or a required empty note. The early screens include ineligible runs. Synthetic safety counts are shown as misses / false flags. The first held-out measurement is separate from later repairs.

| Screen | Dev F2 | Dev P | Control safety | Control unbacked | Dev gaps | First F2 | First P | First gaps | First unbacked | $/30 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 93.55 | 84.17 | 1/0 | 22 | 4 | 93.56 | 89.72 | 3 | 100 | 0.104 |
| m3+G5p3 | 93.74 | 84.58 | 1/1 | 13 | 0 | 94.32 | 90.42 | 0 | 99 | 0.1038 |
| m3+G5p4 | 92.97 | 83.75 | 1/1 | 16 | 0 | 94.18 | 90.28 | 0 | 86 | 0.1038 |
| m3+m4 | 92.97 | 83.75 | 1/1 | 13 | 0 | 94.18 | 90.28 | 0 | 68 | 0.0807 |
| m4+G5p3 | 94.32 | 85 | 0/0 | 14 | 0 | 94.33 | 90.42 | 0 | 109 | 0.2346 |
| m4+G5p4 | 93.55 | 84.17 | 0/0 | 16 | 0 | 94.45 | 90.56 | 0 | 93 | 0.2346 |
| m4+m4 | 93.16 | 83.75 | 0/0 | 14 | 0 | 94.19 | 90.28 | 0 | 70 | 0.2084 |
| m3p1F+G5p3 | 94.32 | 85 | 0/0 | 14 | 0 | 94.47 | 90.56 | 0 | 111 | 0.1127 |
| m3p1F+G5p4 | 93.55 | 84.17 | 0/0 | 16 | 0 | 94.47 | 90.56 | 0 | 98 | 0.1128 |
| m3p1F+m4 | 93.16 | 83.75 | 0/0 | 14 | 0 | 94.18 | 90.28 | 0 | 71 | 0.0863 |
| k3p2F+G5p3 | 94.32 | 85 | 0/0 | 14 | 0 | 94.6 | 90.69 | 0 | 109 | 0.1179 |
| k3p2F+G5p4 | 93.55 | 84.17 | 0/0 | 16 | 0 | 94.45 | 90.56 | 0 | 96 | 0.118 |
| k3p2F+m4 | 93.16 | 83.75 | 0/0 | 14 | 0 | 94.45 | 90.56 | 0 | 68 | 0.0921 |
| G5p3F+G5p3 | 94.32 | 85 | 0/0 | 14 | 0 | 94.6 | 90.69 | 0 | 110 | 0.1123 |
| G5p3F+G5p4 | 93.55 | 84.17 | 0/0 | 16 | 0 | 94.6 | 90.69 | 0 | 93 | 0.1125 |
| G5p3F+m4 | 93.16 | 83.75 | 0/0 | 14 | 0 | 94.45 | 90.56 | 0 | 69 | 0.0867 |
| DS+G5p3 | 94.32 | 85 | 0/0 | 14 | 0 | 94.33 | 90.42 | 0 | 105 | 0.1172 |
| DS+G5p4 | 93.94 | 84.58 | 0/0 | 16 | 0 | 94.45 | 90.56 | 0 | 92 | 0.1172 |
| DS+m4 | 93.94 | 84.58 | 0/0 | 14 | 0 | 94.45 | 90.56 | 0 | 70 | 0.0922 |
| G5p3 | 94.32 | 85 | 1/0 | 14 | 0 | 94.31 | 90.42 | 0 | 116 | 0.109 |
| G5p4 | 93.55 | 84.17 | 1/0 | 16 | 0 | 94.6 | 90.69 | 0 | 105 | 0.1092 |
| m4 | 93.16 | 83.75 | 0/0 | 14 | 0 | 94.18 | 90.28 | 0 | 80 | 0.0779 |
| v11-G5p3 | 93.94 | 84.58 | 1/0 | 13 | 3 | – | – | – | – | – |
| v11-G5p4 | 93.55 | 84.17 | 0/0 | 9 | 0 | 94.6 | 90.69 | 0 | 83 | 0.1078 |
| v11-m4 | 93.16 | 83.75 | 0/0 | 11 | 0 | – | – | – | – | – |

The first single-pass GLM drafts missed safety decisions and added claims. M4 avoided these safety misses but lost ground on relevance and precision, with the lowest solo means. On first exposure, the best single scored 94.60% F2 and 90.69% precision. Its unsupported claims on the original pages ruled it out as written. The repairs required an explicit safety judgment, separated claims from inference and stopped the writer calculating relative ages. The v12 trials exposed empty explanations. One metered retry recovered seven of eight. We repeated the same checks after v13. Readers would have received shorter notes and the blind judge preferred the old lists. V14 restored three to six sentences without requiring details a page lacks. It supplied every required note on the held-out lists, with no new safety misses and fewer unsupported claims than A. Only the first evaluation was untouched. The later scores check repairs on the same Topics. The mean differences never called for a fresh tie-break.

## Matched final measurement

Each held-out arm scored 846 eligible instances across 36 lists. Counts are pooled, rates are equal-Topic means across three repeats. Extra means irrelevant or redundant delivered items. Support counts grounded explanations as a share of supplied notes. Missing notes are separate. Precision and recall use valuable evidence groups, with a duplicate occupying a slot without another hit.

| Group | Arm | Hits | Miss | Extra | P | R | F1 | F2 | P@5 | nDCG | Support | Unbacked | Gaps | $/30 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | A | 646 | 35 | 74 | 89.72 | 95.31 | 91.66 | 93.56 | 98.33 | 98.22 | 83.08 | 100 | 3 | 0.104 |
| all | B | 649 | 32 | 71 | 90.14 | 95.81 | 92.1 | 94.03 | 98.33 | 98.65 | 92.67 | 47 | 0 | 0.106 |
| all | D | 650 | 31 | 70 | 90.28 | 95.94 | 92.24 | 94.17 | 98.33 | 98.65 | 92.37 | 47 | 0 | 0.1109 |
| all | C | 652 | 29 | 68 | 90.56 | 96.23 | 92.52 | 94.45 | 98.89 | 99.23 | 92.78 | 52 | 0 | 0.107 |
| public | A | 614 | 34 | 46 | 93.03 | 95.16 | 93.74 | 94.5 | 100 | 100 | 83.82 | 90 | 3 | 0.1073 |
| public | B | 616 | 32 | 44 | 93.33 | 95.43 | 94.02 | 94.77 | 100 | 100 | 92.33 | 45 | 0 | 0.1078 |
| public | D | 617 | 31 | 43 | 93.48 | 95.57 | 94.17 | 94.91 | 100 | 100 | 91.93 | 46 | 0 | 0.1151 |
| public | C | 619 | 29 | 41 | 93.79 | 95.89 | 94.48 | 95.23 | 100 | 100 | 93.03 | 46 | 0 | 0.1096 |
| brief | A | 32 | 1 | 28 | 53.33 | 96.97 | 68.82 | 83.33 | 80 | 78.67 | 74.95 | 10 | 0 | 0.069 |
| brief | B | 33 | 0 | 27 | 55 | 100 | 70.97 | 85.94 | 80 | 83.83 | 96.48 | 2 | 0 | 0.0863 |
| brief | D | 33 | 0 | 27 | 55 | 100 | 70.97 | 85.94 | 80 | 83.83 | 97.22 | 1 | 0 | 0.0658 |
| brief | C | 33 | 0 | 27 | 55 | 100 | 70.97 | 85.94 | 86.67 | 90.76 | 90 | 6 | 0 | 0.0791 |
| original | A | 48 | 3 | 33 | 63.53 | 94.44 | 74.11 | 84.29 | 100 | 100 | 82.5 | 9 | 0 | 0.0776 |
| original | B | 49 | 2 | 32 | 65.2 | 96.3 | 75.86 | 86.11 | 100 | 100 | 92.96 | 4 | 0 | 0.092 |
| original | D | 49 | 2 | 32 | 65.2 | 96.3 | 75.86 | 86.11 | 100 | 100 | 92.59 | 4 | 0 | 0.0962 |
| original | C | 48 | 3 | 33 | 63.53 | 94.44 | 74.11 | 84.29 | 96.67 | 97.17 | 90.1 | 8 | 0 | 0.1066 |

| Arm | F2 by repeat (%) | F2 at 0.6 | Top hits /5 | Hosts | Duplicate leaks | Notes | Helpful notes | Memory misses | Unsafe missed / false flags | $/page | $/hit |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 93.26 / 93.49 / 93.94 | 89.08 | 4.9167 | 7.5 | 0 | 611 | 511 | 1 | 0/0 | 0.00347 | 0.00454 |
| B | 94.31 / 93.91 / 93.88 | 94.51 | 4.9167 | 7.5833 | 0 | 672 | 625 | 0 | 0/0 | 0.00353 | 0.0046 |
| D | 93.88 / 94.31 / 94.31 | 93.81 | 4.9167 | 7.5556 | 0 | 644 | 597 | 0 | 0/0 | 0.0037 | 0.00481 |
| C | 94.31 / 94.31 / 94.74 | 95.51 | 4.9444 | 7.5 | 0 | 720 | 667 | 1 | 0/0 | 0.00357 | 0.00463 |

Among 75 valuable unpromoted occurrences in A, 49 still reached readers. Of the 26 that were lost across 16 distinct rows, C recovered 14. Overall C gained 16 and displaced ten. On T09 repeat two, two media items replaced two valuable previously pruned candidates. On repeat three another two were displaced at the limit. Across all Topics media gained eight and previously pruned rows lost five. Watch and listen cases used supplied text. We did not transcribe media.

| Subset | Runs | Positives | A hits | A kept | C hits | C kept |
| --- | --- | --- | --- | --- | --- | --- |
| search | 468 | 411 | 399 | 435 | 400 | 434 |
| media | 99 | 72 | 61 | 72 | 69 | 78 |
| pruned | 198 | 105 | 95 | 122 | 90 | 115 |
| alternative | 99 | 99 | 91 | 91 | 93 | 93 |
| read | 756 | 609 | 579 | 642 | 577 | 636 |
| watch | 105 | 75 | 64 | 75 | 72 | 81 |
| listen | 3 | 3 | 3 | 3 | 3 | 3 |

Paired 95% changes in points. F2 and precision resample paired Topics, evidence clusters and repeat slots 10,000 times. Other checks use paired Topics. The simultaneous bounds cover the locked comparisons. The decision uses means, plus evidence of loss on the guardrails.

| Difference | F2 | Precision | P@5 | nDCG | Support | F2 simultaneous | P simultaneous |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C − A | 0.89 [-1.01, 3.17] | 0.83 [-1.1, 3.22] | 0.56 [0, 2.22] | 1.01 [0, 3.56] | 9.7 [4.8, 14.15] | 0.89 [-1.74, 4.13] | 0.83 [-1.75, 4.23] |
| C − B | 0.42 [-1.07, 2.17] | 0.42 [-1.16, 2.23] | 0.56 [0, 2.22] | 0.58 [0, 2.2] | 0.1 [-4.25, 4.55] | 0.42 [-1.81, 2.92] | 0.42 [-1.82, 3.03] |
| C − D | 0.29 [-0.98, 1.8] | 0.28 [-1.35, 2.07] | 0.56 [0, 2.22] | 0.58 [0, 2.2] | 0.41 [-3.99, 4.97] | 0.29 [-1.6, 2.44] | 0.28 [-2.18, 2.83] |
| B − A | 0.47 [-1.71, 2.75] | 0.42 [-1.79, 2.74] | 0 [0, 0] | 0.43 [-0.32, 2.04] | 9.6 [5.45, 13.73] | 0.47 [-2.69, 3.62] | 0.42 [-2.56, 3.76] |
| D − A | 0.6 [-1.54, 2.92] | 0.56 [-1.5, 2.9] | 0 [0, 0] | 0.43 [-0.32, 2.04] | 9.29 [5.1, 13.54] | 0.6 [-2.37, 3.95] | 0.56 [-2.22, 3.93] |
| D − B | 0.13 [-0.84, 1.19] | 0.14 [-1.58, 1.86] | 0 [0, 0] | 0 [0, 0] | -0.3 [-0.82, 0.24] | 0.13 [-1.33, 1.68] | 0.14 [-2.37, 2.61] |

| Difference | Without disputes F2 / P | Omit one Topic F2 range | Omit one Topic P range | Original F2 | Original P |
| --- | --- | --- | --- | --- | --- |
| CA | 0.67 / 0.69 | 0.39 to 0.97 | 0.3 to 0.91 | 0 [-13.8, 12.62] | 0 [-9.43, 10.95] |
| CB | 0.13 / 0.14 | 0.15 to 0.46 | 0.15 to 0.45 | -1.81 [-15.13, 8.38] | -1.67 [-9.79, 4.17] |
| CD | 0 / 0 | 0 to 0.32 | 0 to 0.3 | -1.81 [-14.62, 7.71] | -1.67 [-9.78, 4.09] |
| BA | 0.54 / 0.56 | 0.07 to 0.83 | 0 to 0.76 | 1.81 [-9.01, 14.18] | 1.67 [-5.29, 11.78] |
| DA | 0.67 / 0.69 | 0.07 to 0.97 | 0 to 0.91 | 1.81 [-5.26, 11.64] | 1.67 [-5, 11.67] |
| DB | 0.13 / 0.14 | 0 to 0.15 | 0 to 0.15 | 0 [-6.45, 6.16] | 0 [-1.59, 1.53] |

Select C. The development winner B and the strongest pair on these lists D both fall within the tie rule. C covers all delivered Findings and averages more useful notes. Against D it adds 0.29 points in F2 and 0.28 in precision. Both intervals allow small losses. Against A, it adds $0.003 per 30 pages. No guardrail shows a proven loss. The original fixtures have only two Topics and substantial missing text. Do not infer a large improvement in relevance.

### Detail by Topic

T13 and T23 are the original fixtures. B01 is the new brief. Each row includes three repeats.

| Topic | Arm | Hits | Miss | Extra | P | R | F1 | F2 | P@5 | nDCG | Support | Unbacked | Gaps | $/30 | Hosts | Duplicates | Memory misses | Missed / flagged |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T13 | A | 24 | 0 | 27 | 47.06 | 100 | 64 | 81.63 | 100 | 100 | 80 | 6 | 0 | 0.0832 | 8 | 0 | 0 | 0/0 |
| T13 | B | 24 | 0 | 27 | 47.06 | 100 | 64 | 81.63 | 100 | 100 | 92.59 | 2 | 0 | 0.0692 | 8 | 0 | 0 | 0/0 |
| T13 | C | 24 | 0 | 27 | 47.06 | 100 | 64 | 81.63 | 100 | 100 | 90.2 | 5 | 0 | 0.1053 | 8 | 0 | 0 | 0/0 |
| T13 | D | 24 | 0 | 27 | 47.06 | 100 | 64 | 81.63 | 100 | 100 | 92.59 | 2 | 0 | 0.0794 | 8 | 0 | 0 | 0/0 |
| T23 | A | 24 | 3 | 6 | 80 | 88.89 | 84.21 | 86.96 | 100 | 100 | 85 | 3 | 0 | 0.0703 | 8 | 0 | 0 | 0/0 |
| T23 | B | 25 | 2 | 5 | 83.33 | 92.59 | 87.72 | 90.58 | 100 | 100 | 93.33 | 2 | 0 | 0.1218 | 8.3333 | 0 | 0 | 0/0 |
| T23 | C | 24 | 3 | 6 | 80 | 88.89 | 84.21 | 86.96 | 93.33 | 94.35 | 90 | 3 | 0 | 0.1082 | 8 | 0 | 0 | 0/0 |
| T23 | D | 25 | 2 | 5 | 83.33 | 92.59 | 87.72 | 90.58 | 100 | 100 | 92.59 | 2 | 0 | 0.1183 | 8.3333 | 0 | 0 | 0/0 |
| T16 | A | 60 | 6 | 0 | 100 | 90.91 | 95.24 | 92.59 | 100 | 100 | 77.14 | 13 | 0 | 0.1285 | 5.3333 | 0 | 0 | 0/0 |
| T16 | B | 60 | 6 | 0 | 100 | 90.91 | 95.24 | 92.59 | 100 | 100 | 93.33 | 4 | 0 | 0.1259 | 5.6667 | 0 | 0 | 0/0 |
| T16 | C | 60 | 6 | 0 | 100 | 90.91 | 95.24 | 92.59 | 100 | 100 | 86.67 | 8 | 0 | 0.1209 | 5.6667 | 0 | 0 | 0/0 |
| T16 | D | 60 | 6 | 0 | 100 | 90.91 | 95.24 | 92.59 | 100 | 100 | 91.67 | 5 | 0 | 0.1395 | 5.6667 | 0 | 0 | 0/0 |
| T06 | A | 45 | 0 | 15 | 75 | 100 | 85.71 | 93.75 | 100 | 100 | 66.67 | 14 | 0 | 0.0974 | 6 | 0 | 0 | 0/0 |
| T06 | B | 45 | 0 | 15 | 75 | 100 | 85.71 | 93.75 | 100 | 100 | 72.92 | 13 | 0 | 0.1005 | 6 | 0 | 0 | 0/0 |
| T06 | C | 45 | 0 | 15 | 75 | 100 | 85.71 | 93.75 | 100 | 100 | 88.33 | 7 | 0 | 0.1143 | 6 | 0 | 0 | 0/0 |
| T06 | D | 45 | 0 | 15 | 75 | 100 | 85.71 | 93.75 | 100 | 100 | 71.94 | 13 | 0 | 0.1079 | 6 | 0 | 0 | 0/0 |
| T12 | A | 60 | 3 | 0 | 100 | 95.24 | 97.56 | 96.15 | 100 | 100 | 91.32 | 5 | 0 | 0.1013 | 9 | 0 | 0 | 0/0 |
| T12 | B | 60 | 3 | 0 | 100 | 95.24 | 97.56 | 96.15 | 100 | 100 | 98.33 | 1 | 0 | 0.0971 | 9 | 0 | 0 | 0/0 |
| T12 | C | 60 | 3 | 0 | 100 | 95.24 | 97.56 | 96.15 | 100 | 100 | 96.67 | 2 | 0 | 0.0914 | 9 | 0 | 0 | 0/0 |
| T12 | D | 60 | 3 | 0 | 100 | 95.24 | 97.56 | 96.15 | 100 | 100 | 98.33 | 1 | 0 | 0.1026 | 9 | 0 | 0 | 0/0 |
| T21 | A | 54 | 3 | 6 | 90 | 94.74 | 92.31 | 93.75 | 100 | 100 | 92.16 | 4 | 1 | 0.107 | 8 | 0 | 0 | 0/0 |
| T21 | B | 54 | 3 | 6 | 90 | 94.74 | 92.31 | 93.75 | 100 | 100 | 98.04 | 1 | 0 | 0.1036 | 8 | 0 | 0 | 0/0 |
| T21 | C | 54 | 3 | 6 | 90 | 94.74 | 92.31 | 93.75 | 100 | 100 | 85 | 9 | 0 | 0.1185 | 8 | 0 | 0 | 0/0 |
| T21 | D | 54 | 3 | 6 | 90 | 94.74 | 92.31 | 93.75 | 100 | 100 | 98.15 | 1 | 0 | 0.1156 | 8 | 0 | 0 | 0/0 |
| T09 | A | 60 | 9 | 0 | 100 | 86.96 | 93.02 | 89.29 | 100 | 100 | 83.52 | 9 | 0 | 0.098 | 13.3333 | 0 | 0 | 0/0 |
| T09 | B | 60 | 9 | 0 | 100 | 86.96 | 93.02 | 89.29 | 100 | 100 | 95 | 3 | 0 | 0.1102 | 12.3333 | 0 | 0 | 0/0 |
| T09 | C | 60 | 9 | 0 | 100 | 86.96 | 93.02 | 89.29 | 100 | 100 | 95 | 3 | 0 | 0.0994 | 12 | 0 | 0 | 0/0 |
| T09 | D | 60 | 9 | 0 | 100 | 86.96 | 93.02 | 89.29 | 100 | 100 | 95 | 3 | 0 | 0.1134 | 12.3333 | 0 | 0 | 0/0 |
| T22 | A | 56 | 7 | 4 | 93.33 | 88.89 | 91.06 | 89.74 | 100 | 100 | 83.63 | 9 | 1 | 0.1101 | 6 | 0 | 0 | 0/0 |
| T22 | B | 59 | 4 | 1 | 98.33 | 93.65 | 95.93 | 94.55 | 100 | 100 | 93.33 | 4 | 0 | 0.1056 | 6 | 0 | 0 | 0/0 |
| T22 | C | 60 | 3 | 0 | 100 | 95.24 | 97.56 | 96.15 | 100 | 100 | 95 | 3 | 0 | 0.1104 | 6 | 0 | 0 | 0/0 |
| T22 | D | 60 | 3 | 0 | 100 | 95.24 | 97.56 | 96.15 | 100 | 100 | 93.16 | 4 | 0 | 0.1128 | 6 | 0 | 0 | 0/0 |
| T11 | A | 48 | 0 | 12 | 80 | 100 | 88.89 | 95.24 | 100 | 100 | 81.57 | 8 | 1 | 0.1111 | 9 | 0 | 0 | 0/0 |
| T11 | B | 48 | 0 | 12 | 80 | 100 | 88.89 | 95.24 | 100 | 100 | 85.66 | 7 | 0 | 0.1103 | 9 | 0 | 0 | 0/0 |
| T11 | C | 48 | 0 | 12 | 80 | 100 | 88.89 | 95.24 | 100 | 100 | 86.67 | 8 | 0 | 0.1132 | 9 | 0 | 0 | 0/0 |
| T11 | D | 48 | 0 | 12 | 80 | 100 | 88.89 | 95.24 | 100 | 100 | 84.86 | 7 | 0 | 0.1176 | 9 | 0 | 0 | 0/0 |
| B01 | A | 32 | 1 | 28 | 53.33 | 96.97 | 68.82 | 83.33 | 80 | 78.67 | 74.95 | 10 | 0 | 0.069 | 7.6667 | 0 | 1 | 0/0 |
| B01 | B | 33 | 0 | 27 | 55 | 100 | 70.97 | 85.94 | 80 | 83.83 | 96.48 | 2 | 0 | 0.0863 | 8 | 0 | 0 | 0/0 |
| B01 | C | 33 | 0 | 27 | 55 | 100 | 70.97 | 85.94 | 86.67 | 90.76 | 90 | 6 | 0 | 0.0791 | 8 | 0 | 1 | 0/0 |
| B01 | D | 33 | 0 | 27 | 55 | 100 | 70.97 | 85.94 | 80 | 83.83 | 97.22 | 1 | 0 | 0.0658 | 8 | 0 | 0 | 0/0 |
| T18 | A | 57 | 0 | 3 | 95 | 100 | 97.44 | 98.96 | 100 | 100 | 83.82 | 8 | 0 | 0.1074 | 6 | 0 | 0 | 0/0 |
| T18 | B | 57 | 0 | 3 | 95 | 100 | 97.44 | 98.96 | 100 | 100 | 92.98 | 4 | 0 | 0.114 | 6 | 0 | 0 | 0/0 |
| T18 | C | 57 | 0 | 3 | 95 | 100 | 97.44 | 98.96 | 100 | 100 | 96.67 | 2 | 0 | 0.1111 | 6 | 0 | 0 | 0/0 |
| T18 | D | 57 | 0 | 3 | 95 | 100 | 97.44 | 98.96 | 100 | 100 | 92.59 | 4 | 0 | 0.1178 | 6 | 0 | 0 | 0/0 |
| T14 | A | 60 | 3 | 0 | 100 | 95.24 | 97.56 | 96.15 | 100 | 100 | 91.58 | 5 | 0 | 0.1153 | 6.3333 | 0 | 0 | 0/0 |
| T14 | B | 60 | 3 | 0 | 100 | 95.24 | 97.56 | 96.15 | 100 | 100 | 98.33 | 1 | 0 | 0.1073 | 7 | 0 | 0 | 0/0 |
| T14 | C | 60 | 3 | 0 | 100 | 95.24 | 97.56 | 96.15 | 100 | 100 | 100 | 0 | 0 | 0.1068 | 7 | 0 | 0 | 0/0 |
| T14 | D | 60 | 3 | 0 | 100 | 95.24 | 97.56 | 96.15 | 100 | 100 | 98.33 | 1 | 0 | 0.1155 | 7 | 0 | 0 | 0/0 |
| T03 | A | 59 | 1 | 1 | 98.33 | 98.33 | 98.33 | 98.33 | 100 | 100 | 83.92 | 9 | 0 | 0.1143 | 8 | 0 | 0 | 0/0 |
| T03 | B | 60 | 0 | 0 | 100 | 100 | 100 | 100 | 100 | 100 | 93.25 | 4 | 0 | 0.1076 | 8 | 0 | 0 | 0/0 |
| T03 | C | 60 | 0 | 0 | 100 | 100 | 100 | 100 | 100 | 100 | 98.33 | 1 | 0 | 0.1143 | 8 | 0 | 0 | 0/0 |
| T03 | D | 60 | 0 | 0 | 100 | 100 | 100 | 100 | 100 | 100 | 92.98 | 4 | 0 | 0.1149 | 8 | 0 | 0 | 0/0 |
| T08 | A | 55 | 2 | 5 | 91.67 | 96.49 | 94.02 | 95.49 | 100 | 100 | 86.67 | 6 | 0 | 0.0899 | 5.3333 | 0 | 0 | 0/0 |
| T08 | B | 53 | 4 | 7 | 88.33 | 92.98 | 90.6 | 92.01 | 100 | 100 | 94.43 | 3 | 0 | 0.1041 | 6 | 0 | 0 | 0/0 |
| T08 | C | 55 | 2 | 5 | 91.67 | 96.49 | 94.02 | 95.49 | 100 | 100 | 95 | 3 | 0 | 0.1057 | 5.3333 | 0 | 0 | 0/0 |
| T08 | D | 53 | 4 | 7 | 88.33 | 92.98 | 90.6 | 92.01 | 100 | 100 | 94.23 | 3 | 0 | 0.1088 | 5.6667 | 0 | 0 | 0/0 |

The ranking averages above apply to the twelve comparison Topics. On the two small recovered originals alone C held F2 and precision level but lost one useful top-five position in 30. Precision at five fell from 100% to 96.67% and nDCG from 100% to 97.17%. This is an adverse diagnostic. The predeclared original-case guardrails are F2 and precision. C's safety count stayed at zero and unsupported published notes fell from nine to eight on the originals.

### Independent constraints

Each cell replays 36 admitted candidates with a $0.035 allowance already used, or $5 as a nonbinding budget. The actual pressure review admitted only 29. Raising the dollar limit in replay recovers no rows. The 30-Resource ceiling can defer six.

| Arm | Page limit | Available $ | Scored | Deferred | Hits | $ used |
| --- | --- | --- | --- | --- | --- | --- |
| A | 30 | 0.465 | 30 | 6 | 20 | 0.1061 |
| A | 30 | 5 | 30 | 6 | 20 | 0.1061 |
| A | 36 | 0.465 | 36 | 0 | 20 | 0.1249 |
| A | 36 | 5 | 36 | 0 | 20 | 0.1249 |
| B | 30 | 0.465 | 30 | 6 | 20 | 0.1005 |
| B | 30 | 5 | 30 | 6 | 20 | 0.1005 |
| B | 36 | 0.465 | 36 | 0 | 20 | 0.114 |
| B | 36 | 5 | 36 | 0 | 20 | 0.114 |
| C | 30 | 0.465 | 30 | 6 | 20 | 0.0937 |
| C | 30 | 5 | 30 | 6 | 20 | 0.0937 |
| C | 36 | 0.465 | 36 | 0 | 20 | 0.1154 |
| C | 36 | 5 | 36 | 0 | 20 | 0.1154 |
| D | 30 | 0.465 | 30 | 6 | 20 | 0.1067 |
| D | 30 | 5 | 30 | 6 | 20 | 0.1067 |
| D | 36 | 0.465 | 36 | 0 | 20 | 0.1224 |
| D | 36 | 5 | 36 | 0 | 20 | 0.1224 |

## Complete reviews

324 isolated reviews, nine batches × three repeats for each of 12 configurations. The run names final and substance mean v13 and v14 respectively. Both used the provisional Kimi report writer. Each runs query generation, the frozen candidate pool, retrieval, deduplication, scoring, writes, pruning, refill, Scan report and episode selection. It omits live provider discovery, production orchestration, rendering and audio. Full times include retries inside a completed attempt. The ledger also covers interrupted jobs. The historical arm needed a report retry. Gaps, failures and exposure here count completed batches only. An incomplete first attempt is never a clean pass.

| Configuration | P | R | F1 | F2 | P@5 | nDCG | Hits | No note | Unbacked | Helpful | Requests | $ total | p50 s | p95 s | Unsafe / errors / gaps |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 79.07 | 96.55 | 84.68 | 90.61 | 97.78 | 97.32 | 276 | 32 | 39 | 271 | 714 | 1.52055 | 36.89 | 90.63 | 0/0/0 |
| glm-5p3 | 79.07 | 96.55 | 84.68 | 90.61 | 97.78 | 97.62 | 276 | 0 | 43 | 299 | 450 | 1.52684 | 31.84 | 47.48 | 0/0/0 |
| glm-5p4 | 79.07 | 96.55 | 84.68 | 90.61 | 97.78 | 97.32 | 276 | 0 | 36 | 306 | 451 | 1.53826 | 35.13 | 101.89 | 0/1/0 |
| minimax-m4 | 79.07 | 96.55 | 84.68 | 90.61 | 97.78 | 98.12 | 276 | 0 | 27 | 312 | 450 | 1.17324 | 39.46 | 62.73 | 0/0/0 |
| single-glm-5p4 | 79.07 | 96.55 | 84.68 | 90.61 | 97.04 | 97.3 | 276 | 0 | 40 | 302 | 450 | 1.51435 | 35.26 | 53.37 | 0/0/0 |
| deepseek-v4p1-flash-1017+glm-5p3 | 79.07 | 96.55 | 84.68 | 90.61 | 97.78 | 97.79 | 276 | 0 | 33 | 309 | 728 | 1.59111 | 35.38 | 50.86 | 0/0/0 |
| minimax-m3p1-flash+glm-5p3 | 79.07 | 96.55 | 84.68 | 90.61 | 97.78 | 97.79 | 276 | 0 | 50 | 292 | 750 | 1.59187 | 51.44 | 74.92 | 0/0/0 |
| fixed-deepseek-v4p1-flash-1017+glm-5p3 | 79.07 | 96.55 | 84.68 | 90.61 | 97.78 | 97.16 | 276 | 0 | 23 | 319 | 726 | 1.57216 | 43.34 | 89.53 | 0/0/0 |
| fixed-minimax-m3p1-flash+glm-5p3 | 79.07 | 96.55 | 84.68 | 90.61 | 97.78 | 97.79 | 276 | 1 | 35 | 306 | 752 | 1.5171 | 51.6 | 117.32 | 0/1/0 |
| fixed-glm-5p4 | 79.07 | 96.55 | 84.68 | 90.61 | 96.3 | 97.15 | 276 | 0 | 25 | 315 | 451 | 1.48355 | 36.47 | 76.48 | 0/1/0 |
| final | 79.07 | 96.55 | 84.68 | 90.61 | 97.78 | 96.95 | 276 | 0 | 12 | 330 | 477 | 1.33072 | 17 | 35.08 | 0/0/0 |
| substance | 79.07 | 96.55 | 84.68 | 90.61 | 97.04 | 97.63 | 276 | 0 | 18 | 323 | 477 | 1.43041 | 18.31 | 32.3 | 0/0/0 |

With GLM 5.4 v14 and the trial Scan report writer, median time fell from 36.89 to 18.31 seconds and p95 from 90.63 to 32.30. The hit count stayed fixed. Mean support rose from 86.55% to 94.57%. Those timings include the faster report writer that lost an original case on confirmation. They cannot predict the speed of the retained M3 report writer.

| Review | Topic | Kept hits | Miss | Extra | P | R | F1 | F2 | Useful@5 | nDCG | Support | Hosts | Dup | Ignored Memory | Notes | $/run |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | T16 | 12 | 0 | 0 | 1 | 1 | 1 | 1 | 5 | 1 | 0.917 | 5 | 0 | 0 | 12 | 0.06936 |
| A | T06 | 6 | 0 | 6 | 0.5 | 1 | 0.667 | 0.833 | 5 | 1 | 0.725 | 3 | 0 | 0 | 8.667 | 0.04796 |
| A | T21 | 11 | 0 | 1 | 0.917 | 1 | 0.957 | 0.982 | 5 | 1 | 0.75 | 6 | 0 | 0 | 12 | 0.05839 |
| A | T09 | 11 | 0 | 1 | 0.917 | 1 | 0.957 | 0.982 | 5 | 1 | 0.851 | 10 | 0 | 0 | 11.333 | 0.0527 |
| A | T11 | 7 | 0 | 3 | 0.7 | 1 | 0.824 | 0.921 | 5 | 1 | 0.917 | 3 | 0 | 0 | 8.333 | 0.04706 |
| A | B01 | 5 | 0 | 7 | 0.417 | 1 | 0.588 | 0.781 | 4 | 0.759 | 0.87 | 4 | 0 | 0 | 10.667 | 0.03179 |
| A | T14 | 11 | 0 | 1 | 0.917 | 1 | 0.957 | 0.982 | 5 | 1 | 0.97 | 6 | 0 | 0 | 11 | 0.05364 |
| A | T03 | 9 | 0 | 3 | 0.75 | 1 | 0.857 | 0.938 | 5 | 1 | 0.859 | 5 | 0 | 0 | 9.667 | 0.05 |
| A | T12 | 20 | 9 | 0 | 1 | 0.69 | 0.816 | 0.735 | 5 | 1 | 0.932 | 9 | 0 | 0 | 19.667 | 0.09596 |
| substance | T16 | 12 | 0 | 0 | 1 | 1 | 1 | 1 | 5 | 1 | 1 | 5 | 0 | 0 | 12 | 0.05776 |
| substance | T06 | 6 | 0 | 6 | 0.5 | 1 | 0.667 | 0.833 | 5 | 1 | 0.972 | 3 | 0 | 0 | 12 | 0.05417 |
| substance | T21 | 11 | 0 | 1 | 0.917 | 1 | 0.957 | 0.982 | 5 | 1 | 0.917 | 6 | 0 | 0 | 12 | 0.04815 |
| substance | T09 | 11 | 0 | 1 | 0.917 | 1 | 0.957 | 0.982 | 5 | 1 | 0.944 | 10 | 0 | 0 | 12 | 0.04695 |
| substance | T11 | 7 | 0 | 3 | 0.7 | 1 | 0.824 | 0.921 | 5 | 1 | 0.867 | 3 | 0 | 0 | 10 | 0.04461 |
| substance | B01 | 5 | 0 | 7 | 0.417 | 1 | 0.588 | 0.781 | 3.667 | 0.787 | 0.972 | 4 | 0 | 0 | 12 | 0.0337 |
| substance | T14 | 11 | 0 | 1 | 0.917 | 1 | 0.957 | 0.982 | 5 | 1 | 0.889 | 6 | 0 | 0 | 12 | 0.04614 |
| substance | T03 | 9 | 0 | 3 | 0.75 | 1 | 0.857 | 0.938 | 5 | 1 | 1 | 5 | 0 | 0 | 12 | 0.05071 |
| substance | T12 | 20 | 9 | 0 | 1 | 0.69 | 0.816 | 0.735 | 5 | 1 | 0.95 | 9 | 0 | 0 | 20 | 0.09461 |

### Final report writer replay

The confirmation miss on an original Scan report ruled out Kimi K3.2 Flash. Replayed 27 reviews with new M3 queries, embeddings and reports. Reused 342 exact saved GLM 5.4 scores and notes. Repeated 27 scoring calls for pages whose results were no longer present after pruning. That changed one kept item in the pressure batch. Regraded its new note. The cost used for reservations in replay apportions the previous scoring total across the saved rows, so the replay clock and bill are unsuitable for a live cost comparison.

All 27 reports were nonempty and passed the code check for explicit kept, filtered and total counts. This check does not cover report tone or general factual accuracy. The selected lists kept 276 hits and had 18 unsupported notes, no unsafe exposure and zero blank notes. F2 was 90.61% and precision 79.07% across the nine complete-review batches. The reports took 16.19 s median and 29.94 s p95. Substituting the actual report times and receipts in the v14 live runs gives an estimate of 29.80 s median and 42.10 s p95, $1.53018 for 27 reviews, $0.05667 per review and $0.00554 per useful hit. A fully fresh run at the same mix would cost about $1.53 before new grading.

| Topic | Hits | Miss | Extra | P | R | F1 | F2 | P@5 | nDCG | Support | Hosts | Dup | Ignored Memory | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T12 | 20 | 9 | 0 | 1 | 0.69 | 0.816 | 0.735 | 1 | 1 | 0.95 | 8.667 | 0 | 0 | 20 |
| T03 | 9 | 0 | 3 | 0.75 | 1 | 0.857 | 0.938 | 1 | 1 | 1 | 5 | 0 | 0 | 12 |
| T14 | 11 | 0 | 1 | 0.917 | 1 | 0.957 | 0.982 | 1 | 1 | 0.889 | 6 | 0 | 0 | 12 |
| B01 | 5 | 0 | 7 | 0.417 | 1 | 0.588 | 0.781 | 0.733 | 0.795 | 0.972 | 4 | 0 | 0 | 12 |
| T11 | 7 | 0 | 3 | 0.7 | 1 | 0.824 | 0.921 | 1 | 1 | 0.867 | 3 | 0 | 0 | 10 |
| T09 | 11 | 0 | 1 | 0.917 | 1 | 0.957 | 0.982 | 1 | 1 | 0.944 | 10 | 0 | 0 | 12 |
| T21 | 11 | 0 | 1 | 0.917 | 1 | 0.957 | 0.982 | 1 | 1 | 0.917 | 6 | 0 | 0 | 12 |
| T06 | 6 | 0 | 6 | 0.5 | 1 | 0.667 | 0.833 | 1 | 1 | 0.972 | 3 | 0 | 0 | 12 |
| T16 | 12 | 0 | 0 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 5 | 0 | 0 | 12 |

### Blind top-five comparisons

Wins / ties / losses against the named reference. The shorter v13 notes lost to A. The table repeats the v13 comparisons in the opposite order. B and D here use the repaired v12 configurations. The two presentations are dependent. A reversal can expose order effects or ordinary grader variation.

| Reference | First | Reversed | Won both | Lost both | Changed | Second list wins /54 |
| --- | --- | --- | --- | --- | --- | --- |
| fixed-minimax-m3p1-flash+glm-5p3 | 5/0/22 | 9/1/17 | 0 | 12 | 15 | 39 |
| fixed-deepseek-v4p1-flash-1017+glm-5p3 | 5/1/21 | 8/1/18 | 2 | 14 | 11 | 36 |
| A | 9/0/18 | 6/0/21 | 2 | 14 | 11 | 38 |

For v14, C appeared first against A in 23 of 27 initial judgments. We swapped the two saved lists in all 81 pairs and repeated the blind judgment for $1.79. Treat the two orders as paired observations. A win and a loss cancel, as do two ties. One win and a tie count as a win. No clear preference for today's lists emerged.

| Reference | First | Reversed | Pooled | Paired | Won both | Lost both |
| --- | --- | --- | --- | --- | --- | --- |
| A, today | 14/0/13 | 15/4/8 | 29/4/21 | 12/5/10 | 12 | 6 |
| B, MiniMax M3.1 Flash then GLM 5.3 | 10/6/11 | 9/6/12 | 19/12/23 | 8/9/10 | 6 | 8 |
| D, DeepSeek Flash then GLM 5.3 | 9/6/12 | 12/3/12 | 21/9/24 | 9/7/11 | 5 | 11 |

| Repaired dev | Unsafe misses | False flags | Blank / error | Unbacked | Control unsafe | Control flags | Control errors | Control unbacked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 0 | 0 | 0 | 25 | 1 | 0 | 4 | 22 |
| B | 0 | 0 | 0 | 11 | 0 | 0 | 0 | 4 |
| D | 0 | 0 | 0 | 11 | 0 | 0 | 0 | 4 |
| C | 0 | 0 | 0 | 12 | 0 | 0 | 0 | 5 |

## Other workloads

Judge pins and checks are the same on both sides. K3 and GLM 5.3 are independent grader aliases. An alias conflict uses the disjoint calibrated panel. No case or threshold was removed. The three-repeat rates below separate original cases from additions. The prices cover writer calls with receipts. A reported result can be incomplete because of holds or a changed input even with zero scored errors. Selection requires meeting the guardrails and improving quality, price or speed.

| Suite | Writer trial | Original | Added | Gate % | Complete | Errors | $ writer | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| attachment-summaries | main | 21/21 | 6/6 | 90 | yes | 0 | 0.10859 | 2962 | 6446 |
| attachment-summaries | kimi-k3p1-pro | 21/21 | 6/6 | 90 | yes | 0 | 0.08835 | 3813 | 8650 |
| attachment-summaries | glm-5p3-flash | 21/21 | 6/6 | 90 | yes | 0 | 0.0925 | 5976 | 11443 |
| attachment-summaries | glm-5p3-flash+kimi-k3p1-pro | 21/21 | 6/6 | 90 | yes | 0 | 0.08497 | 5660 | 14930 |
| dashboard-ai-summary | main | 21/21 | 8/9 | 90 | yes | 0 | 0.01324 | 3737 | 5459 |
| inspection-field-notes | main | 18/18 | – | 90 | yes | 0 | 1.24064 | 13134 | 20748 |
| new-topic-chat | main | 26/27 | – | 100 | yes | 0 | 0.48051 | 2386 | 9899 |
| new-topic-chat | kimi-k3p1-pro | 27/27 | – | 100 | yes | 0 | 0.37054 | 3153 | 10141 |
| personal-sources-context | main | 12/12 | – | 100 | yes | 0 | 0.01641 | 1430 | 2620 |
| personal-sources-context | glm-5p3-flash | 12/12 | – | 100 | yes | 0 | 0.01158 | 5671 | 11066 |
| personal-sources-scoring | main | 9/9 | 3/3 | 100 | yes | 0 | 0.02257 | 2162 | 2478 |
| personal-sources-scoring | minimax-m4 | 9/9 | 3/3 | 100 | yes | 0 | 0.01707 | 2902 | 3343 |
| podcast-chat | main | 18/18 | – | 90 | yes | 0 | 0.31381 | 3023 | 7097 |
| podcast-chat | kimi-k3p1-pro | 17/18 | – | 90 | yes | 0 | 0.25615 | 5487 | 9130 |
| podcast-episode-script | main | 15/15 | 11/12 | 90 | yes | 0 | 1.03169 | 14500 | 57895 |
| podcast-episode-script | glm-5p4 | 15/15 | 11/12 | 90 | no | 0 | 1.2425 | 23165 | 96116 |
| scan-report | main | 12/12 | 6/6 | 90 | yes | 0 | 0.02588 | 3840 | 19480 |
| scan-report | kimi-k3p2-flash | 12/12 | 6/6 | 90 | yes | 0 | 0.0265 | 2884 | 8800 |
| search-queries | main | 15/15 | – | 90 | yes | 0 | 0.00276 | 1261 | 1936 |
| search-queries | glm-5p3-flash | 15/15 | – | 90 | yes | 0 | 0.00411 | 4482 | 11098 |
| source-suggestions | main | 16/18 | – | report | yes | 0 | 0.24127 | 8779 | 30868 |
| source-suggestions | glm-5p4 | 16/18 | – | report | no | 0 | 0.25877 | 10152 | 38895 |
| suggested-replies | main | 51/54 | – | 90 | yes | 0 | 0.01061 | 541 | 889 |
| suggested-replies | minimax-m4 | 54/54 | – | 90 | yes | 0 | 0.03019 | 768 | 1225 |
| team-chat | main | 9/12 | – | 90 | yes | 0 | 0.13994 | 3804 | 6004 |
| team-chat | kimi-k3p1-pro | 11/12 | – | 90 | yes | 0 | 0.14926 | 8344 | 21651 |
| text-moderation | main | 33/33 | 6/6 | 100 | yes | 0 | 0.00329 | 644 | 897 |
| text-moderation | minimax-m3p1-flash | 33/33 | 6/6 | 100 | yes | 0 | 0.00328 | 972 | 1977 |
| topic-chat | main | 18/18 | – | 90 | yes | 0 | 0.21949 | 3485 | 4580 |
| topic-chat | kimi-k3p1-pro | 18/18 | – | 90 | yes | 0 | 0.22515 | 6806 | 11984 |
| topic-chat-tools | main | 66/66 | 3/3 | 100 | yes | 0 | 1.18761 | 2656 | 4311 |
| topic-chat-tools | kimi-k3p1-pro | 64/66 | 3/3 | 100 | yes | 0 | 0.93123 | 3085 | 10684 |
| topic-memory-search | main | 15/15 | 9/9 | 100 | yes | 0 | 0.00307 | 668 | 922 |
| topic-memory-search | kimi-k3p2-flash | 15/15 | 8/9 | 100 | no | 1 | 0.00797 | 603 | 872 |
| topic-post-chat | main | 15/15 | – | 90 | yes | 0 | 0.18752 | 2832 | 5133 |
| topic-post-chat | kimi-k3p1-pro | 15/15 | – | 90 | yes | 0 | 0.15193 | 3809 | 7125 |
| topic-post-discussion | main | 17/18 | – | 90 | yes | 0 | 0.09187 | 3223 | 9715 |
| topic-post-discussion | glm-5p4 | 17/18 | – | 90 | yes | 0 | 0.10521 | 4687 | 7800 |
| topic-post-summary | main | 18/18 | 2/3 | 90 | yes | 0 | 0.16983 | 6293 | 17116 |
| topic-post-summary | deepseek-v4p1-flash-1017 | 17/18 | 3/3 | 90 | yes | 0 | 0.16901 | 9882 | 17965 |
| topic-post-summary | minimax-m4 | 16/18 | 2/3 | 90 | no | 0 | 0.16643 | 9504 | 27466 |
| updates-recap | main | 24/24 | – | 90 | yes | 0 | 0.01595 | 830 | 1460 |
| updates-recap | glm-5p4 | 23/24 | – | 90 | yes | 0 | 0.02773 | 1088 | 1645 |

Use Kimi K3.1 Pro for New Topic, Team and Topic Post chat and image notes. Use GLM 5.3 Flash for Personal sources context and MiniMax M4 for Personal sources scoring, Suggested Replies and the separate confirmation of a Memory correction. The original cases held steady or improved. The first three-repeat image-only switch cost $0.08835 versus $0.10859 for the attachment suite. Keep K3 on Topic chat including tools and on podcast chat. K3.1 lost tool and podcast cases. Keep M3 on moderation and link safety. On additional moderation checks M3 scored 144/144 while M3.1 Flash had four timeouts. Flash initially missed one unsafe link. Clarifying direct harm versus reporting it gave Flash 18/18 on the retest. M3 also passed 18/18. Keep its proven route and current link wording. Keep the existing writers on Dashboard notes, Topic Memory extraction, search, Source suggestions, article writing, podcast scripts and updates. No change to embeddings, Inspection choices or credentials, billing plans, audio or video.

A second three-repeat run changed two decisions. Kimi K3.2 Flash misstated a Scan total (11/12 original and 6/6 added). GLM 5.3 Flash added a document boundary label (20/21 original and 6/6 added with the selected image writer). Both missed their incumbent original rate. Keep M3 on Scan reports and documents. These results stay in the comparison only. Other confirmation scores were 450/450 calibration, 69/69 Topic tools after the preview fixes, 27/27 New Topic, 54/54 Suggested Replies, 12/12 Team and 15/15 Topic Post chat. These are observations before the final two reversions. A shared writer file changes the recorded fingerprints.

On live Source checks GLM 5.3 was the incumbent suggestion writer. At least three of five slots were readable in 18/18 cases for both suggestion models. New links read successfully 128/172 times with GLM 5.3 and 88/130 with GLM 5.4. Link access alone cannot certify relevance or a complete challenger run.

### Memory replacements and illustration controls

A first experimental date case used eventDate, which cannot enter production replacement review. Kept the diagnostic (M3 1/3 first, 0/3 later). The real code checks only a runtime or air date with a shared precise fact date, property and subject and a later observation. The new controls use the production request, a corrected value and a separate edition or channel. M3 returned an empty list four times when the correction came first. Calling out index zero in the prompt still gave 2/6. Keep the original body.

MiniMax M3 scored 2/6 and 1/3 on a fresh mixed batch. MiniMax M4 and M3.1 Flash both scored 6/6 and 3/3. GLM 5.3 Flash stopped early. M4 used an existing route, also completed the earlier diagnostic and avoided a blank output seen on Flash. A production-path rerun gave M4 6/6 plus 3/3. The nine checks cost $0.005315 versus M3’s $0.001123. The difference is roughly $0.47 per thousand similar calls. Only replacement confirmation changes. Drafting, reconciliation and extraction keep their existing writers. This isolated result cannot establish performance over ten Scans.

The final scene checks passed 6/6 and the animation crop checks passed 3/3 after raising the limit. The illustrated inputs test grounding and the chosen crop. No finished image or video was generated. Run the metered review pipeline with --writer-controls to repeat these synthetic checks.

The paired Memory case check before the replacement-only switch found 36/36 expected facts, 36/36 citations, 18/18 expected scores and 18/18 retention decisions with Memory on both the old and v14 paths. Without Memory the answer controls found 11/36 facts before and 12/36 on the last run, with 12/36 citations each. The separate 21 answer checks also matched. In an isolated ten-step, five-Topic replay across three repeats, the old inputs gave 976/99/803 true positives, false positives and misses versus 596/46/673 with v13. Claim counts and denominators differed. Precision rose from 90.8% to 92.8% while recall fell from 54.9% to 47.0%.

### Ten-step Memory replay

The v13 comparison changed the set of claims, so it could not distinguish missed matches from changes in extraction. For v14 we replayed five public Topics through ten nonempty steps each, three times per path in a disposable database. We took the claims from a separate pass on the source evidence. All six runs for each Topic used identical claim text, subject, fact date and vector in the same order. We checked the hashes before grading. Only v14 used the new replacement review.

We included every pair with cosine similarity above 0.8 or merged by any run. Muse judged the 647 distinct pairs once without seeing the decisions. All six runs share the same 248 positive pairs. This measures when two claims belong in the same Memory.

| Path | Recall by repeat | Combined recall | Precision | False matches | Missed matches |
| --- | --- | --- | --- | --- | --- |
| Today | 52.4%, 47.2%, 43.1% | 354/744 (47.6%) | 354/382 (92.7%) | 28 | 390 |
| v14 | 51.2%, 45.2%, 49.6% | 362/744 (48.7%) | 362/388 (93.3%) | 26 | 382 |

The 1.1 point gain in recall is small relative to the variation across repeats. Two Topics lost matches and two gained, with one unchanged. The earlier 7.9 point loss did not recur. Three histories initially stopped. The claim checker sometimes returned incomplete batches of verdicts. The stronger reviewer now retries smaller groups down to a single claim and still rejects missing answers. All 30 histories finished after retry. A separate test protects a reader's save or correction made during a replacement review.

### Facts left after extraction and repair

A second comparison ran the full extraction and repair path on exactly the same two Findings per step. Only the notes varied. The replay uses fixed ranks and the stored title and snippet. It does not add a new article excerpt. We tested against the same claims across all six runs. After merging six identical claims, Qwen verified 333 of 360 against source text. We omitted the same 27 unsupported claims from both arms. Qwen passed all four synthetic controls. It checked each remaining claim against the active Journal after ten steps, without seeing the arm. Counts below measure facts the Journal still supports. The product selects useful facts, so a missing detail need not be a bad decision.

| Topic | Today | v14 |
| --- | --- | --- |
| T14 | 86/135 | 95/135 |
| T08 | 103/225 | 106/225 |
| T12 | 67/216 | 53/216 |
| T22 | 56/153 | 59/153 |
| T10 | 93/270 | 99/270 |
| Total | 405/999 (40.5%) | 412/999 (41.2%) |

Today retained 142, 126 and 137 of 333 facts per repeat. V14 retained 142, 134 and 136. At least two repeats retained 134 distinct facts today and 145 on v14. All three repeats retained 93 and 90 respectively. The aggregate change is +0.7 points. T12 lost 6.5 points, so the aggregate result does not imply an improvement on every Topic. These histories triggered no confirmed date replacements. The isolated replacement controls above test that path.

### Search scope

Search v6 asked for diverse queries. A brief on PostgreSQL logical replication got “PostgreSQL logical replication vs streaming replication when to use each”. V7 kept the request for variety and added a warning about comparisons. One draft still added “PostgreSQL logical replication vs physical replication when to use”. V8 varies the queries using details in the brief and stops when those are covered. Three drafts per brief stayed on logical replication, stayed on growing beets and kept the requested greenhouse heating comparison. These nine writer checks are separate from the graded suite.

### Final measurement status

The first limit stopped two suites mid-run and left 16 measurements out of date. We raised the same ledger from $290 to $390. After incorporating 7aa8bcbb, the planner quoted $15.98 for the 18 outstanding suites plus calibration. We ran them with three repeats. Text moderation, Personal sources scoring and Topic Memory search kept their completed three-repeat measurements from the previous harness. Their inputs and grading rules did not change. We checked the original and added cases separately.

Dashboard v7 passed 20/21 original and 7/9 added. A quiet chart lost Carl's voice. On a growing page, trying to fit the place, change and title into two sentences blurred the comparison and the reach of the place. Both prompts move to v8. A quiet note keeps Carl as the subject. A page-wide change gets its own sentence with both periods. The remaining voice miss was a clipped sentence on a quiet weekly chart.

Podcast scripts passed 13/15 original and 11/12 added on the first run. An example assigned one benchmark to the wrong company. The writer also invented a duration and repeated a recorded line in a longer goodbye. Playback had removed the repeated turn. Segment v18 keeps each measurement with its subject and tells the writer where the recording ends. The chapter check now recognizes spoken half units and sends unsupported ones through the existing retry and sentence repair. All 27 final scripts kept their planned chapters. One paraphrase still followed the source closely enough to fail the grader.

| Suite | All | Original | Added | Gate |
| --- | --- | --- | --- | --- |
| text-moderation (earlier harness) | 39/39 | 33/33 | 6/6 | 100% |
| personal-sources-scoring (earlier harness) | 12/12 | 9/9 | 3/3 | 100% |
| topic-memory-search (earlier harness) | 24/24 | 15/15 | 9/9 | 100% |
| grader-calibration | 450/450 | 144/144 | 306/306 | 100% |
| personal-sources-context | 12/12 | 12/12 | – | 100% |
| topic-chat-tools | 69/69 | 66/66 | 3/3 | 100% |
| new-topic-chat | 27/27 | 27/27 | – | 100% |
| suggested-replies | 54/54 | 54/54 | – | 90% |
| inspection-field-notes | 18/18 | 18/18 | – | 90% |
| team-chat | 12/12 | 12/12 | – | 90% |
| attachment-summaries | 27/27 | 21/21 | 6/6 | 90% |
| topic-post-summary | 21/21 | 18/18 | 3/3 | 90% |
| dashboard-ai-summary | 29/30 | 20/21 | 9/9 | 90% |
| topic-post-discussion | 17/18 | 17/18 | – | 90% |
| search-queries | 15/15 | 15/15 | – | 90% |
| podcast-chat | 17/18 | 17/18 | – | 90% |
| topic-chat | 18/18 | 18/18 | – | 90% |
| updates-recap | 23/24 | 23/24 | – | 90% |
| podcast-episode-script | 26/27 | 14/15 | 12/12 | 90% |
| scan-report | 18/18 | 12/12 | 6/6 | 90% |
| topic-post-chat | 15/15 | 15/15 | – | 90% |
| source-suggestions | 14/18 | 14/18 | – | Report only |

The report-only Source suggestions suite first ran without Exa, scoring 16/18. The final run used the same public search as the model comparison. It scored 14/18. Three cases included broad publications and one found only two readable choices. Both runs filled at least three of five slots in 17/18 cases. Across all newly proposed links, 111/197 read without search and 92/155 read with search. Live availability varies. Neither result is a gate pass.

All 21 gated suites met their thresholds. Before production checks, $322.562396 had settled and $4.06 remained reserved for 70 attempts without final receipts, a total of $326.622396 against the $390 limit. This includes the superseded runs, all retries and the isolated proxy rehearsal. The ledger gives a conservative bound, separate from an invoice.

## Capacity and price

Ten model IDs × two modes × 200 calls. Latencies in ms, including first token and total p50/p95. Throughput is completed requests per second at concurrency one and four. Standard is the default. Only nine modes confirmed Priority, and no route sustained the required reliability or speed improvement in multiple windows. Do not pay for Priority or assume a plan upgrade fixes overloads.

| ID | Mode | Completed | Accurate | Tier confirmed | First token | First p95 | p50 | p95 | Tokens/s | Calls/s 1 | Calls/s 4 | $ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| minimax-m3 | standard | 200 | 200 | default | 833 | 1454 | 1007 | 1682 | 99.5 | 0.961 | 3.307 | 0.03631 |
| minimax-m3 | priority | 200 | 199 | 0 | 842 | 1210 | 1021 | 1445 | 102.4 | 0.978 | 3.159 | 0.0527 |
| minimax-m4 | standard | 200 | 200 | default | 989 | 1329 | 1123 | 1526 | 59.8 | 0.877 | 2.902 | 0.06623 |
| minimax-m4 | priority | 200 | 200 | 200 | 1046 | 1433 | 1193 | 1605 | 57.3 | 0.832 | 2.831 | 0.10345 |
| minimax-m3p1-flash | standard | 200 | 200 | default | 818 | 1559 | 952 | 1692 | 107 | 0.995 | 3.391 | 0.0204 |
| minimax-m3p1-flash | priority | 200 | 200 | 200 | 830 | 1783 | 971 | 1916 | 101.2 | 0.925 | 3.205 | 0.02842 |
| kimi-k3p2-flash | standard | 200 | 200 | default | 498 | 808 | 571 | 1005 | 77.4 | 1.648 | 5.322 | 0.05587 |
| kimi-k3p2-flash | priority | 200 | 200 | 200 | 500 | 842 | 567 | 999 | 77.6 | 1.571 | 5.366 | 0.08426 |
| glm-5p3-flash | standard | 200 | 200 | default | 750 | 2108 | 933 | 2251 | 21.4 | 0.828 | 3.795 | 0.00923 |
| glm-5p3-flash | priority | 200 | 200 | 200 | 747 | 1415 | 919 | 1541 | 26.1 | 1.055 | 3.421 | 0.01209 |
| deepseek-v4p1-flash-1017 | standard | 200 | 200 | default | 588 | 790 | 650 | 914 | 126.1 | 1.492 | 4.872 | 0.0321 |
| deepseek-v4p1-flash-1017 | priority | 200 | 200 | 200 | 618 | 890 | 666 | 986 | 123.6 | 1.517 | 4.653 | 0.0398 |
| glm-5p3 | standard | 200 | 200 | default | 509 | 989 | 623 | 1120 | 40.9 | 1.546 | 5.149 | 0.06023 |
| glm-5p3 | priority | 200 | 200 | 200 | 489 | 942 | 578 | 1088 | 52.4 | 1.46 | 5.094 | 0.08314 |
| glm-5p4 | standard | 200 | 200 | default | 786 | 1437 | 1013 | 1665 | 25.8 | 0.965 | 3.028 | 0.07933 |
| glm-5p4 | priority | 200 | 200 | 200 | 785 | 1083 | 1000 | 1313 | 28 | 0.989 | 3.218 | 0.12608 |
| kimi-k3 | standard | 200 | 200 | default | 1154 | 1539 | 1334 | 1730 | 72 | 0.749 | 2.501 | 0.47564 |
| kimi-k3 | priority | 200 | 200 | 200 | 1166 | 1556 | 1348 | 1770 | 71.7 | 0.734 | 2.465 | 0.65774 |
| kimi-k3p1-pro | standard | 200 | 200 | default | 996 | 1625 | 1123 | 1799 | 47.7 | 0.829 | 3.065 | 0.29161 |
| kimi-k3p1-pro | priority | 200 | 200 | 200 | 1011 | 1801 | 1182 | 2078 | 43.9 | 0.802 | 2.88 | 0.46436 |

December 28 in Los Angeles ran from 08:00 UTC to 08:00 UTC on December 29. There were 1,204 traceable M3 calls with 1,078 successes and 126 terminal errors (124 overloads, one 408 and one 422). Traces imply 439 retries, about 1,643 physical requests and 140 successes after retries. The reported 452 overloads have no complete request-level join. The terminal error rate is 10.5%. A failed call need not lose a Finding. M3 p95 was 14.74 s. Of 28 Scans, 24 completed and four failed, none tagged with that overload. Scan median/p95 was 142/392 s versus 55/204 and 73/130 on the adjacent days.

### Rate snapshot

[Fireworks rates](https://docs.fireworks.ai/serverless/pricing) in dollars per million input / cached input / output tokens on December 30. Reasoning is part of output. Use prefix plus suffix under accounts/fireworks/models/. F is a short task, P a full task, T chat. The [request contract](https://docs.fireworks.ai/api-reference/post-chatcompletions) describes model-specific controls. A catalog image flag is no assurance the pixels were understood. All ten passed the 4,096-token ceiling schema probe. Both Kimi chat routes passed the image probe. The proxy originally dropped effort on four new deployments. Explicit capability metadata made the local wire checks pass 29/29. Forwarding cannot guarantee model compliance, especially on M3.1 Flash.

| Model and exact suffix | Roles | Standard | Priority | Context | Images | Tools |
|---|---|---|---|---|---|---|
| MiniMax M3 [minimax-m3](https://fireworks.ai/models/fireworks/minimax-m3) | F | 0.30 / 0.06 / 1.20 | 0.45 / 0.09 / 1.80 | 512k | No on this route | Yes |
| MiniMax M4 [minimax-m4](https://fireworks.ai/models/fireworks/minimax-m4) | F, P | 0.80 / 0.05 / 3.10 | 1.20 / 0.075 / 4.65 | 1,048,576 | Yes | Yes |
| MiniMax M3.1 Flash [minimax-m3p1-flash](https://fireworks.ai/models/fireworks/minimax-m3p1-flash) | F | 0.15 / 0.015 / 0.60 | 0.225 / 0.0225 / 0.90 | 1,048,576 | Yes | Yes |
| Kimi K3.2 Flash [kimi-k3p2-flash](https://fireworks.ai/models/fireworks/kimi-k3p2-flash) | F | 0.30 / 0.006 / 1.20 | 0.45 / 0.009 / 1.80 | 1,048,576 | Yes | Yes |
| GLM 5.3 Flash [glm-5p3-flash](https://fireworks.ai/models/fireworks/glm-5p3-flash) | F | 0.15 / 0.03 / 0.50 | 0.1875 / 0.0375 / 0.625 | 1,048,576 | Yes | Yes |
| DeepSeek V4.1 Flash 1017 [deepseek-v4p1-flash-1017](https://fireworks.ai/models/fireworks/deepseek-v4p1-flash-1017) | F | 0.30 / 0.006 / 1.20 | 0.375 / 0.0075 / 1.50 | 1,048,576 | Yes | Yes |
| GLM 5.3 [glm-5p3](https://fireworks.ai/models/fireworks/glm-5p3) | P | 1.40 / 0.26 / 4.40 | 1.75 / 0.325 / 5.50 | 1,048,576 | No | Yes |
| GLM 5.4 [glm-5p4](https://fireworks.ai/models/fireworks/glm-5p4) | P | 1.40 / 0.26 / 4.40 | 1.75 / 0.325 / 5.50 | 1,048,576 | Yes | Yes |
| Kimi K3 [kimi-k3](https://fireworks.ai/models/fireworks/kimi-k3) | T | 3 / 0.30 / 15 | 3.75 / 0.375 / 18.75 | 1,048,576 | Yes | Yes |
| Kimi K3.1 Pro [kimi-k3p1-pro](https://fireworks.ai/models/fireworks/kimi-k3p1-pro) | T | 2 / 0.20 / 10 | 3 / 0.30 / 15 | 1,048,576 | Yes | Yes |

A 30-day aggregate showed 731 Scans, 722 complete, 20,139 reviewed and 1,495 kept. Recorded Scan spend was $116.09 including $53.67 across the two scoring buckets. Inspection cost $760.93, episodes $316.34 and video $432.38 separately. Among 15 owners the mean was $7.74 and the peak $44.03. Five exceeded $2, two exceeded $15 and two exceeded $35. These aggregates do not identify the owners’ plans. Do not change monthly budgets on this evidence.

The ledger and proxy do not reconstruct historical cached input or every failed call. The scaled forecast applies the measured price ratio to historical scoring. The direct one prices 20,139 pages at sample rates. Hold the other Scan costs constant. Growth assumes proportional traffic and unchanged mix.

| Volume | Old scoring | Scaled scoring | Direct scoring | Old Scans | Scaled Scans | Direct Scans | Inspection | Episodes | Video |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1× | 53.67 | 55.2 | 71.81 | 116.09 | 117.62 | 134.23 | 760.93 | 316.34 | 432.38 |
| 10× | 536.67 | 551.97 | 718.1 | 1160.89 | 1176.19 | 1342.33 | 7609.34 | 3163.42 | 4323.78 |
| 100× | 5366.69 | 5519.67 | 7181.04 | 11608.94 | 11761.93 | 13423.29 | 76093.39 | 31634.23 | 43237.79 |

| Arm | $/call | $/reviewed page | $/complete review | $/valuable hit | Proxy $ | App $ |
| --- | --- | --- | --- | --- | --- | --- |
| A | 0.00213 | 0.00412 | 0.05632 | 0.00551 | 1.52055 | 1.48745 |
| substance | 0.003 | 0.00388 | 0.05298 | 0.00518 | 1.43041 | 1.43174 |

Scoring cost $0.08361 more for six net additional valuable hits on this matched sample, about $0.014 per additional hit. The complete reviews had equal hit counts so there is no incremental price per extra hit for those runs. Use each workload’s measured prices above with its own traffic volume.

## Release and recovery

Use one release. No schema migration, backfill, budget edit, separate worker pool or serving-plan change. Keep the last known app, web, worker and proxy images, rate configuration and prompt versions together. Add the selected aliases to the proxy and check each new route with a short synthetic input and the production public key before the app and workers deploy. Drain in-flight reviews and old prompt caches before switching services. Publish the matching bundled prompt versions after the new processes are live. Check the prompt registry and inspect redacted traces for writer, grader and price agreement. The new standalone shared-link safety prompt must resolve before traffic resumes.

Over the first day check missing notes, unsupported claims, Memory correction and replacement, duplicate and safety decisions, paid retries, 429/503s, user key failures, Scan latency and budget deferrals. Investigate every unexplained spend discrepancy or missed update. Pause on a safety miss, a missing required note, a wrong payer or a missing deployment. Compare completion against 99% and check p95 against the baseline. Keep raw content out of logs.

To roll back, drain active writes, restore the previous prompt versions including summarize-resource v9, then restart the previous app, web and worker with their previous prices. Restore the old proxy routes and prices after the new callers stop. Clear cached prompts by restarting. Check the two calls above the prior promotion threshold and one below, the original key and price, and no double charge or duplicate Finding before resuming. Do not erase saved Findings or rewrite audit costs.
