# Spec Delta

## MODIFIED Requirements

### Requirement: A script measures pipeline precision, recall, and cost per topic on a labeled corpus

A bun script SHALL run the real review path of embedding, the relevance gate, dedupe, and the selected scoring policy against a
checked-in corpus of about 50 labeled items per topic and a separately reported private comparison set, and report precision, recall, and cost per topic. The corpus
SHALL be fixtures instead of live ingestion, so labels stay stable and runs stay comparable. The script SHALL be a
package.json script and SHALL NOT be part of the test suite or the push gate, since it spends money.

#### Scenario: Build and reuse the review corpus

- **WHEN** the team prepares the legacy labeled corpus or scores it again
- **THEN** A fixture SHALL be exported only from a public Topic with no attachments.
- **AND** Its corpus SHALL be the topic's own Findings
  and nearby Findings only from authorized public Topics without attachments belonging to the same approved owner.
- **AND** Evidence unavailable within that scope SHALL leave the original labels untouched and be recorded as excluded from every comparison arm.
- **AND** The export SHALL label a Finding rated thumbs up, or bookmarked by someone who still has
  access, as relevant and one rated thumbs down as not relevant, and SHALL leave every other row unlabeled for a person.
- **AND** Each label SHALL name its source.
- **AND** A fixture MAY hold rows written for the eval, a `watch` or `listen` row among them,
  each with its own title, snippet, and body in the fixture and the label source `written`, so the relevance bar of each
  medium is measured.
- **AND** The committed fixture SHALL hold no page text for an exported row.
- **AND** Each exported page's snippet and
  body SHALL be written to a gitignored page cache that the run reads.
- **AND** A later comparison SHALL preserve every original row and label without refreshing the checked-in corpus.
- **AND** A run MAY score with the rows labeled from a rating or a bookmark as the score prompt's example
  pages, the way a Scan lists the topic's liked and rated-down pages.

#### Scenario: The harness reports the three numbers per topic

- **WHEN** the eval script runs against the labeled corpus
- **THEN** it prints precision, recall, and dollar cost for each topic fixture, computed from the pipeline's own
  kept-versus-labeled outcome after ranking and pruning and the Scan Budget's recorded spend
- **AND** the previous final-score threshold measure remains visible separately

#### Scenario: Labels come from fixtures, not a live search

- **WHEN** the harness runs twice without the corpus changing
- **THEN** both runs score the same items, because no ingester fetches live results

#### Scenario: A private topic is never exported

- **WHEN** the export is run for an invite or private Topic, or a public Topic with attachments
- **THEN** it writes nothing and says why

#### Scenario: A bookmark labels its Finding

- **GIVEN** a public Topic whose owner bookmarked one of its Findings
- **WHEN** the export writes the topic's fixture
- **THEN** that Finding's row is labeled relevant with the bookmark as its source

#### Scenario: Page text stays out of git

- **WHEN** the export writes a fixture
- **THEN** the fixture holds each exported page's title and url but not its snippet or body, which go to the gitignored page cache

#### Scenario: A written video row measures the watch bar

- **GIVEN** a fixture row of kind `watch` written for the eval, with its own snippet and body
- **WHEN** the eval runs
- **THEN** the row is measured against the `watch` bar with no page cache entry

## ADDED Requirements

### Requirement: A comparison measures the same candidates before elimination

The evaluation SHALL freeze candidates before filtering and first-pass selection. It SHALL compare query generation, initial scoring, full scoring and complete review independently. Every architecture SHALL see the same evidence and limits for its paired runs. The current two passes, strongest tested pair and each requested single full scorer SHALL receive complete confirmation.

#### Scenario: A safe first score falls below promotion

- **WHEN** the original scorer declines a full review of a valuable page
- **THEN** the comparison tests each full scorer on that page and reports the missed promotion
- **AND** it credits a recovery only if the page was absent from the delivered baseline and appears after candidate pruning

#### Scenario: A cap hides a valuable page

- **WHEN** the dollar limit, Resource count, safety check, dedupe or retrieval gate prevents selection
- **THEN** the report identifies the cause and includes the item in end-to-end recall
- **AND** separate uncapped simulations quantify bias without changing production limits

### Requirement: Owner-only comparison data carries independent labels

The comparison SHALL read only authorized public Topics owned by Evan through his personal or Hotcup account, using read-only access. It SHALL keep original labels unchanged. Each additional Resource SHALL receive two independent, blinded, noncandidate labels from different model families. A third independent model SHALL settle disagreements. All new judgments SHALL be marked model-labeled and reported apart from existing labels and authored controls.

#### Scenario: A candidate belongs to another owner or contains private context

- **WHEN** a Topic is outside the owner's scope, private, restricted, attached or would require private evidence
- **THEN** the export refuses it before reading its content, including any neighboring rows outside scope
- **AND** no chat, private text or private annotation is read and no production row is changed

#### Scenario: Two labels disagree

- **WHEN** initial judgments differ on a field
- **THEN** a blind third judgment determines that field and the hand-off lists every dispute by opaque item, field, votes and resolution
- **AND** an unresolved decision cannot count as a completed measurement

#### Scenario: Public evidence cannot be recovered

- **WHEN** an original body cannot be recovered under these constraints
- **THEN** its row and label remain intact, the report lists its exclusion from all arms and selection proceeds on the common rows, also excluding and listing unresolved labels

#### Scenario: The authorized pool lacks a group

- **WHEN** either account combined with the other yields fewer than sixteen suitable Topics
- **THEN** fresh briefs fill the missing groups using the app's search for public pages in isolation and the report separates their results

### Requirement: Grading stays independent of production routing

A comparison SHALL fix the served grader version and settings before changing a writer. It SHALL verify that no grader is an underlying writer of an answer it judges, including mixed and fallback routes. Every compared arm SHALL use the same calibrated grading for the same task.

#### Scenario: Distinct aliases reach the same deployment

- **WHEN** the proposed grader matches any writer in a comparison
- **THEN** all arms use an independent calibrated grader or the comparison is incomplete

#### Scenario: A positive or negative control fails

- **WHEN** any required control fails across three repeats or the served grader changes
- **THEN** dependent results remain unqualified pending a complete successful calibration and matching measurement
- **AND** a changed grade is distinguished from a change in the answer

### Requirement: Quality determines which scoring policy qualifies

Selection SHALL use frozen criteria, three independent repeats, blinded comparisons and paired uncertainty by Topic. The comparison SHALL credit supported notes on all delivered Findings and compare the best eligible single and pair on untouched Topics. Existing cases, rubrics and gates SHALL remain in force.

#### Scenario: A model returns more low-value items

- **WHEN** recall rises by adding duplicate or irrelevant pages
- **THEN** distinct useful credit, precision, top-five usefulness, duplicate and source counts and loss of existing results reveal the trade-off
- **AND** volume alone cannot select the model

#### Scenario: A simpler policy qualifies

- **WHEN** single-pass mean delivered F2 and precision are each at most two points behind the best pair or better
- **THEN** choose one pass, accepting up to $0.15 additional scoring per full Scan on a tie and more for a clear win
- **AND** build the winner with unchanged limits and state one proposed Scan budget if needed

#### Scenario: A pair leads outside the tie margin

- **WHEN** the pair leads by more than two points in either measure
- **THEN** keep it if the paired 95% interval for that lead is above zero
- **AND** otherwise inspect misses, repair single-pass settings or prompt on development Topics and compare once on fresh untouched Topics, keeping the better pair if still between rules

#### Scenario: A candidate regresses

- **WHEN** checking against today's models
- **THEN** no guardrail mean drops by more than two points and no paired 95% interval proves a loss
- **AND** missing any unsafe page caught today, missing more unsafe pages overall or publishing more unsupported claims requires a prompt fix and retest before rejection, with all 100% gates intact

#### Scenario: Results differ across Topics

- **WHEN** results are reported
- **THEN** the matrix shows precision, recall, F1, F2, false positives and negatives, ranking, diversity, faithfulness, Memory and safety per Topic and overall
- **AND** it separates original, added, natural, enriched and synthetic evidence and shows uncertainty, disagreements, representative wins and regressions

### Requirement: A comparison accounts for reliability and spend end to end

Every paid stage SHALL share one cumulative record with atomic reservations, including calibration, labeling, external search, provider retries, regrades and reruns. Reports SHALL include served settings, per-stage failures and cost, throughput, median and p95 latency and impact on completed Scans and worthwhile Findings.

#### Scenario: Spending approaches the cap

- **WHEN** forecasting or dispatching work on the $390 ledger
- **THEN** prioritize graders and labels, scoring and complete reviews after integrating main, leading suites, Topic Memories, then serving comparisons
- **AND** finish what fits and price omissions, repeating paid work after later merges only for changed scoring code, prompts or models

#### Scenario: A proxy retries a timed-out call

- **WHEN** a physical attempt may have cost money without returning usage
- **THEN** its reservation survives retries and restarts until reconciled and no later request can exhaust the shared allowance

#### Scenario: A suite has no safe environment or budget

- **WHEN** a suite cannot complete because the price is unknown, the required isolated service is absent or the cap intervenes
- **THEN** the report lists its status, reason and remaining estimated cost without crediting a pass

#### Scenario: The selected workload changes expected monthly spend

- **WHEN** results are ready for review
- **THEN** show cost per call, Resource, completed Scan, useful Finding and net additional useful Finding and monthly projections at current, tenfold and hundredfold volume
- **AND** separate scoring from recording, video and Inspection expenses and identify limits needing approval
