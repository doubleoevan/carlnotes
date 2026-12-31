# Spec Delta

## MODIFIED Requirements

### Requirement: Resource-specific Scan review

A Scan SHALL select relevant Topic Memories per Resource before any global prompt cutoff and use the same background in every scoring pass, including a single full assessment. Each Resource SHALL receive at most 20 active claims within 1,800 UTF-8 bytes of formatted lines.

#### Scenario: Mixed Scan

- **WHEN** Bun, Temporal, both and unrelated Resources arrive in either order
- **THEN** give each only its matching groups, including a match below the old top 20, and give the unrelated Resource none.

#### Scenario: Batch growth

- **WHEN** more Resources qualify for scoring
- **THEN** reuse Resource vectors with bounded batch reads and no additional model call or database round trip per Resource.

#### Scenario: Cutoff

- **WHEN** a long multibyte line overflows the remaining allowance
- **THEN** skip it whole and consider shorter lines up to the claim limit.

#### Scenario: Continuity

- **WHEN** an old announcement repeats or a current page documents a change
- **THEN** require fresh page evidence for novelty and explain only supported changes.

#### Scenario: Isolation

- **WHEN** Personal sources participate
- **THEN** keep sender checks, private annotations and public explanations separate, using only authorized common background.

#### Scenario: Feedback and scale

- **WHEN** protected groups accumulate and readers dispute a misunderstanding or mark a subject irrelevant
- **THEN** retain eligible feedback signals without treating feedback as factual evidence and bound worker memory and uninterrupted computation.

#### Scenario: Review invariants

- **WHEN** selection changes or fails
- **THEN** preserve the Topic prompt, discovery queries, relevance gate, deduplication, cache behavior and scoring limits.

#### Scenario: Promotion disappears from ordinary review

- **WHEN** a scoring policy changes the number of passes
- **THEN** the same evidence, rating, score and configured cutoff yield the same Memory drafting and identity decisions
- **AND** the change neither suppresses corrections nor introduces private notes into public explanations

#### Scenario: A later observation may correct one edition

- **WHEN** one dated air time or runtime has a unique replacement candidate
- **THEN** the chosen writer compares the same edition and property regardless of order in its batch
- **AND** it confirms explicit corrections and keeps separate versions and channels distinct
- **AND** an unsuccessful call leaves the prior observation active
