# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Tiered LLM scoring produces Findings with relevance explanations`
- TO: `### Requirement: A single full assessment produces Findings with relevance explanations`

## MODIFIED Requirements

### Requirement: The Scan records per-stage cost and curation counts

On close, curation SHALL record each stage's dollar cost in `scans.stage_costs` (keyed at least by ingestion, embedding, fetch, cheap scoring, and premium scoring, with no first-pass charge for a single assessment and the existing cheap scoring key retained for Scan reports) and set `scans.cost` to the Scan Budget's total, which already includes ingestion because ingestion charges into the same Budget. `scans.cost` SHALL NOT be composed by summing a separately tracked ingestion number with a review total. It SHALL set `kept_count` to the number of Findings written and `filtered_count` to the number of Resources dropped by hash dedupe, embedding dedupe, the embed-filter, or the content scanner, and SHALL write the scan report to `scans.scan_summary`. It SHALL also record the fetch-outcome counts to `scans.reused`, `scans.revalidated`, and `scans.fetched` — the number of Resources whose content was reused within the TTL, revalidated via a `304`, or freshly fetched — whose sum equals the number of Resources sent through the paid fetch-and-scoring section.

The scan report SHALL be a dated note grounded only in the Scan's actual data — the kept Findings' titles, urls, scores, and relevance explanations; drop, deferral, and failure counts with their causes; per-Source outcomes including the fallback mode of a Source that fell back and the reason a Source failed; and costs. It SHALL cover, when the data supports each: a dated headline; insights and trends drawn across the kept items' relevance explanations; adds and drops with reasoning; sources consulted, skipped, and failed with reasoning; data-hygiene actions taken; list and threshold status against a target the topic context itself states; a closing judgment on whether the Scan answered the Topic, with its reason; and a cited-sources list of markdown links to the kept items using their exact stored urls. A Source that failed SHALL be reported as failed with its reason rather than being left to read as a Source that found nothing. Because the report renders through a sanitized markdown subset whose links are allowlisted to the kept Findings' urls, the prompt MAY ask for light formatting and for links to the kept items, but SHALL instruct that any other link, image, or HTML renders as inert text. A Scan with nothing to review MAY leave `scan_summary` empty, and a Scan whose report call failed SHALL leave it empty rather than failing.

#### Scenario: Per-stage costs are recorded and the total is the Budget's

- **WHEN** a Scan completes curation
- **THEN** `stage_costs` holds each stage's dollar cost including the ingestion bucket, and `cost` is the Scan Budget's own total rather than a separately summed figure

#### Scenario: Kept and filtered counts are recorded

- **WHEN** curation finishes
- **THEN** `kept_count` equals the number of Findings written and `filtered_count` equals the number of Resources dropped by dedupe, the embed-filter, or the scanner

#### Scenario: Fetch-outcome counts are recorded

- **WHEN** curation finishes
- **THEN** `scans.reused`, `scans.revalidated`, and `scans.fetched` hold the per-outcome tallies and their sum equals the number of Resources sent through the paid fetch-and-scoring section

#### Scenario: The scan report is written, grounded, and cites only kept items

- **WHEN** curation finishes reviewing at least one Resource and the report call succeeds
- **THEN** `scan_summary` holds a non-empty dated report that cites only items, sources, and numbers from the Scan's data, linking kept items by their exact stored urls and linking nowhere else

#### Scenario: A blocked Source is reported as blocked

- **WHEN** a Source failed with a reason, such as every Reddit access mode being refused
- **THEN** the report's data includes that Source's kind, its failed status, and its reason, so the note can say the Source was blocked rather than implying a quiet week

#### Scenario: A failed report leaves the summary empty without failing the Scan

- **WHEN** the scan-report call throws
- **THEN** `scan_summary` is empty, the failure is logged, and the Scan still records its costs, counts, and Findings as `succeeded`

#### Scenario: The report records a notification decision

- **WHEN** a saved report already contains the former recommendation to send or suppress
- **THEN** curation treats the recommendation as historical text and dispatches no notification

#### Scenario: Curation leaves delivery to the subscriber workflow

- **WHEN** curation saves the Scan report
- **THEN** it sends no notification and leaves delivery to the subscriber workflow

#### Scenario: The report judges the answer without a notification label

- **WHEN** the scan report is written
- **THEN** it closes with a plain sentence on whether the Scan answered what the Topic asked and why, carrying no "send" or "suppress" verdict label, and whether a digest is dispatched remains decided by the Topic's email subscribers

#### Scenario: A Scan that answered nothing says so

- **GIVEN** a Scan whose kept Findings do not address what the Topic asked
- **WHEN** its report is written
- **THEN** the closing line says plainly that the Scan did not answer the question, rather than omitting the judgment

#### Scenario: A Scan that deferred candidates says nothing about it

- **GIVEN** a Scan that held candidates back against its dollar cap or its scored-resource cap
- **WHEN** its report is written
- **THEN** neither the deferral count nor the limit that caused it appears in the report, and the report still says plainly that nothing was worth keeping when nothing was

#### Scenario: The deferral count is still tracked

- **WHEN** a candidate is deferred before embedding, or before scoring
- **THEN** the Scan's review outcome counts it, even though no reader is told

### Requirement: A single full assessment produces Findings with relevance explanations

Curation SHALL request a single full assessment with a score, safety decision and explanation from GLM 5.4 for every eligible ordinary Resource. Personal sources retain their independent sender-scoped full scoring.

Each full assessment SHALL produce a final relevance score and a substantive explanation in several sentences of plain prose. Summarize the specific claims, findings, numbers, names or events and explain how they relate to the Topic, giving the reader the gist without opening the source. A single line is insufficient. For an accepted result curation SHALL upsert one Finding per `(topic, resource)` carrying `relevance_score`, `relevance_explanation`, `scan_id`, the reviewed Topic context hash and the reviewed Resource content hash. Only curation writes Findings.

Every scoring pass SHALL judge a Resource by what it says about the topic and not by the form it arrives in. A forum thread, a question with its answers, a personal account, and a published article are scored on the same footing, and a Resource that addresses the topic directly SHALL NOT score below one that only touches it but reads more like a published article. Content that says nothing about the topic scores low whatever its form, so this standard separates substance from chatter instead of raising every score. Every pass SHALL see the same instruction to judge substance.

A Finding whose Resource a custom Source found, a Source that the user added to the Topic, SHALL get a bonus of 0.05 on
its relevance score, limited to 1. The Finding SHALL record that a custom Source found it, and every later re-score SHALL
keep the bonus, even if only the web search finds the Resource that time.

The topic context that every pass scores against SHALL end with up to ten pages that the Topic's users liked or
bookmarked, the bookmarked ones first by newest bookmark, then up to ten pages that they rated thumbs down, best-scored
first, each by its title and host. Only a bookmark whose user still has access to the Topic SHALL count, the same
bookmarks that keep a Finding from being filtered out, and a thumbs down outweighs a bookmark. The prompt SHALL tell each
scorer that content close to the liked and bookmarked pages scores higher, that content close to the pages rated down
scores lower, and that both lists are examples, never the whole topic. The example pages SHALL stay out of the reviewed
context hash, so a new rating or bookmark makes no Finding score again. A Finding rated thumbs down SHALL never be scored
again, even if the Topic's context changes.

A re-score SHALL leave what the user put on the Finding untouched: its rating, who cast that rating and the role they held, its view count, its bookmarks, its read state, and its feedback all survive being reviewed again. The prune that closes the Scan is a separate step and still removes a Finding past `max_results` that no user bookmarked or rated, so surviving a re-score is not the same as surviving the Scan.

#### Scenario: A relevant Resource becomes a scored Finding with a relevance explanation

- **WHEN** a safe eligible survivor completes its full assessment in either policy
- **THEN** a Finding is written for `(topic, resource)` with the final `relevance_score`, a substantive multi-sentence `relevance_explanation`, the current `scan_id` on first discovery, the reviewed context hash, and the reviewed content hash

#### Scenario: Only promoted Resources reach the premium tier

- **WHEN** the offline comparison replays the previous two-tier policy with a score below its threshold
- **THEN** the replay counts no premium call or explanation for that Resource
- **AND** the current Scan still requests a full assessment for every eligible Resource

#### Scenario: A low score can still carry a useful explanation

- **WHEN** an eligible safe Resource scores below the previous cutoff
- **THEN** its Finding includes the explanation before normal ranking and pruning

#### Scenario: A forum post is scored on what it says

- **WHEN** a first-person forum post addresses the topic directly and a published article only touches it
- **THEN** the forum post does not score below the article for arriving as a forum post, and its score reflects what it says about the topic

#### Scenario: A forum post with nothing to say still scores low

- **WHEN** a forum post has no substance about the topic
- **THEN** it scores low, the same as any other content that says nothing about the topic

#### Scenario: The cheap tier applies the same standard

- **WHEN** the comparison judges the prior first pass on a forum post
- **THEN** the label credits relevant substance under the same standard as for the full assessment

#### Scenario: The scorer judges a forum post on its substance

- **WHEN** the scorer reads a forum post
- **THEN** it judges the post by what it says instead of its form, so a substantive post qualifies on the same terms as an article

#### Scenario: Writing a Finding is idempotent per (topic, resource)

- **WHEN** a Finding is written for a `(topic, resource)` that already has one
- **THEN** the existing row is updated via the `(topic_id, resource_id)` unique constraint instead of duplicated, so a Finding is never doubled

#### Scenario: A re-score keeps what the user put on a Finding

- **WHEN** a Finding with a rating, a view count, a bookmark, and feedback is re-scored
- **THEN** its relevance score, explanation, reviewed hash and reviewed content hash are updated, and its original discovery Scan, rating, rater, rater role, view count, bookmark, read state, and feedback are unchanged

#### Scenario: A custom Source's Finding scores a little higher

- **WHEN** the model scores a Resource that a custom Source found at 0.7, and one that only the web search found at 0.7
- **THEN** the first Finding's relevance score is 0.75, and the second Finding's is 0.7

#### Scenario: Liked, bookmarked, and rated down pages guide the score

- **GIVEN** a Topic whose owner bookmarked two Findings and rated one thumbs down
- **WHEN** a Scan scores a new Resource
- **THEN** the topic context in the score prompt lists the two bookmarked pages to score higher and the page rated down
  to score lower, by title and host, and the Topic's other Findings are not scored again because of them

#### Scenario: A Finding rated down never scores again

- **GIVEN** a Finding rated thumbs down
- **WHEN** the owner edits the Topic's prompt and a Scan finds that Finding's Resource again
- **THEN** the Scan does not score it, and it keeps its rating

#### Scenario: The bonus survives a re-score

- **GIVEN** a Finding whose Resource a custom Source found in an earlier Scan
- **WHEN** a later Scan re-scores it after only the web search found the Resource
- **THEN** the Finding keeps the bonus

#### Scenario: A full assessment needs no promotion

- **WHEN** a safe Resource would previously have missed promotion
- **THEN** its one logical scoring request includes safety, relevance and the full explanation instructions
- **AND** there is no promotion test or first-pass reservation, and only a failed or incomplete response may require a retry

#### Scenario: The scoring policy changes without changing ranking rules

- **WHEN** identical completed scores reach the Topic before and after the change
- **THEN** the same durable, non-stacking bonuses, clamp, rating protections, ordering, pruning and refill rules apply
- **AND** a low score alone does not create a new rejection rule or change podcast ordering

#### Scenario: A review reaches its existing limit

- **WHEN** concurrent work reaches the dollar, Resource, stop or time boundary
- **THEN** unstarted work remains deferred, completed calls are charged only once and checkpoint recovery retains settled spend without open reservations
- **AND** each admitted Resource reserves the cost of its own possible work under the selected policy
