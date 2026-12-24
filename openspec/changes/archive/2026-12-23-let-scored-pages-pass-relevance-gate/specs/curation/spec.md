# Spec Delta

## MODIFIED Requirements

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
