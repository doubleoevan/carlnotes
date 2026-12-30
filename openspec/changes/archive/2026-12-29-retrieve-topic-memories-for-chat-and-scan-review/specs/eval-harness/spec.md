# Spec Delta

## ADDED Requirements

### Requirement: Paired Topic Memory evidence

Evaluations SHALL exercise real authorization, retrieval, prompts, tool calls, replies, citations and scoring on isolated invented fixtures. They SHALL preserve original cases and gates and distinguish old and new inputs and versions.

#### Scenario: Paired comparison

- **WHEN** the same inputs run before and after
- **THEN** report retrieval precision and recall at each limit, stale or unsupported claims, citation correctness, unnecessary tools, scoring regressions, p95 latency, input tokens and cost per Chat Turn and Scan.

#### Scenario: Boundary checks

- **WHEN** a fixture violates visibility, edit safety, citation membership or context, retry, call or spend bounds
- **THEN** fail the deterministic check with the reason even if the answer sounds correct.

#### Scenario: Mixed review

- **WHEN** the batch runs in either order and at increasing sizes
- **THEN** compare expected IDs at both tiers, keep and drop labels, explanations and query counts.

#### Scenario: Judgments

- **WHEN** a criterion needs interpretation
- **THEN** use one calibrated binary criterion with a separate grader, held-out human rates and disagreement review or flag it for manual review.

#### Scenario: Held-out acceptance

- **WHEN** running held-out cases after development tuning
- **THEN** freeze thresholds and require improved answer and citation accuracy on previously missing evidence, improved retrieval precision and recall on relevant cases, better mixed Scan decisions and no regression on unaffected controls. Report each miss and isolate feedback effects.

#### Scenario: Resource growth and cost

- **WHEN** the corpus grows through 100, 1,000 and 10,000 Topic Memories with increasing Resource counts
- **THEN** report CPU, memory, database queries, p95 latency, useful results lost to formatting and limits, and typical and worst incremental costs including retries, failures, aborts and embeddings.

#### Scenario: Missing evidence

- **WHEN** isolation, approval, price, labels or budget are insufficient
- **THEN** report incomplete work, reasons, spend and reservations without claiming a pass.
