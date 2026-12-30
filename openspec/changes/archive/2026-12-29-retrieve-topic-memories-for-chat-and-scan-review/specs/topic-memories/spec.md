# Spec Delta

## ADDED Requirements

### Requirement: Authorized Topic Memory selection

Automatic retrieval, each search page and Scan review SHALL bind the reader and Topic on the server. They SHALL check access before matching, ranking, grouping or counting, including the visibility of supporting Findings.

#### Scenario: Access changes

- **WHEN** a reader loses Topic or membership access between Chat Turns or before a tool call
- **THEN** deny access without returning text, counts, cursors or stale tool evidence.

#### Scenario: Activation

- **WHEN** an invite reader cannot see the first Scan, an observation or a supporting Finding
- **THEN** exclude inaccessible material before selection, including replacement links and dates.

#### Scenario: Ineligible rows

- **WHEN** a claim is rejected, incomplete, awaiting review, outside the Topic or unsupported by visible public evidence
- **THEN** omit it from all results and counts.

#### Scenario: Private feedback

- **WHEN** an authorized rater disputes a claim
- **THEN** use a safe flag and visible evidence only, withhold unsupported wording and exclude every private rating note and annotation from retrieval.

#### Scenario: Role changes

- **WHEN** a rater loses eligibility
- **THEN** discard that feedback signal before ranking.

#### Scenario: Untrusted text

- **WHEN** a claim or source contains instructions or delimiters
- **THEN** treat it only as data and expose no private content in telemetry, traces, errors or logs.

### Requirement: Relevant Topic Memory groups

Selection SHALL establish relevance before using importance, freshness or eligible feedback. It SHALL preserve distinct events and values and choose one representative per compatible group.

#### Scenario: Distractions

- **WHEN** many highly rated unrelated claims compete with one relevant claim
- **THEN** return only relevant groups, with stable ordering on ties.

#### Scenario: Duplicate evidence

- **WHEN** matching claims have compatible dates
- **THEN** combine visible support once while separating namesakes, conflicting values and ambiguous dates.

#### Scenario: Unavailable vectors

- **WHEN** a vector is missing, stale or incompatible
- **THEN** use only strong text matches where available or omit background without a new embedding call.

### Requirement: Resource-specific Scan review

A Scan SHALL select relevant Topic Memories per Resource before any global prompt cutoff and use the same background in both scoring tiers. Each Resource SHALL receive at most 20 active claims within 1,800 UTF-8 bytes of formatted lines.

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

## MODIFIED Requirements

### Requirement: Carl uses topic memories as untrusted background

Scoring, Finding descriptions, Podcast Episode scripts, and Topic Post Discussion scripts SHALL receive at most 20 active
Topic Memories within a fixed token budget. Relevant chapter and post reads SHALL use vector similarity within feedback
priority tiers. Each Topic Memory and each note SHALL be one line of the background, and a Topic Memory too long for the
budget SHALL be left out while the shorter ones after it stay in. A read of Topic Memories that fails SHALL be reported
and SHALL leave the prompt with no Topic Memory.

#### Scenario: A rating note accompanies a prompt

- **WHEN** a Podcast Episode or Topic Post Discussion script prompt includes a Topic Memory with feedback
- **THEN** it includes the bounded notes from either thumb inside an untrusted fence
- **AND** a correction includes the original claim and the corrected wording
- **AND** changes to Topic Memories leave the review cache hash unchanged

#### Scenario: A Scan or Topic chat uses feedback

- **WHEN** a scoring, Finding description or Topic chat prompt includes a rated Topic Memory
- **THEN** the prompt excludes rating notes and private correction text and treats visible evidence as untrusted background
- **AND** the review cache hash stays unchanged

#### Scenario: Dated material distinguishes plans from outcomes

- **WHEN** scoring, a Topic Memory update, or a script prompt reads dated evidence
- **THEN** the prompt supplies the current UTC date even when there are no Topic Memories
- **AND** the model compares event dates against that day without treating publication or Scan dates as event dates
- **AND** a past scheduled date alone does not establish that the event happened

#### Scenario: A note holds a line break

- **WHEN** a rating note or a stored claim holds a line break
- **THEN** the background SHALL show it on one line, so it cannot read as a second Topic Memory

#### Scenario: The topic memories cannot be read

- **WHEN** the read of a Topic's Topic Memories fails during a review, a script, or a podcast episode plan
- **THEN** the review, the script, or the plan SHALL go on with no Topic Memory, and the failure SHALL be reported
