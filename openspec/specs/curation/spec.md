# curation Specification

## Purpose
TBD - created by archiving change add-curation-pipeline. Update Purpose after archive.

## Requirements

### Requirement: Curation runs after ingestion within the same Scan

`runTopicScan` SHALL run curation after it upserts the Scan's Resources and before it closes the Scan: the Scan stays
`running` through curation and is closed exactly once, recording curation's outputs alongside ingestion's. The review
SHALL process a discovered Resource if it has neither a Finding for the Topic nor a `filtered_findings` row that still
holds, if its Finding was reviewed against a different Topic context than the current one, or if its Finding was
reviewed against different Resource content than the Resource now holds. A Resource whose Finding was reviewed against
the same context and the same content SHALL be left untouched, so an unchanged Topic spends nothing re-deriving what it
already knows. A Resource whose removed Finding left a `filtered_findings` row that still holds SHALL be left unscored
the same way, unless a place is open for it, as the requirements on filtered Findings state. A curation failure SHALL
finalize the Scan as `failed` with the error recorded, never leaving it stuck `running`.

#### Scenario: Curation runs before the Scan closes

- **WHEN** a Scan's Sources have returned Resources and ingestion has upserted them
- **THEN** curation runs over the Resources that need reviewing and the Scan is closed once, after curation, with its
  curation outputs recorded

#### Scenario: Already-scored Resources are skipped

- **WHEN** a discovered Resource has a Finding whose reviewed context hash and reviewed content hash both match the
  current ones
- **THEN** curation does not re-score it, no model call is spent on it, and its Finding stands

#### Scenario: An edited Topic context reviews again its Findings

- **WHEN** the owner edits the Topic's prompt, or adds or removes an attachment, and the Topic scans
- **THEN** every discovered Resource whose Finding was reviewed against the previous context is re-scored, and its
  Finding is updated in place rather than duplicated

#### Scenario: Changed Resource content is reviewed again

- **WHEN** a discovered Resource's stored content hash differs from the hash its Finding was reviewed against
- **THEN** curation re-scores it against the current Topic context

#### Scenario: A Finding the Scan never rediscovered is reviewed again

- **WHEN** the Topic's context has changed and it holds a Finding whose Resource no Source returned on this Scan
- **THEN** curation re-scores that Finding anyway, so a bookmarked or rated Finding is not frozen by its feed moving on

#### Scenario: A Finding that predates the hash is reviewed once

- **WHEN** a discovered Resource has a Finding with no reviewed context hash
- **THEN** curation treats it as reviewed against an unknown context and re-scores it, so the Finding records the
  context it was reviewed against from then on

#### Scenario: A curation failure fails the Scan

- **WHEN** curation throws an unrecoverable error
- **THEN** the Scan is marked `failed`, the error is recorded, and it is not left `running`

#### Scenario: A page whose filtered row still holds is skipped

- **WHEN** a discovered Resource has no Finding, its `filtered_findings` row matches the current context hash and
  content hash, and no place is open for it
- **THEN** the review does not score it, and no fetch or model call is spent on it

### Requirement: Content-hash dedupe drops content-level duplicates

Curation SHALL compute a content hash (SHA-256 over the Resource's normalized title and native snippet) and persist it
to `resources.content_hash`. A Resource whose content hash matches that of an already-admitted Resource SHALL be dropped
as a filtered duplicate and SHALL NOT be scored. An already-admitted Resource is one that this Topic judged in an
earlier Scan, which it holds a Finding or a `filtered_findings` row for, or one admitted earlier in this Scan. A
Resource that only another Topic's Scan stored SHALL drop nothing. The stored-Resource comparison SHALL exclude this
Scan's own candidate ids, for the same reason as embedding dedupe: a candidate must not be dropped against a sibling
that has not yet been admitted. This content-level dedupe is distinct from the canonical-URL dedupe ingestion already
performs.

The hash SHALL be taken in the dedupe stage, over the title and snippet as they stand there. The fetch stage runs after
it and may replace a title that was read off the url with the page's own, and SHALL leave the hash as the dedupe stage
wrote it. A Resource's stored hash therefore describes the title it had when it was deduped, not always the title it
carries now, and the two SHALL NOT be assumed equal.

Leaving the hash alone is what the re-review selector depends on: a Finding stores the hash its Resource was reviewed
against, and a Resource is reviewed again only when the two stop matching. Refreshing the hash on a retitle would part
them for every retitled Resource and send each one back through the paid scoring stage to say the same thing under a
better name.

#### Scenario: Content-identical Resource at a different URL is dropped

- **WHEN** a Resource's content hash equals that of an already-admitted Resource with a different canonical URL
- **THEN** the duplicate is dropped as filtered, produces no Finding, and the original stands

#### Scenario: The content hash is persisted

- **WHEN** curation processes a Resource
- **THEN** its `content_hash` is written so later Scans can dedupe against it

#### Scenario: Sibling candidates sharing a hash leave one survivor

- **WHEN** two candidates in the same Scan share a content hash
- **THEN** the first-ranked one is admitted and the second is dropped, never both

#### Scenario: A retitled Resource keeps the hash it was deduped under

- **WHEN** the fetch stage replaces a Resource's url-read title with the page's own title
- **THEN** `resources.content_hash` is left as the dedupe stage wrote it, the Resource still matches its Finding's
  `reviewed_content_hash`, and no later Scan scores it again for the new title

#### Scenario: Another Topic's stored copy drops nothing

- **GIVEN** a story that another Topic's Scan stored from one outlet
- **WHEN** this Topic's Scan finds the same story, with the same title and description, at another outlet's url
- **THEN** the page is not dropped as a duplicate, and it is scored for this Topic

### Requirement: Resources are embedded through the LiteLLM proxy

Curation SHALL embed a Resource's title and native snippet with the LiteLLM-routed embedding model, storing the vector in `resources.embedding` and, in `resources.embedding_model`, an identifier of the vector space — the underlying model and its dimension — rather than the routing alias. Because the proxy drops the dimension parameter and returns the model's full-width vector, every embedding SHALL pass through one helper that truncates to the schema's dimension (1024) and L2-normalizes the slice; the helper SHALL assert the raw vector is at least that long so a shorter model fails loudly rather than padding. A Resource that already carries an embedding SHALL be reused rather than re-embedded, since embeddings are global to the Resource.

#### Scenario: Embedding and its model are stored

- **WHEN** curation embeds a Resource that has no embedding
- **THEN** the row stores the 1024-dimension vector `embedding` and an `embedding_model` naming the model and dimension that produced it, not the routing alias

#### Scenario: An already-embedded Resource is reused

- **WHEN** curation reaches a Resource that already has an `embedding`
- **THEN** it is not re-embedded and the existing vector is reused

### Requirement: Embedding dedupe drops near-duplicates

The review SHALL drop, as a filtered duplicate, a Resource whose embedding is within a cosine near-duplicate threshold
of an already-admitted Resource's embedding. An already-admitted Resource is one that this Topic judged in an earlier
Scan, which it holds a Finding or a `filtered_findings` row for, or a candidate already admitted earlier in this Scan. A
Resource that is not within the threshold of any such embedding SHALL proceed.

The stored-Resource lookup SHALL read only the Resources that this Topic has judged, and SHALL push the near-duplicate
threshold into SQL as a distance predicate, so the database prunes at the gate instead of ranking the corpus and
filtering in application code. The Topic's judged Resources SHALL NOT be picked out by a SQL filter over an approximate
index scan of every Resource, because such a filter can consume the whole index walk and report no duplicate for a
Resource that has one. The caller SHALL drop this Scan's own candidate ids from the result. Within one Scan, this leaves
exactly one member of a near-duplicate set standing rather than dropping every member.

The lookup MAY be **approximate**: if it walks an index, the walk MAY miss a true nearest neighbour, so an occasional
duplicate MAY be admitted. This is accepted for a duplicate gate at this threshold, because the content-hash stage and
the in-memory sibling check run first, and the gate is a quality measure, not a correctness invariant.

#### Scenario: A near-duplicate is dropped

- **WHEN** a Resource's embedding is within the near-duplicate threshold of an already-admitted Resource's embedding
- **THEN** the Resource is dropped as filtered and produces no Finding

#### Scenario: A distinct Resource proceeds

- **WHEN** a Resource's embedding is outside the near-duplicate threshold of every already-admitted embedding
- **THEN** the Resource proceeds to the embed-filter

#### Scenario: Sibling candidates do not mutually annihilate

- **WHEN** two candidates in the same Scan are near-duplicates of each other and both have persisted embeddings
- **THEN** this Scan's candidates are dropped from the neighbour result, so the first-ranked one is admitted and only
  the second is dropped

#### Scenario: The threshold is applied by the database

- **WHEN** the stored-Resource lookup runs
- **THEN** the query reads only the Topic's judged Resources and carries the distance threshold as a predicate, so no
  full corpus sort is performed and no other Topic's Resource is compared

#### Scenario: Another Topic's near-duplicate drops nothing

- **GIVEN** a page that only another Topic's Scan stored, within the near-duplicate threshold of this Scan's candidate
- **WHEN** this Topic's Scan dedupes its candidates
- **THEN** the candidate is not dropped, and it proceeds to the embed-filter

### Requirement: Embed-filter gates paid stages on topic-context relevance

The review SHALL embed the topic's effective context (`topicScanContext` — the topic's own `context` merged with its
attachments' `context`) and drop, as filtered, any Resource whose cosine similarity to that context embedding is below
the relevance threshold for that Resource's kind. The threshold SHALL be held per kind rather than shared across all of
them: a `watch` or `listen` Resource is described by a short blurb where a `read` Resource carries its whole body, so
the same similarity means something different for each, and one shared bar drops media for the length of its description
rather than for its relevance. Every kind's threshold SHALL be defined, so no kind falls back to an unstated default.
This gate SHALL run before either paid stage (Firecrawl fetch, LLM scoring), so a Resource that fails it incurs no fetch
or scoring spend — only the cheap embedding the gate itself required. When the topic's effective context is empty, the
filter SHALL fall back to embedding the topic `name`, mirroring the search ingester.

A queued Personal sources link and a link in a shared Comment skip the gate. The gate SHALL pass these Resources
whatever their similarity: a Resource that the Topic holds a Finding for, a url Source's own page, and a page whose
`filtered_findings` row has the Scan's Topic context hash. The scoring model already scored the page with that row
against the same context. The embedding model returns a slightly different vector for the same text on each call, so
without this rule a page near the threshold could pass one Scan's gate and fail the next one's.

#### Scenario: A below-threshold Resource is filtered before any paid stage

- **WHEN** a Resource that has to meet its kind's relevance threshold measures below it against the topic-context
  embedding
- **THEN** it is dropped as filtered and no Firecrawl fetch or scoring call is made for it (its embedding already ran,
  for the gate)

#### Scenario: An above-threshold Resource proceeds to fetch and scoring

- **WHEN** a Resource's similarity to the topic-context embedding is at or above its kind's threshold
- **THEN** it proceeds to the fetch stage

#### Scenario: A video is judged against the bar for its own kind

- **WHEN** a `watch` Resource scores below the `read` threshold but at or above the `watch` threshold
- **THEN** it survives the gate and proceeds to fetch and scoring, rather than being dropped for carrying a description
  instead of an article

#### Scenario: A page scored against the same context passes whatever it measures

- **GIVEN** a page whose Finding an earlier Scan's filter removed, and a Topic context that is unchanged since
- **WHEN** a Scan sends the page back and it measures below its kind's relevance threshold
- **THEN** it proceeds to the fetch stage, ranked by the similarity it measured

#### Scenario: An edited context measures a filtered page again

- **GIVEN** a page whose Finding an earlier Scan's filter removed, and a Topic context that was edited after it
- **WHEN** a Scan rediscovers the page and it measures below its kind's relevance threshold
- **THEN** it is dropped as filtered

#### Scenario: Empty effective context falls back to the topic name

- **WHEN** the topic's effective context is empty
- **THEN** the embed-filter compares against the embedding of the topic `name` rather than an empty context

#### Scenario: The limit defers embedding rather than charging past it

- **WHEN** the Scan's spend limit is already reached and further candidates remain unembedded
- **THEN** those candidates are counted as deferred, no embedding call is made or charged for them, and they stay
  eligible for a later Scan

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

### Requirement: Curation embeds queries and documents by the model's instruction convention

Curation SHALL embed the topic's effective context as the query side and each Resource as the document side, applying the embedding model's query instruction to the query side only and leaving documents as plain text, per the model's guidance. Both sides SHALL use the same model and dimension so their cosine similarity is meaningful — a vector-space mismatch yields a plausible but wrong similarity with no error — so the two call sites SHALL derive their model from one shared seam. Resource-to-Resource dedupe compares document embeddings and SHALL apply no instruction.

#### Scenario: The query side carries the instruction, the document side does not

- **WHEN** curation embeds the topic context for the relevance gate and a Resource for scoring or dedupe
- **THEN** the topic-context embedding is produced with the model's query instruction and the Resource embedding is produced from plain text

#### Scenario: Both embed sites share one vector space

- **WHEN** the topic context and a Resource are embedded and compared by cosine similarity
- **THEN** both were produced by the same model at the same dimension, so the similarity is valid

### Requirement: Curation reuses fresh content and revalidates stale content before fetching

Before any fetch of either path, curation SHALL resolve an embed-filter survivor's content by reuse or revalidation when possible, so already-stored content is not fetched again:

- **Reuse (free):** when the Resource already has `content` and `now − fetched_at < CONTENT_TTL_MS` (an env-overridable constant), curation SHALL score the stored `content` without any fetch, spend no fetch credit, and count the outcome as `reused`. This applies to a stored transcript exactly as it does to stored markdown.
- **Revalidate (free):** when the Resource has `content` that is stale (`fetched_at` at or beyond `CONTENT_TTL_MS`) and carries at least one stored validator (`etag` or `last_modified`), curation SHALL send a plain conditional GET to the Resource URL directly — not through Firecrawl — with `If-None-Match` and/or `If-Modified-Since` built from the stored validators, bounded by its own short `AbortSignal.timeout`. A `304 Not Modified` SHALL refresh `fetched_at`, reuse the stored `content`, spend no fetch credit, and count the outcome as `revalidated`. Any other status, a probe error or timeout, or absent validators SHALL fall through to the fetch. The probe SHALL NOT fail the Resource or the Scan.

The transcript path exposes no usable validators, so a stale video stores neither and always falls through to a fresh transcript fetch. That refetch is free, so nothing is lost by never revalidating a video.

#### Scenario: Fresh stored content is reused without any fetch

- **WHEN** a survivor already has `content` and its `fetched_at` is within `CONTENT_TTL_MS`
- **THEN** curation scores the stored content, makes no fetch call of either path, charges no fetch cost, and counts the outcome as `reused`

#### Scenario: A stored transcript is reused like stored markdown

- **WHEN** a video's transcript was stored by an earlier Scan and its `fetched_at` is within `CONTENT_TTL_MS`
- **THEN** curation scores the stored transcript, fetches no caption track, and counts the outcome as `reused`

#### Scenario: A stale Resource with a matching validator returns 304 and is reused

- **WHEN** a survivor's `content` is stale but it has a stored `etag` or `last_modified`, and a conditional GET to its URL returns `304`
- **THEN** curation refreshes `fetched_at`, reuses the stored content, makes no fetch call, charges no fetch cost, and counts the outcome as `revalidated`

#### Scenario: A non-304 conditional response falls through to Firecrawl

- **WHEN** the conditional GET returns any status other than `304`
- **THEN** curation abandons the probe result and performs the normal fetch for that Resource's path: Firecrawl for a page, a fresh caption track for a video

#### Scenario: A probe error or timeout falls through without failing the Resource

- **WHEN** the conditional GET throws or exceeds its `AbortSignal.timeout`
- **THEN** curation falls through to the fetch, and the probe failure neither fails the Resource nor the Scan

#### Scenario: Stale content with no stored validators skips straight to Firecrawl

- **WHEN** a survivor's `content` is stale and it has neither `etag` nor `last_modified`
- **THEN** curation makes no conditional GET and fetches directly — the Firecrawl scrape for a page, a fresh caption track for a video

### Requirement: Curation reads a Resource's stored body from object storage

When curation needs a Resource's stored page body that is not already in memory — for example scoring a Resource whose content an earlier Scan fetched — it SHALL read the body through `getResourceContent(content_key)` rather than from a Postgres column. The check that decides whether a Resource has stored content SHALL key on `content_key` being non-null. A read that fails — the object is missing, or object storage is unreachable — SHALL be treated as a cache miss and fall through to the normal fetch path, never failing the Resource or the Scan. Inline content could not fail to read, so this read is the one new way reuse can fail.

#### Scenario: A stored body is read from object storage for scoring

- **WHEN** curation scores a Resource whose body was fetched by an earlier Scan and is not in memory
- **THEN** it reads the markdown via `getResourceContent(content_key)` and scores that

#### Scenario: A Resource with no key has no stored content

- **WHEN** a Resource's `content_key` is null
- **THEN** curation treats it as having no stored content and does not attempt an object-storage read

#### Scenario: An unreadable stored object falls through to a fetch

- **WHEN** a Resource has a `content_key` but the object is missing or object storage errors on the read
- **THEN** curation logs it, treats the Resource as having no reusable content, and fetches the page again rather than failing the Resource

### Requirement: Deleting a Resource deletes its stored content

Deleting a Resource SHALL best-effort delete its stored content object via `deleteResourceContent(content_key)` when the Resource has a `content_key`, so a deleted Resource leaves no orphaned object. A best-effort delete failure SHALL NOT fail the deletion.

#### Scenario: Deleting a Resource removes its object

- **WHEN** a Resource with a `content_key` is deleted
- **THEN** its stored content object is best-effort deleted

### Requirement: The paid section is ordered by relevance, not discovery order

The review SHALL rank the embed-filter survivors by their cosine similarity to the topic-context embedding, descending,
and SHALL send them into the paid fetch-and-scoring section in that order. Queued personal links SHALL rank ahead of
every survivor. The Resources that the Topic holds a Finding for and the url Sources' own pages SHALL rank ahead of the
other survivors. The similarity is the value the embed-filter already computes for every candidate before any limit
applies; the review SHALL retain it rather than discard it after the threshold compare. When a per-Scan limit defers the
remainder, the Resources that were scored SHALL therefore be the highest-ranked survivors of the Scan rather than
whichever the database returned first.

Ranking SHALL NOT change which Resources pass the relevance gate, only the order in which the survivors are bought.

#### Scenario: The most relevant survivors are scored when a limit defers the rest

- **WHEN** a Scan produces more embed-filter survivors than a per-Scan limit allows into the paid section
- **THEN** the survivors sent through the paid section are the highest-ranked ones, and the lower-ranked remainder is
  deferred unscored

#### Scenario: A low-similarity Resource discovered first does not displace a better one

- **WHEN** a survivor at 0.36 similarity is returned by the database before a survivor at 0.98, and the limit admits
  only one
- **THEN** the 0.98 survivor is scored and the 0.36 survivor is deferred

#### Scenario: Ranking does not change the relevance gate

- **WHEN** the review ranks the survivors
- **THEN** exactly the Resources that passed the relevance gate are ranked, and no Resource that the gate dropped enters
  the ranking

### Requirement: The paid section runs under a bounded concurrency limit

The review SHALL run the paid fetch-and-scoring work for ranked survivors concurrently, bounded by an env-overridable
concurrency limit, instead of one Resource at a time. The limit SHALL be chosen deliberately and SHALL NOT be unbounded:
Firecrawl enforces per-plan concurrency, and a `429` falls back to the snippet, which would silently produce worse
Findings while appearing faster.

Per-Resource failure isolation SHALL be preserved under concurrency: one Resource's failure SHALL degrade only itself
and SHALL NOT abort the other running Resources or the Scan.

#### Scenario: Paid work runs concurrently up to the limit

- **WHEN** more ranked survivors remain than the concurrency limit
- **THEN** at most the limit's worth of fetch-and-score work runs at any moment, and the rest start as slots free

#### Scenario: The concurrency limit is env-overridable

- **WHEN** the environment sets the concurrency limit
- **THEN** the review uses that value instead of its default

#### Scenario: One Resource's failure does not abort the others

- **WHEN** a Resource's fetch or scoring throws while other Resources are running
- **THEN** that Resource is counted as failed, the running Resources continue, and the Scan is not failed

### Requirement: Same-Scan dedupe leaves exactly one survivor, the highest-similarity one

Curation's two dedupe stages SHALL remain inside the ranked pass and SHALL distinguish "already stored" from "already
admitted in this Scan". For each candidate, the content-hash check and the near-duplicate check SHALL compare against
both:

- the stored Resources that this Topic has judged, **excluding this Scan's own candidate ids**, and
- the content hashes and embeddings of candidates already admitted earlier in this Scan, held in memory.

For any set of duplicate or near-duplicate candidates within one Scan, exactly one SHALL survive, and because the pass
is ranked, the survivor SHALL be the highest-similarity member. Curation SHALL NOT drop every member of a duplicate set.

Pass 1 SHALL still embed and persist an embedding for every candidate, including ones later deferred, because embeddings
are global to the Resource and a deferred Resource must not need re-embedding on the next Scan. Persisting an embedding
SHALL NOT by itself mark a candidate as admitted.

#### Scenario: Two near-identical candidates in one Scan leave one survivor

- **WHEN** two candidates in the same Scan are within the near-duplicate threshold of each other
- **THEN** exactly one is admitted and the other is dropped as filtered — never both dropped

#### Scenario: The surviving member is the higher-scoring one

- **WHEN** two near-duplicate candidates in the same Scan have different similarities to the topic context
- **THEN** the higher-similarity candidate is the one admitted

#### Scenario: A candidate is not treated as its own stored duplicate

- **WHEN** pass 1 has persisted embeddings for every candidate and the ranked pass then checks a candidate for
  near-duplicates
- **THEN** the stored-Resource comparison excludes this Scan's candidate ids, so a candidate is not dropped against its
  own persisted row or against a not-yet-admitted sibling

#### Scenario: A deferred candidate keeps its embedding

- **WHEN** a candidate is embedded in pass 1 and then deferred by a per-Scan limit
- **THEN** its embedding is persisted and a later Scan reuses it rather than re-embedding it

### Requirement: A scan-report failure does not fail the Scan

Curation SHALL isolate the scan-report call. The report runs after every Finding for the Scan has already been upserted, so a failure there SHALL be logged, SHALL leave `scans.scan_summary` empty, and SHALL let the Scan close as `succeeded` carrying the Findings it already wrote.

Curation SHALL NOT isolate the topic-context load the same way: without the topic embedding there is no relevance gate and nothing can be scored, so a failure there SHALL continue to fail the Scan.

#### Scenario: A thrown scan report still yields a succeeded Scan with its Findings

- **WHEN** the scan-report call throws after the Scan's Findings have been written
- **THEN** the failure is logged, `scan_summary` is empty, and the Scan closes as `succeeded` with its Findings intact

#### Scenario: A succeeded Scan with an empty summary still emails

- **WHEN** a Scan succeeds with Findings but an empty `scan_summary`
- **THEN** the scheduled email still sends, because only a `succeeded` Scan emails and this Scan succeeded

#### Scenario: A topic-context failure still fails the Scan

- **WHEN** loading or embedding the topic's effective context throws
- **THEN** the Scan is marked `failed`, because no Resource could have been gated or scored

### Requirement: Fetched content is scanned before it is scored

Curation SHALL pass a Resource's fetched content through the scanner's source-content layer before any scoring call reads it. Content the scanner flags SHALL drop the Resource as filtered under its own scanner drop reason, counted with the other drop causes and named in the report, and SHALL NOT be scored or stored as the basis of a Finding. A scanner that is unset, unreachable, or timing out SHALL leave the content unflagged and the Scan unaffected.

#### Scenario: Flagged content produces no Finding

- **WHEN** the scanner flags a fetched page's content
- **THEN** no scoring call is made for that Resource, no Finding is written, and the drop is counted under the scanner reason

#### Scenario: Unflagged content scores normally

- **WHEN** the scanner returns no detection for a fetched page
- **THEN** scoring proceeds exactly as it does today

### Requirement: Survivors are fetched by the path their kind selects, with a snippet fallback

For each embed-filter survivor that reaches the fetch stage and is neither reused nor revalidated (see the reuse-and-revalidation requirement), curation SHALL fill the Resource's content by the path its kind and url select, write the fetched text to object storage, store its `content_key` and `content_bytes` on the Resource, refresh `resources.fetched_at`, persist any origin `etag`/`last_modified` the fetch exposes (leaving them null when it does not), and count the outcome as `fetched`. It SHALL score the in-memory text in the same pass so the fetch does not round-trip through object storage.

The paths that fill content, checked in this order:

- **Declared transcript (free).** A Resource whose Source declared a transcript address in `resources.transcript_url` — a podcast feed's `<podcast:transcript>` today — SHALL be filled from that address whatever its kind: a plain bounded GET straight to the origin, every redirect hop checked, read down to its words by the same cue reader the caption tracks use, charging zero. A transcript address exposes no validators of the page's own, so `etag` and `last_modified` stay null and a stale one refetches instead of revalidates.
- **Show notes (no fetch).** A `listen` Resource with no declared transcript SHALL NOT be fetched at all: an episode page is a player and its show notes, and the notes are already in the snippet, so curation scores the snippet and spends nothing.
- **Forum thread (free).** A `read` Resource on a forum host that serves its own threads SHALL be filled from that forum's api instead of scraped: the post's body followed by its replies, joined as plain text, charging zero. A thread's substance is in its replies, so a path that reads only the opening post scores a question with its answers withheld. Reddit is the one such host today, and it rejects Firecrawl outright, so this path is what fills a Reddit Resource at all. The request SHALL go through the same queue and request gap that forum's ingester uses, so the fetch stage keeps to the rate the forum asks for. A forum publishing no such api keeps the Firecrawl path.
- **Firecrawl (billed).** Every other Resource except a video on a supported caption host and a post on a supported forum host SHALL be fetched as page markdown via Firecrawl (raw HTTP, `FIRECRAWL_API_KEY`), charging the Firecrawl per-fetch rate. This includes a `watch` Resource on any host with no readable captions — Loom, TED, TikTok — because only the hosts below publish a caption track the transcript path can read.
- **Caption track (free).** A `watch` Resource whose url parses to a video id on a host that publishes captions keylessly SHALL instead be filled from that video's published caption track: ask the host for the video's track list, prefer the first track whose language code begins with `en` and otherwise the first published one, fetch it, and join it into plain text. These paths go straight to the host, spend no vendor credit, and SHALL charge zero. The supported hosts are:

  - **YouTube** — the player endpoint lists the tracks, which are served as `json3`. The list SHALL be requested as a mobile client, because the caption urls the web client hands out are gated and serve an empty body.
  - **Vimeo** — the player config lists the tracks, which are served as WEBVTT. A video whose owner restricted embedding answers `403`, which is a failed fetch like any other.
  - **Dailymotion** — the player metadata lists the tracks, which are served as SRT.

  A host SHALL be added only on evidence that its captions can actually be read without a key, not on the presence of a caption feature. A url on a `watch` host with no supported caption path SHALL take the Firecrawl path unchanged.

  Because a caption url comes back inside a remote payload instead of being composed by curation, it SHALL be fetched only when it is an `https` url within the host's own caption domain. A domain check is the property that matters, since these hosts serve captions from their own separate caption hosts and cdn shards instead of from one fixed endpoint.

  A caption response SHALL be judged empty by its joined text instead of by its status, because a gated caption url answers `200` with a zero-byte body instead of an error.

  Caption lines SHALL join on a space and the segments within a line SHALL join directly. A line ends without trailing whitespace, so joining every segment directly runs each line's last word into the next line's first.

Kind alone SHALL NOT select a caption path: a `watch` Resource on an unsupported host has no caption track to read, and sending it down that path would fail a fetch that Firecrawl serves. A declared `transcript_url` outranks every kind-based rule, and `listen` is the one kind that selects on its own — to no fetch at all, never to a paid one.

Each fetch SHALL report the dollars it spent, and curation SHALL charge that amount to the `fetch` entry of the Scan's stage costs. A transcript therefore meters into the same entry as a scrape instead of earning one of its own, and leaves that entry unchanged because it costs nothing. Every path counts its outcome as `fetched` — the show-notes path too, since scoring is paid whichever way the content arrived — so a transcribed video or a snippet-scored episode counts against the Scan's scored-resource ceiling like any other scored Resource.

A video with no published caption track, an unreadable player payload, or a transcript that joins to nothing SHALL be treated as a failed fetch. On a fetch failure of any path, curation SHALL fall back to the Resource's native snippet — never the bare title — as the text to score, leaving `content_key` null. On an object-storage write failure it SHALL best-effort delete the object, leave `content_key` null, and fall back to the snippet, mirroring the attachment orphan-cleanup posture. Neither failure SHALL fail the Resource or the Scan.

#### Scenario: Content is fetched and stored

- **WHEN** a survivor is fetched successfully by either path
- **THEN** the fetched text is written to object storage, the Resource stores its `content_key` and `content_bytes`, `fetched_at` is refreshed, the outcome is counted as `fetched`, and scoring runs against the in-memory text without re-reading it from object storage

#### Scenario: A video on a supported host is scored on its transcript

- **WHEN** a `watch` survivor's url carries a video id on YouTube, Vimeo, or Dailymotion and the video publishes a caption track
- **THEN** curation fetches that caption track instead of calling Firecrawl, joins it into plain text, and scores the transcript instead of the video's description

#### Scenario: Each host's own payload shape yields the same track list

- **WHEN** curation reads a track list from YouTube's player endpoint, Vimeo's player config, or Dailymotion's player metadata
- **THEN** each maps to the same track shape of a language code and a url, so one preference rule and one fetch serve all three

#### Scenario: An English track is preferred over the other published ones

- **WHEN** a video publishes caption tracks in several languages, listed in the host's own order so English is not first
- **THEN** curation picks the first track whose language code begins with `en`, and falls back to the first published track when there is none

#### Scenario: Both caption file formats read down to their words

- **WHEN** a track arrives as WEBVTT with a header and numbered cues, or as SRT with comma-punctuated timestamps
- **THEN** the cue numbers, timing lines, notes, and inline markup are dropped and only the spoken words are kept

#### Scenario: Caption lines do not run their words together

- **WHEN** one caption line ends with a word and the next begins with another
- **THEN** the joined transcript keeps them as two words instead of fusing them into one

#### Scenario: A video with no captions scores its snippet

- **WHEN** a `watch` survivor is on a supported host but publishes no caption track, or its owner restricted access to the track list
- **THEN** its content is left unset, `content_key` stays null, and it is scored on its native snippet exactly as a failed scrape is

#### Scenario: Every way a host addresses a video takes the transcript path

- **WHEN** a `watch` survivor's url is a YouTube watch page, short link, short, embed, or live replay; a Vimeo plain, channel, group, or player link; or a Dailymotion video url or `dai.ly` short link
- **THEN** curation reads the video id out of it and fetches its caption track, instead of treating only the canonical form as a video

#### Scenario: A video on an unsupported host keeps the Firecrawl path

- **WHEN** a `watch` survivor's url is on Loom, TED, TikTok, Rumble, or any other host with no supported caption path
- **THEN** curation fetches it via Firecrawl and charges the Firecrawl per-fetch rate, unchanged from today

#### Scenario: A transcript meters into the fetch entry without growing it

- **WHEN** a Scan fills a video's content from its caption track
- **THEN** the fetch charges zero into `stage_costs.fetch` — no other entry — and the outcome still counts as `fetched` against the scored-resource ceiling

#### Scenario: A caption url outside the host's own domain is not fetched

- **WHEN** a track list names a url that is not `https` or that points outside the host's caption domain
- **THEN** curation does not fetch it, the transcript fetch fails, and the Resource is scored on its snippet

#### Scenario: Fetch validators are persisted when exposed

- **WHEN** the fetch response exposes an origin `etag` or `last_modified`
- **THEN** curation stores them on the Resource so a later Scan can send a conditional GET, and leaves them null when the response exposes neither

#### Scenario: Fetch failure falls back to the snippet

- **WHEN** the fetch for a survivor fails on either path
- **THEN** scoring runs against the Resource's native snippet, `content_key` stays null, and the Resource is not failed

#### Scenario: An object-storage write failure falls back to the snippet

- **WHEN** the object-storage write for a fetched survivor fails
- **THEN** curation best-effort deletes the object, leaves `content_key` null, scores the snippet, and does not fail the Resource or the Scan

#### Scenario: A forum post is fetched with its replies

- **WHEN** a `read` Resource on a supported forum host reaches the fetch stage
- **THEN** its body and its replies are read from that forum's own api, joined as the text to score, stored like any other fetched body, and charged nothing

#### Scenario: A forum post does not take the Firecrawl path

- **WHEN** a Resource's url is on a supported forum host
- **THEN** it is not sent to Firecrawl, which that host refuses, and no Firecrawl fetch is billed for it

#### Scenario: A failed forum fetch falls back to the snippet

- **WHEN** the forum's api answers with an error, or no credentials for it are configured
- **THEN** the fetch counts as failed, the Resource is scored on its native snippet, `content_key` stays null, and neither the Resource nor the Scan fails

### Requirement: A scan prunes the topic to its max results, sparing bookmarked and rated Findings
After a scan writes its Findings, a scan SHALL keep only the topic's top `max_results` Findings by relevance score and
delete the rest, except Findings a user bookmarked or rated, which are never pruned. Each deleted Finding that
holds a reviewed context hash SHALL leave a `filtered_findings` row, as the requirement on filtered Findings states,
and its Resource SHALL be kept. A Finding is
spared if a user with access bookmarked it or if it has a rating. A view SHALL NOT spare a Finding: opening one is
incidental, and sparing every opened Finding would leave an actively read topic unable to prune at all. User feedback
SHALL NOT be read here either, since feedback stays record-only and never reaches the ranking path. A lowered
`max_results` takes effect at the next scan; editing the value never deletes rows on its own. A raised `max_results`
takes effect at the next scan too, which fills the open places from new pages and from the best pages filtered before.

Sparing a rating alongside a bookmark matters because a re-score can lower a Finding's relevance score. Without it,
editing a topic's prompt would silently delete the rating attached to whatever the new context scores lower.

A Finding SHALL also be spared if it has a Comment, so a re-score never deletes what a person wrote. A Reaction SHALL
NOT spare a Finding, because its author is not shown and the Topic's owner cannot remove it. A Comment from an author
under an admin block, or in a block with the Topic's owner, SHALL NOT spare a Finding.

A Finding SHALL also be spared while a public Skill Topic follows the package that is stored with it. Once that Skill is
deleted or no longer public, the Finding counts like any other from the next scan.

#### Scenario: The prune keeps the top of the ranking
- **WHEN** a scan finishes on a topic with more Findings nobody bookmarked or rated than its `max_results`
- **THEN** only the top `max_results` by relevance score remain, plus every bookmarked or rated Finding

#### Scenario: Editing max results does not delete rows
- **WHEN** an owner lowers a topic's `max_results`
- **THEN** no Finding is deleted until the topic's next scan prunes to the new value

#### Scenario: A re-score that lowers a score keeps a rated Finding
- **WHEN** an edited topic context re-scores a rated Finding below its topic's `max_results` cut
- **THEN** the Finding remains with its updated score and explanation, and its rating is intact

#### Scenario: Being read does not spare a Finding from the limit
- **WHEN** an unrated, unbookmarked Finding the user has opened falls past the topic's `max_results` cut
- **THEN** it is pruned like any other, so reading a topic never stops it pruning

#### Scenario: A Finding with a Comment is spared
- **WHEN** a Finding that holds a Comment falls past the topic's `max_results` cut
- **THEN** the Finding and its Comment remain

#### Scenario: A Reaction does not spare a Finding
- **WHEN** a Finding that holds Reactions and no Comment falls past the topic's `max_results` cut
- **THEN** it is pruned, and its Reactions are deleted with it

#### Scenario: Deleting the Comment lets the Finding prune
- **WHEN** a Topic's owner deletes the one Comment on a Finding past the cut
- **THEN** the next scan prunes that Finding

#### Scenario: A removed Finding leaves a filtered row
- **WHEN** a scan's filter deletes a Finding past the topic's `max_results` cut
- **THEN** a `filtered_findings` row for its Topic and Resource is written in the same transaction, and the Resource
  stays

#### Scenario: A raised max results fills at the next scan
- **WHEN** an owner raises a topic's `max_results` and the topic's next scan rediscovers pages filtered before
- **THEN** the best of those pages are judged again, one for each open place, and no Finding is written before that scan

#### Scenario: A Finding whose package has a Skill is spared
- **GIVEN** a topic whose `max_results` of 20 is full and five more Findings whose packages have a public Skill Topic
- **WHEN** a scan prunes the topic
- **THEN** all 25 remain, and the five take none of the 20 places

#### Scenario: The Skill of a spared Finding is deleted
- **WHEN** the Skill Topic that spared a Finding is deleted or made private
- **THEN** the next scan ranks that Finding with the others and prunes it if it falls past the cut

### Requirement: A fetched page's own title replaces a title read off the url

A Resource discovered as a link carries no title of its own, so ingestion's derive-a-title rule falls back to the url's last path segment, which names a page only when its url happens to. A sha, an id, or a bare directory name renders as a Finding that names nothing.

When a Resource is fetched by the Firecrawl path, the fetch SHALL return the page's own title from the metadata that response already carries — the same metadata the `etag` and `last_modified` are read from — and the fetch SHALL store it on the Resource in the same row update that stores `content_key`, `content_bytes`, and the validators.

The title SHALL be stored only when the Resource's stored title is the one the derive-a-title rule reads from the url alone, compared without case so an anchor word matches the path segment it points at. A title an ingester supplied, and a title the rule read from a native snippet line, SHALL be left as they are: a page's own title is often its site's name rather than the page's, so replacing a title that already names the page would read worse. A Resource with no stored title at all SHALL take the page's title by the same comparison rather than by an exception to it: ingestion leaves a title unset only where the url yields no segment to read either, so both sides are empty and the rule already holds.

The paths that read no page SHALL return no title, and SHALL leave the stored title untouched: a declared transcript, a caption track, and an episode scored on its show notes have no page whose title to read. A fetch that fails SHALL likewise leave the title as it stands, alongside the snippet fallback it already performs.

This SHALL add no fetch and no cost. The title travels in a response the fetch already makes and already parses.

#### Scenario: A commit page retitles a Finding named by its sha

- **WHEN** a survivor whose stored title is its url's last path segment is fetched through Firecrawl and the response's metadata names the page
- **THEN** the Resource's title becomes the page's own title, stored in the same update as its content key, and the Finding renders under that name

#### Scenario: A title that already names the page is kept

- **WHEN** a survivor whose title came from its ingester, or from a line of its own snippet, is fetched and the page names itself something else
- **THEN** the stored title is left as it is

#### Scenario: An anchor word matching its path is treated as read off the url

- **WHEN** a survivor's stored title differs from its url's last path segment only in case
- **THEN** it counts as read off the url and the page's own title replaces it

#### Scenario: A transcript leaves the title alone

- **WHEN** a survivor is filled from a declared transcript, a caption track, or its show notes
- **THEN** no page title is read and the Resource's stored title is unchanged

### Requirement: A url Source's own page reaches the scoring model

The page a url Source names SHALL pass the relevance gate whatever its similarity, and SHALL skip both dedupe stages, so
the scoring model reads every page that a user added as a Source. Its title is often only its url's last path segment,
which says little to the embedding and matches the same segment on another page. Its score and the Topic's max findings
then decide whether its Finding stays, the same as for any other Resource. A url Source's saved url SHALL be compared in
its canonical form, so a saved url with a trailing slash still matches the page that the url ingester stored.

#### Scenario: A source page below the bar is still scored

- **GIVEN** a url Source whose page measures below its kind's relevance threshold
- **WHEN** a Scan reviews the page
- **THEN** the page is fetched and scored instead of being filtered at the gate

#### Scenario: Two source pages with the same title both reach the model

- **GIVEN** two url Sources whose pages have the same title, read from their urls
- **WHEN** a Scan dedupes its candidates
- **THEN** both pages are scored, and neither is dropped as a duplicate of the other

### Requirement: A per-Scan spend limit halts paid stages

The review SHALL enforce, before each Resource is dispatched into the paid fetch-and-scoring section, two per-Scan
limits: the existing USD spend limit, and a `MAX_SCORED_RESOURCES_PER_SCAN` count limit (env-overridable) on how many
Resources are sent through the paid section in the Scan. The count limit SHALL bound every Resource that enters the paid
section — whether its content was reused, revalidated, or freshly fetched — because scoring is paid in every case.

The USD limit is a **Scan-level** limit, not a review-level one: it is created before ingestion, ingestion spend charges
against it, and its configuration name SHALL name the Scan instead of review. The review therefore starts with whatever
ingestion already spent already counted.

What a Scan has spent SHALL be passed between stages as a value instead of accumulated in one object shared across them.
Ingestion returns what it spent, the review receives it and returns what it leaves behind, and the limit each stage
reads is the running total it was handed. A Scan's stages may run in separate processes, so a shared object mutated in
place would let the review start from zero and spend the limit twice.

The USD limit SHALL be bounded within an attempt: before a Resource enters the paid section, its largest cost at the
fetch and scoring rates SHALL be reserved inside the Scan's budget, as the spend-reservations capability states, and a
Resource SHALL be deferred once the spent and reserved dollars reach the limit, so the Resources running under the
concurrency limit pass the limit by at most one Resource's largest cost. The count limit stays a check before
dispatch, so the fetch-outcome counts (`reused + revalidated + fetched`) MAY exceed it by up to `(concurrency - 1)`.

Once either limit is reached, the review SHALL stop dispatching further paid work and leave the remaining Resources
unscored, left for a later Scan, without failing the Scan. The free stages that spend nothing — the hash dedupe, the
embedding dedupe, and the relevance comparison itself — SHALL NOT be truncated by either limit; embedding, which is
metered, SHALL defer past the USD limit as the embed-filter requirement states.

#### Scenario: A limit halts further paid work

- **WHEN** the Scan reaches either the USD limit or the `MAX_SCORED_RESOURCES_PER_SCAN` count mid-review
- **THEN** no further fetch, revalidation, or scoring work is dispatched for the remaining Resources

#### Scenario: The count limit halts paid work independent of spend

- **WHEN** the Scan's `reused + revalidated + fetched` count reaches `MAX_SCORED_RESOURCES_PER_SCAN` while the USD limit
  is not yet reached
- **THEN** the remaining survivors are deferred unscored, even though spend is under the dollar limit

#### Scenario: Ingestion spend counts against the same limit

- **WHEN** a Scan's ingestion charges enough to reach the USD limit before the review starts
- **THEN** the review dispatches no paid work and defers its candidates, because the limit it reads already includes
  ingestion spend

#### Scenario: Spend survives the boundary between stages

- **GIVEN** a Scan whose ingestion charged against the limit
- **WHEN** the review runs in a different process from the one that ingested
- **THEN** the review reads the total ingestion already spent, instead of starting from zero

#### Scenario: Running work may overshoot a limit

- **WHEN** the count limit is reached while other Resources are already running under the concurrency limit
- **THEN** those running Resources finish and are counted, so the Scan may exceed the count limit by up to
  `(concurrency - 1)` Resources, and this is not an error, while the USD limit is passed by at most one Resource's
  largest cost because each running Resource reserved its maximum before it started

#### Scenario: Unscored Resources wait for a later Scan and the Scan still succeeds

- **WHEN** a limit leaves some discovered Resources unscored
- **THEN** those Resources get no Finding this Scan, the Scan is still `succeeded`, and they remain eligible for a later
  Scan

#### Scenario: Free stages run regardless of the limits

- **WHEN** a limit has been reached
- **THEN** the dedupe and relevance-comparison stages still run for the Resources that already have embeddings, since
  they incur no metered spend

### Requirement: A weighted signal orders the scoring examples

A Finding's reaction signal SHALL be the sum of the account weight times 2 for each distinct author with at least one
Comment on the Finding, and the account weight times 1 for each Reaction on the Finding. The account weight SHALL be the
age and reputation factors the invite limit uses. The signal SHALL leave out authors under an admin block and authors in
a block with the Topic's owner. Reactions on a Comment SHALL NOT count.

#### Scenario: The examples list signal above a thumbs up

- **WHEN** a Topic has a bookmarked page, a page whose signal is at least 2, and a page rated thumbs up
- **THEN** the scoring examples list the bookmarked page first, then the page with the signal, then the thumbs up

#### Scenario: A Comment from an established account outranks a thumbs up

- **WHEN** a Topic has one page with a Comment from an established account and another page rated thumbs up
- **THEN** the scoring examples list the first page before the second

#### Scenario: Many Comments from one author count once

- **WHEN** one established account writes fifty Comments on a Finding
- **THEN** that Finding's signal is 2

#### Scenario: A few new accounts do not move the examples

- **WHEN** five accounts created that day each press a type on one Finding
- **THEN** that Finding's signal is under 2 and its page joins no example list

#### Scenario: A thumbs down still removes the page

- **WHEN** a Finding with a high signal is rated thumbs down
- **THEN** its page is listed with the pages rated down and never with the liked ones

### Requirement: The scoring examples hold no Comment text

A scoring example line SHALL hold a page's title and host only. No Comment's body, the Topic owner's included, SHALL
be on an example line.

#### Scenario: The owner's Comment is not on the example line

- **WHEN** a Topic's owner writes a Comment on a Finding they bookmarked
- **THEN** the next Scan's scoring examples list that page with its title and host and none of the Comment's text

### Requirement: A link in a shared Comment is reviewed as a Personal sources link is

Sharing a Comment SHALL store each url in its body as a pending Comment link of the Comment's Topic, and unsharing
SHALL delete them. A Scan SHALL add the Topic's pending Comment links to its discovered Resources. The review SHALL
skip the embedding gate for them, score them with the Topic's ordinary scoring prompt, add the bonus a deliberate
Personal sources send gets, and mark each link considered.

#### Scenario: A shared link is scored with the bonus

- **WHEN** an editor shares a Comment that holds a url and the Topic's next Scan runs
- **THEN** the page is scored without the embedding gate, its score includes the Personal sources bonus, and the
  resulting Finding is an ordinary Finding with no sender-private explanation

#### Scenario: A link is considered once

- **WHEN** a second Scan runs after the first considered the link
- **THEN** the link is not added to that Scan's discovered Resources

#### Scenario: An unshared Comment's link is not scored

- **WHEN** an editor unshares the Comment before the next Scan
- **THEN** no pending link remains and the Scan does not add the page for that Comment

#### Scenario: An unshared Comment's url stays text

- **WHEN** a follower's unshared Comment holds a url
- **THEN** no Comment link is stored and no Scan reads the url

### Requirement: A shared Comment's links follow its share

A shared Comment's pending links SHALL stay out of a Scan while its Finding is rated thumbs down, or while its author
is under an admin block or in a block with the Topic's owner. An edit that takes a share back SHALL delete the
Comment's pending links.

#### Scenario: A left-out shared Comment's link waits

- **WHEN** a Scan runs while a shared Comment's Finding is rated thumbs down, or while its author is under an admin
  block or in a block with the Topic's owner
- **THEN** the Scan does not add that Comment's pending link, and a later Scan adds it once that changes

#### Scenario: An edit that takes a share back deletes the pending link

- **WHEN** an author who may not edit the Topic edits a waiting shared Comment that holds a url
- **THEN** no pending link remains and the next Scan does not add the page for that Comment

### Requirement: A topic's own CarlNotes pages are never its Findings

The review SHALL drop every discovered Resource whose url is the topic's own page on CarlNotes, or a page after it: on
carlnotes.com, www.carlnotes.com, or the app's configured host, at `/topics/<the topic's id>` or a path after it. The
drop SHALL happen before any stage that is paid for. Other CarlNotes pages, such as the docs, the release notes, and
another topic's pages, SHALL be reviewed like any other page.

#### Scenario: A topic's own podcast episode page is dropped

- **WHEN** a Scan of a topic discovers that topic's podcast episode page on carlnotes.com
- **THEN** the page is not reviewed, scored, or kept as a Finding

#### Scenario: The docs are still reviewed

- **WHEN** a Scan discovers a CarlNotes docs page or the release notes
- **THEN** the page is reviewed like any other page

#### Scenario: Another topic's page is still reviewed

- **WHEN** a Scan of one topic discovers another topic's page on carlnotes.com
- **THEN** the page is reviewed like any other page

### Requirement: A filtered Finding leaves a row that the next Scan reads

As the filter that closes a Scan deletes a Finding, it SHALL write a `filtered_findings` row keyed by Topic and
Resource, in the same transaction. The row SHALL hold the Topic context hash and the content hash that the page was
scored against, its score, its personal source bonus, and the time, and SHALL hold no relevance explanation or other
text. A Finding with no reviewed context hash SHALL leave no row. A later Scan SHALL skip a rediscovered page while
its row still holds.

#### Scenario: A page that the limit removed is not scored again

- **GIVEN** a Topic at its `max_results` whose last Scan's filter removed fourteen Findings
- **WHEN** the next Scan rediscovers those fourteen pages with the Topic's context and their content unchanged
- **THEN** none of the fourteen is fetched or scored, and the Scan's paid section goes to pages it has not judged

#### Scenario: The row holds hashes and numbers only

- **WHEN** the filter removes a Finding that had a private annotation
- **THEN** its row holds the two hashes, the score, and the bonus, and no text

#### Scenario: A retried review writes the same rows

- **GIVEN** a review whose first attempt removed Findings and wrote their rows before its worker died
- **WHEN** the next attempt's filter runs
- **THEN** each Topic and Resource still has one row, and none is doubled

### Requirement: A filtered row holds only while what it was scored against still stands

A `filtered_findings` row SHALL hold only if its Topic context hash equals the Scan's, its content hash equals the
Resource's, its personal source bonus is at least the bonus that this Scan requires, and no chapter of the Topic holds a
rating that waits for the page's next Finding. A page whose row no longer holds SHALL be reviewed again. A url Source's
own page SHALL be read on every Scan whatever its row says. A row SHALL be deleted as its page's paid work starts, not
before.

#### Scenario: An edited Topic context sends the page back to the model

- **GIVEN** a page with a filtered row
- **WHEN** the owner edits the Topic's prompt and a Scan rediscovers the page, which meets its kind's relevance
  threshold
- **THEN** the page is fetched and scored again

#### Scenario: Changed content sends the page back to the model

- **WHEN** a rediscovered page's stored content hash differs from the hash in its filtered row
- **THEN** the page is scored again against the current Topic context

#### Scenario: A stronger personal source bonus sends the page back to the model

- **GIVEN** a page filtered with no personal source bonus
- **WHEN** a sender deliberately sends its link to the Topic and the next Scan runs
- **THEN** the page is scored again with the bonus

#### Scenario: A deferred page keeps its row

- **GIVEN** a page with a filtered row that a Scan sends back to the model
- **WHEN** the Scan reaches its page or spend limit, or the user stops it, before the page's paid work starts
- **THEN** the row stays, so the page passes the next Scan's relevance gate if the Topic context is unchanged

#### Scenario: A url Source's own page is read on every Scan

- **GIVEN** a url Source whose page's Finding the filter removed
- **WHEN** the next Scan runs
- **THEN** the page is scored again

#### Scenario: A rated chapter keeps its page in the review

- **GIVEN** a chapter that a user rated after its Finding was filtered out
- **WHEN** a Scan rediscovers the chapter's page
- **THEN** the page is scored, its new Finding takes the chapter's rating, and the chapter's own rating is cleared

### Requirement: An open place is filled from the pages filtered before

Before the paid stage, the review SHALL rank the Topic's Findings together with the filtered rows of this Scan's
rediscovered pages, in the filter's own order, and SHALL send back to the model each filtered page that ranks inside
`max_results`, best first, one page per open place. A filtered row SHALL rank as the oldest, so a tie stays with the
Finding that the Topic keeps. A page judged again that ends with no Finding SHALL leave no row, so it holds no place
on a later Scan.

#### Scenario: A raised limit is filled from the best filtered pages

- **GIVEN** a Topic with ten Findings whose owner raises `max_results` from 10 to 15, and twelve filtered pages that a
  Scan rediscovers
- **WHEN** the Scan reviews
- **THEN** the five best-scored of the twelve go back to the model, and the other seven are skipped

#### Scenario: A newly exempt Finding opens one place

- **GIVEN** a full Topic on which a user bookmarks one kept Finding, and filtered pages that a Scan rediscovers
- **WHEN** the Scan reviews
- **THEN** the one best-scored filtered page goes back to the model

#### Scenario: A full Topic judges nothing again

- **GIVEN** a Topic at its `max_results` with no place open
- **WHEN** a Scan rediscovers only filtered pages
- **THEN** no filtered page goes back to the model

#### Scenario: A tie stays with the kept Finding

- **GIVEN** a filtered page whose score equals the lowest kept Finding's
- **WHEN** the Scan ranks them
- **THEN** the kept Finding keeps its place, and the filtered page is skipped

#### Scenario: A page judged again with no Finding gives its place back

- **GIVEN** a filtered page that was sent back to the model and found unsafe
- **WHEN** the Scan ends
- **THEN** the page has no Finding and no row, and the next Scan's open place goes to the next-best filtered page

### Requirement: A Scan that rediscovers only judged pages reviews nothing

A Scan whose discovered pages each hold a Finding that still matches or a filtered row that still holds, with no
place open, SHALL score nothing, SHALL write no recap, and SHALL succeed with a kept count of zero. The filter SHALL
still run, and SHALL delete no Finding that a user bookmarked, rated, or commented on.

#### Scenario: A quiet feed costs nothing to review

- **GIVEN** a full Topic whose Sources return only pages that it already judged
- **WHEN** a scheduled Scan runs
- **THEN** no page is fetched or scored, the Scan succeeds with no recap, and its email says there is nothing new

### Requirement: A filtered Finding's Resource and images are kept

The filter SHALL delete the Finding alone. Its Resource, the Resource's stored content and embedding, and its
Resource Images SHALL be kept, because a film narrates a Resource and a later Scan may judge the page again. A
filtered row SHALL be deleted with its Topic and with its Resource.

#### Scenario: A film still shows a removed page's images

- **GIVEN** a published Podcast Episode whose chapter narrates a page whose Finding the filter later removed
- **WHEN** its film is rendered again
- **THEN** the chapter shows the Resource's stored images

### Requirement: A Firecrawl rate limit or server error is retried before the snippet is scored

A Firecrawl fetch that gets a 429 or a 5xx SHALL be tried again with a backoff, up to four attempts, before the fetch
counts as failed, and SHALL start no wait that would end after the review attempt's model call wait deadline. A spent
Firecrawl credit SHALL NOT be retried, and SHALL be reported once a sweep as a threshold crossing, never once a page.

#### Scenario: A rate-limited fetch succeeds on a later attempt

- **WHEN** a page's Firecrawl fetch gets a 429 and its next attempt succeeds
- **THEN** the page is scored on its fetched text, and nothing is reported

#### Scenario: A spent credit is reported once a sweep

- **GIVEN** Firecrawl credits that run out while thirty Scans review
- **WHEN** the sweep runs
- **THEN** one threshold crossing reports the spent credit, and each page is scored on its snippet

### Requirement: A page scored after a fault on Firecrawl's side is read again

A Finding scored on its snippet because its fetch failed for a reason other than the page itself SHALL be written with
no reviewed context hash, so the next Scan that rediscovers the page reads it again. Only Firecrawl's report that it
could not read the page, a failed status other than 401, 402, 408, 429, or a server error, or a page with no content,
SHALL keep the hash, because another fetch would fail the same way.

#### Scenario: A failed fetch is read again by the next Scan

- **GIVEN** a page scored on its snippet because its Firecrawl fetch was rate limited on every attempt
- **WHEN** the Topic's next Scan rediscovers the page
- **THEN** the page is fetched and scored again, though the Topic's context and the page's content are unchanged

#### Scenario: A fetch that timed out is read again by the next Scan

- **GIVEN** a page scored on its snippet because its Firecrawl request timed out
- **WHEN** the Topic's next Scan rediscovers the page with its context and content unchanged
- **THEN** the page is fetched and scored again

#### Scenario: A page that cannot be read is not fetched again

- **GIVEN** a page scored on its snippet because Firecrawl answered that the page refused it
- **WHEN** the Topic's next Scan rediscovers the page with its context and content unchanged
- **THEN** the page is not fetched or scored again
