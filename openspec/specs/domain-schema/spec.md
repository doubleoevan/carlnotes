# domain-schema Specification

## Purpose
TBD - created by archiving change add-domain-schema. Update Purpose after archive.

## Requirements

### Requirement: Canonical domain entities are persisted

The schema SHALL define the domain vocabulary as Drizzle tables: Topic, Source, Scan, Resource, Finding, Subscription, Team, and Integration, plus a `users` table and the `team_members` and `team_topics` joins. Entity names MUST be singular in code and plural as table names. No rejected term (Channel, Item, Update, Run, Crawl, Group, List, Cohort, Follow, Org, Workspace) SHALL be used as a domain entity, table, or type name. This scopes to domain nouns only — incidental substrings in standard column names (e.g. `updated_at`, `created_at`) are exempt.

#### Scenario: Schema type-checks and exposes every entity

- **WHEN** `bunx tsc -b` runs against the repository
- **THEN** `packages/db/schema.ts` compiles and exports a Drizzle table for each of `topics`, `sources`, `scans`, `resources`, `findings`, `subscriptions`, `teams`, `team_members`, `team_topics`, `integrations`, and `users`

#### Scenario: No rejected domain noun appears

- **WHEN** the schema's entity, table, and type names are inspected
- **THEN** none is a rejected domain noun, and standard columns like `updated_at` are not flagged

### Requirement: Users table anchors ownership

The schema SHALL define a `users` table shaped to Better Auth's current core columns (as documented by its Drizzle adapter) so Better Auth can adopt it at launch without a rewrite. Email MUST be unique.

#### Scenario: A user owns records via foreign keys

- **WHEN** a topic, team membership, or integration row is created
- **THEN** its owner/user reference is a foreign key to `users.id`

#### Scenario: Email is unique

- **WHEN** two user rows are inserted with the same email
- **THEN** the database rejects the second insert

### Requirement: Topic is the configuration and the authority anchor

A Topic SHALL have its name, context document, frequency, privacy level (public, invite, or private), and `owner_id` referencing `users`. Topic authority MUST be expressed through `owner_id` and, where teams hold the Topic — the owning `team_id` and the `team_topics` shares — through the member roles on `team_members` — the one table that may hold a role column standing for Topic authority, and only as the gate's input. No other table may hold a role column or role enum for it. `users.role` remains the platform admin override, which is not a Topic authority.

#### Scenario: Topic records its owner and privacy

- **WHEN** a topic row is created
- **THEN** it stores `owner_id`, a privacy value from {public, invite, private}, and a frequency value

#### Scenario: Topic authority is ownership plus membership, through the gate

- **WHEN** the schema is inspected
- **THEN** Topic authority is expressed through `owner_id` and `team_members.role`, both consumed only by the gate, with `users.role` the platform admin exception

#### Scenario: Topic authority is ownership, not a role
- **WHEN** the schema is inspected
- **THEN** Topic authority is expressed only through `owner_id`, and no table carries a role column or role enum standing for it
- **AND** the one exception is `users.role`, the platform admin override, which is not a Topic authority

### Requirement: Source is a topic input with an optional Integration
A Source SHALL belong to a Topic and declare a `kind` from {url, rss, reddit, youtube, podcast, search, composio, plugin}. Its `integration_id` MUST be nullable so credential-free sources (RSS, podcast) need no Integration, and MUST reference `integrations` when present.

#### Scenario: A keyless source has no integration
- **WHEN** an RSS source is created
- **THEN** its `integration_id` is null and the row is valid

#### Scenario: A podcast source has no integration
- **WHEN** a podcast source is created
- **THEN** its `integration_id` is null and the row is valid

#### Scenario: A credentialed source references an integration
- **WHEN** a composio source is created
- **THEN** its `integration_id` references an `integrations` row

#### Scenario: A Source carries a screening status and reason
- **WHEN** a Source is created without an explicit status
- **THEN** its `status` is `pending` and its `error` is null

#### Scenario: Existing Sources survive the migration
- **WHEN** the migration adding the status and error columns runs against a database with existing Sources
- **THEN** every existing Source row is `ready`, so no Source is hidden and no Scan loses an input

#### Scenario: An x source names a handle and holds no integration
- **WHEN** a Source of kind `x` is created with a handle in its `config`
- **THEN** the row is valid, its `config` carries that handle, and its `integration_id` is null

### Requirement: Scan is one execution of a topic's pipeline
A Scan SHALL reference its Topic and record start and finish timestamps, its cost, item counts, an `ai_summary` recap of what the scan did, a `status` from {running, succeeded, failed}, and a nullable `error`. Diff-since-last-scan MUST advance its baseline only on a succeeded scan, so a failed scan is skipped and never suppresses the next run's findings. The word "run" MUST NOT appear as a domain field; Scan is the domain term.

#### Scenario: A scan records status, cost, and summary
- **WHEN** a scan completes successfully
- **THEN** its row holds `status` = succeeded, a null `error`, a numeric cost, counts, and an `ai_summary` value

#### Scenario: A failed scan does not advance the diff baseline
- **WHEN** the most recent scan for a topic has `status` = failed
- **THEN** diff-since-last-scan uses the last succeeded scan as its baseline

### Requirement: Resource is a globally deduplicated external artifact
A Resource SHALL be canonical and global, keyed for dedupe on its canonical URL, and MUST NOT be topic-scoped. It SHALL carry a content hash and a `kind` from {read, watch, listen}. Re-ingesting the same canonical URL MUST NOT create a duplicate Resource.

#### Scenario: Canonical URL is unique
- **WHEN** two resources are upserted with the same canonical URL
- **THEN** only one `resources` row exists afterward

### Requirement: Resource carries an optional vector embedding and its model

A Resource SHALL have a nullable pgvector `embedding` column of 1024 dimensions and a nullable `embedding_model` column recording the vector space — the model and its dimension — that produced it. Both are null at ingestion and populated when the pipeline embeds the Resource. A model swap at the same dimension SHALL remain a backfill; a change to the embedding dimension SHALL be a schema migration that nulls the column before the `ALTER`, plus a re-embed backfill, since stored vectors of the old width cannot cast in place.

#### Scenario: Ingestion inserts before embedding
- **WHEN** a resource is first ingested by an ingester
- **THEN** the row is valid with `embedding` and `embedding_model` null

#### Scenario: Embedding and its provenance are stored
- **WHEN** the pipeline embeds a resource
- **THEN** the row stores a 1024-dimension vector `embedding` and the `embedding_model` string identifying the model and dimension that produced it

#### Scenario: A dimension change is a migration plus a backfill
- **WHEN** the embedding model's dimension changes
- **THEN** a schema migration nulls `embedding` and `embedding_model` and alters the column to the new dimension, and a backfill re-embeds the existing Resources

### Requirement: Feed is derived, not stored
A topic's Feed SHALL be the set of Findings scoped to that Topic, resolved by query. The schema MUST NOT define a `feeds` table.

#### Scenario: No feeds table exists
- **WHEN** the schema and migration are inspected
- **THEN** there is no `feeds` table, and a topic's feed is obtained by selecting findings where `topic_id` matches

### Requirement: Subscription joins a subscriber to a Topic

A Subscription SHALL reference a Topic and a subscribing user, and SHALL include delivery preferences. `subscriber_user_id` SHALL be NOT NULL: a user is the only kind of subscriber, and a Team reaches a Topic through its members' own Subscription rows instead of through a subscriber of its own.

#### Scenario: Every subscription names its user

- **WHEN** a subscription row is written without a subscribing user
- **THEN** the database rejects the row

#### Scenario: Team delivery is per member

- **WHEN** a Team holds a Topic
- **THEN** each member's delivery is their own Subscription row, and no row subscribes the Team itself

### Requirement: Integration is a user's reusable connected account
An Integration SHALL belong to a user and hold the connected-account grant and scopes, and MUST be referenceable by Sources (input) so a credential is connected once and reused.

#### Scenario: A source resolves credentials through an integration
- **WHEN** a source needs credentials
- **THEN** it references an `integrations` row rather than storing credentials inline

### Requirement: Initial migration provisions the schema and pgvector
The change SHALL include a generated initial migration that creates every domain table and enables the pgvector extension before any vector column is created. Applying the migration to an empty database MUST succeed.

#### Scenario: Migration enables pgvector and creates tables
- **WHEN** the initial migration is applied to an empty Postgres database
- **THEN** it runs `CREATE EXTENSION IF NOT EXISTS vector` before creating `resources`, and all domain tables exist afterward

### Requirement: Attachment is topic-scoped context material

The `attachments` table SHALL link each attachment to its Topic and cascade on deletion.
It SHALL retain the unique object key, original filename, content type, original byte size, origin URL, processing status, failure reason and counts.
The non-null `context` SHALL hold ciphertext even when the logical value defaults to empty.
Processing SHALL fill it on success. The entity name SHALL be `Attachment` in code and `attachments` in storage.

#### Scenario: Attachment references its topic and cascades

- **WHEN** an attachment row is created and its Topic is later deleted
- **THEN** the attachment references `topics.id` and is deleted with the Topic

#### Scenario: Attachment stores its object key and context

- **WHEN** an attachment is persisted after upload
- **THEN** its row holds the object-storage key, the original filename, content type, and byte size, and a non-null encrypted `context`

#### Scenario: Attachment carries a processing status

- **WHEN** an attachment is first ingested
- **THEN** its row is valid with `status` = `pending`, `error` null, and an encrypted empty string until the workflow fills `context` and sets `status` = `ready`
- **AND** `char_count` and `chunk_count` are nullable integers for extracted length and chunk count. A `failed` row can record its failure in nullable `error`

#### Scenario: Attachment records its origin URL when fetched from one

- **WHEN** an attachment is ingested from a URL rather than uploaded bytes
- **THEN** its row's nullable `sourceUrl` holds that URL, and a file-uploaded attachment's `sourceUrl` is null

### Requirement: Resource carries a native snippet and fetched content

A Resource SHALL have a nullable `snippet` column holding the ingester-native text (the description/selftext/highlights the Source's own API returns), which stays in Postgres because every list path reads it. The full page content fetched during curation SHALL live in object storage rather than in a Postgres column, referenced by a nullable `content_key` text column and sized by a nullable `content_bytes` integer. All three are pipeline-filled and MAY be null: an ingester populates `snippet` and leaves the content columns unset; curation writes the fetched markdown to object storage and sets `content_key` and `content_bytes`. None of the three is required for a Resource row to be valid. Until a follow-up migration drops it, a legacy `content` column MAY remain present but unread and unwritten.

#### Scenario: Ingestion inserts with a snippet and no content

- **WHEN** an ingester returns a Resource
- **THEN** the row is valid with `snippet` set to the ingester-native text and `content_key`/`content_bytes` null

#### Scenario: Curation stores fetched content

- **WHEN** curation fetches a survivor's page
- **THEN** the fetched markdown is written to object storage and the row stores its `content_key` and `content_bytes`, leaving `snippet` intact

### Requirement: Scan records a per-stage cost breakdown

A Scan SHALL have a `stage_costs` jsonb column recording the dollar cost of each pipeline stage (at least ingestion, embedding, fetch, cheap scoring, and premium scoring). The existing `cost` column SHALL remain the total across every stage, so `stage_costs` is a breakdown of `cost`, not a replacement, and `cost` SHALL equal the sum of the buckets — ingestion included, since ingestion charges into the same Budget. `stage_costs` SHALL default to an empty object and be non-null. Because the column is `jsonb`, adding the ingestion bucket needs no migration.

#### Scenario: A scan records per-stage costs summing to its total

- **WHEN** a scan completes curation
- **THEN** its `stage_costs` holds each stage's dollar cost including `ingestion`, and its `cost` equals the sum of those buckets

#### Scenario: An ingestion-only scan records its ingestion bucket

- **WHEN** a scan finds no Resources to curate but its Sources charged for their searches
- **THEN** `stage_costs` holds the `ingestion` bucket and `cost` equals it

### Requirement: Topic carries filter tags

The `topics` table SHALL have a `tags` `text[]` column, non-null and defaulting to the empty array, holding free-form labels used as Topic metadata for feed filtering and directory categories. A GIN index SHALL cover `topics.tags` so containment and overlap filters (`@>`, `&&`) stay index-backed. Tags SHALL be plain Topic metadata, not a domain entity: no `tags` table and no tag join table SHALL exist, and no rejected domain noun SHALL be introduced. Resources and Findings SHALL remain untagged.

#### Scenario: A new topic defaults to an empty tag set

- **WHEN** a topic row is created without specifying tags
- **THEN** its `tags` is a non-null empty array, requiring no backfill for existing rows

#### Scenario: Tag filters are index-backed

- **WHEN** the schema and migration are inspected
- **THEN** a GIN index covers `topics.tags`, so a containment or overlap filter on tags can use it

#### Scenario: Tags are metadata, not an entity

- **WHEN** the schema and migration are inspected
- **THEN** no `tags` table or tag join table exists, and neither `resources` nor `findings` has a tags column

### Requirement: Consumed state is a per-user record, not a Finding column
The schema SHALL record consumed state in a `consumptions` table rather than on `findings`, so a user's read state is private to that user. Each row SHALL reference a `users` row and a `findings` row and cascade on delete of either, and `(user_id, finding_id)` MUST be unique so a Finding is consumed at most once per user. A row's presence means the Finding is consumed for that user; unmarking SHALL delete the row. No consumed or seen column SHALL be added to `findings`.

#### Scenario: A consumption references a user and a finding uniquely
- **WHEN** a user marks a Finding consumed twice
- **THEN** exactly one `consumptions` row exists for that (user, Finding), and it is deleted if either the user or the Finding is deleted

#### Scenario: Consumed state stays off the Finding
- **WHEN** the schema is inspected
- **THEN** `findings` has no consumed or seen column, and consumed state lives only in `consumptions`

### Requirement: The change includes the consumptions migration
The change SHALL include a generated Drizzle migration that creates the `consumptions` table with its foreign keys and its `(user_id, finding_id)` unique constraint. Applying it to a database at the current schema MUST succeed without altering any other table.

#### Scenario: Migration adds only the consumptions table
- **WHEN** the generated migration is applied to a database at the current schema
- **THEN** the `consumptions` table and its `(user_id, finding_id)` unique constraint exist and no other table is modified

### Requirement: Better Auth's sign-in tables persist alongside the domain schema
The schema SHALL define `sessions`, `accounts`, and `verifications` tables shaped to Better Auth's Drizzle adapter conventions, using the same plural-table naming as the existing `users` table. These tables SHALL be treated as sign-in identity infrastructure, not content-domain entities: they are exempt from the domain noun list the same way `users` already is.

#### Scenario: Schema exposes the Better Auth tables
- **WHEN** `bunx tsc -b` runs against the repository
- **THEN** `packages/db/schema.ts` compiles and exports a Drizzle table for each of `sessions`, `accounts`, and `verifications`, named consistently with the plural `users` table

### Requirement: Better Auth's `accounts` table is distinct from Integration
`accounts` (Better Auth-managed) SHALL represent only sign-in identity: the credential or OAuth grant a user authenticates with. The existing `Integration` entity SHALL remain the sole representation of a connected external account used for sourcing or delivery (e.g. Composio-managed Gmail). Neither SHALL substitute for the other: a Source or Subscription MUST NOT resolve credentials through `accounts`, and sign-in MUST NOT be implemented through `integrations`.

#### Scenario: A source's credentials never reference accounts
- **WHEN** a Source with credentials is inspected
- **THEN** it resolves them through `integration_id`, never through the `accounts` table

#### Scenario: Sign-in never reads Integration
- **WHEN** a user authenticates via password or OAuth
- **THEN** the session is established through Better Auth's `users`/`accounts`/`sessions` tables, and no `integrations` row is read or written

### Requirement: Scans carry a manual marker
The `scans` table SHALL carry an `is_manual` boolean, not null, default false. Manually triggered Scans set it true, and scheduled and seeded Scans keep the default. The marker is bookkeeping that records which Scans an owner triggered. It is not a quota input: the per-user daily scan quota counts scheduled and manual runs alike.

#### Scenario: The marker defaults to false
- **WHEN** a Scan row is inserted without the marker
- **THEN** `is_manual` is false

### Requirement: Users carry a platform role
The `users` table SHALL carry a `role` column, not null, defaulting to `user`, with `admin` marking platform operators — the authority axis from the roles-and-plans decision. The column SHALL be plain text (not an enum) to match Better Auth's admin plugin shape. This role SHALL be the authority input to the `isAllowed` gate: an `admin` bypasses entitlement checks and may act on any Topic, while a non-admin's Topic authority stays its `owner_id`. Operator-only data, such as Scan spend and the admin console, SHALL be gated on this role through the gate.

#### Scenario: The role defaults to user
- **WHEN** a user row is inserted without a role
- **THEN** `role` is `user`

#### Scenario: The role drives the gate
- **WHEN** the `isAllowed` gate evaluates authority or an entitlement for a user
- **THEN** it reads this `role`, allowing an `admin` to bypass entitlement checks and override Topic authority

### Requirement: Users carry a billing plan

The `users` table SHALL carry a `plan` column, not null, defaulting to `free`, backed by a `plan` enum of `free`,
`plus`, `premium`, and `enterprise` — the entitlement axis from the roles-and-plans decision. The plan SHALL drive the
per-user entitlements resolved by the gate. The column SHALL be a projection of the user's active Billing
Subscription, kept in sync from Stripe webhooks: a user with no active billing subscription SHALL read `free`. The
`enterprise` value SHALL be added to the enum without rewriting an existing row, and the same enum SHALL back the plan
on `billing_subscriptions` and on an admin plan change.

#### Scenario: The plan defaults to free

- **WHEN** a user row is inserted without a plan
- **THEN** `plan` is `free`

#### Scenario: The plan projects the active billing subscription

- **WHEN** a user's active Billing Subscription changes or is cleared
- **THEN** the webhook updates `users.plan` to the derived plan, `free` when no active row remains

#### Scenario: An Enterprise subscription projects enterprise

- **WHEN** a user's active Billing Subscription is for the Enterprise plan
- **THEN** `users.plan` is `enterprise`, and the row's own plan column holds the same value

### Requirement: The change includes its migrations
The change SHALL include generated Drizzle migrations that create `topic_invites` with its composite primary key and cascade, add `is_manual` to `scans` with its default, add `role` to `users` with its default, and add the `plan` enum and `plan` column to `users` with its default. Applying them to a database at the current schema MUST succeed without altering any other table.

#### Scenario: The migrations are additive
- **WHEN** the generated migrations are applied to a database at the current schema
- **THEN** only `topic_invites`, the `scans.is_manual` column, and the `users.role` and `users.plan` columns are added

### Requirement: Resource records content freshness and revalidation validators

A Resource SHALL record when its content was last fetched in a non-null `fetched_at` timestamp (defaulting to row creation) that drives content-reuse decisions, and SHALL carry two nullable text columns, `etag` and `last_modified`, holding the origin validators captured at fetch time for conditional revalidation. Both validator columns MAY be null — at ingestion, and whenever a fetch does not expose them — and a null validator SHALL simply mean revalidation is skipped for that Resource. Neither validator column is required for a Resource row to be valid.

#### Scenario: Ingestion leaves validators null and fetched_at at creation

- **WHEN** an ingester first ingests a Resource
- **THEN** the row is valid with `etag` and `last_modified` null and `fetched_at` defaulted to the row's creation time

#### Scenario: A fetch that exposes validators stores them

- **WHEN** curation fetches a Resource and the response exposes an `etag` or `last_modified`
- **THEN** the row stores those validators and refreshes `fetched_at`

#### Scenario: Null validators are valid and skip revalidation

- **WHEN** a Resource has `content` but neither `etag` nor `last_modified`
- **THEN** the row is valid and curation performs no conditional GET for it

### Requirement: Scan records fetch-outcome counts

A Scan SHALL carry three non-null integer columns — `reused`, `revalidated`, and `fetched` — each defaulting to 0, recording how many of the Scan's Resources had their content reused within the TTL, revalidated via a `304`, or freshly fetched. Their sum SHALL equal the number of Resources the Scan sent through the paid fetch-and-scoring section. The columns are additive to the existing Scan counts and do not replace `kept_count` or `filtered_count`.

#### Scenario: An ingestion-only Scan has zero fetch-outcome counts

- **WHEN** a Scan finds no Resources to send through the paid section
- **THEN** `reused`, `revalidated`, and `fetched` are all 0

#### Scenario: The counts default to zero

- **WHEN** a Scan row is inserted without specifying the fetch-outcome counts
- **THEN** `reused`, `revalidated`, and `fetched` are each 0

### Requirement: The change includes the fetch-reuse migration

The change SHALL include a generated Drizzle migration that adds nullable `etag` and `last_modified` to `resources` and the non-null-defaulted `reused`, `revalidated`, and `fetched` integer columns to `scans`. Applying it to a database at the current schema MUST succeed without altering any other table, and MUST require no backfill — existing `resources` read as null validators and existing `scans` as zero counts.

#### Scenario: The migration is additive and backfill-free

- **WHEN** the generated migration is applied to a database at the current schema
- **THEN** only `resources.etag`, `resources.last_modified`, and the `scans.reused`/`scans.revalidated`/`scans.fetched` columns are added, no other table is altered, and no data backfill is needed

### Requirement: The change includes the content-offload migration and backfill

The change SHALL include a generated Drizzle migration that adds nullable `content_key` and `content_bytes` to `resources`, adds `status` (from {pending, ready, failed}), nullable `error`, and nullable `char_count` and `chunk_count` to `attachments`, and sets existing `attachments` rows to `ready` (they already carry a generated context). It SHALL include a backfill that, for each Resource that has `content` and no `content_key`, uploads that content to object storage and writes its `content_key` and `content_bytes`; the backfill SHALL be idempotent, skipping any Resource that already has a `content_key`, so it can be re-run. The migration SHALL NOT drop `resources.content`; a follow-up migration removes it once the backfill is verified in production.

#### Scenario: The migration is additive and marks existing attachments ready

- **WHEN** the migration is applied to a database at the current schema
- **THEN** `resources` gains `content_key` and `content_bytes`, `attachments` gains `status`/`error`/`char_count`/`chunk_count`, existing attachments are `ready`, and `resources.content` is not dropped

#### Scenario: The backfill uploads content and is idempotent

- **WHEN** the backfill runs and then is re-run
- **THEN** each Resource with `content` and no key has its content uploaded and `content_key`/`content_bytes` set on the first run, and Resources that already have a `content_key` are skipped on the re-run

### Requirement: Topic carries a constrained max-results count
The `topics` table SHALL carry a `max_results` integer, not null, defaulting to 10, constrained by a database check to one of 5, 10, 15, or 20. It is the size of the topic's auto-kept Finding set.

#### Scenario: The default is ten
- **WHEN** a topic row is inserted without a max-results value
- **THEN** `max_results` is 10

#### Scenario: An out-of-range value is rejected
- **WHEN** a write attempts a `max_results` outside 5, 10, 15, or 20
- **THEN** the database rejects it

### Requirement: Bookmarks are per-user rows mirroring consumptions
The schema SHALL define a `bookmarks` table: the user (cascade delete), the finding (cascade delete), and a created timestamp, unique per user and finding. Bookmark state SHALL never be a `findings` column.

#### Scenario: The schema exposes bookmarks
- **WHEN** `bunx tsc -b` runs against the repository
- **THEN** `packages/db/schema.ts` compiles and exports a `bookmarks` table with the user and finding references, their cascades, and the per-pair uniqueness

### Requirement: The change includes the max-results, bookmarks, and engagement migrations
The change SHALL include generated Drizzle migrations that add `topics.max_results` with its default and check, backfill existing topics to 10, create `bookmarks`, and add `resources.engagement`. Applying them to a database at the current schema MUST succeed without altering any other table.

#### Scenario: Existing topics backfill to ten
- **WHEN** the migrations run against a database with existing topics
- **THEN** every existing topic's `max_results` is 10 and no other table changes

### Requirement: Billing Subscription is a Stripe-backed row distinct from the topic Subscription
The schema SHALL define a `billing_subscriptions` table carrying the owning user (cascade on delete), the Stripe customer id, the Stripe subscription id, the plan, the subscription status, and the current period end, with timestamps. It SHALL model at most one active row per user and SHALL be distinct from the topic `subscriptions` table (subscriber ↔ Topic): the two SHALL never be conflated in schema or code.

#### Scenario: The schema exposes billing_subscriptions
- **WHEN** `bunx tsc -b` runs against the repository
- **THEN** `packages/db/schema.ts` compiles and exports a `billing_subscriptions` Drizzle table with the user, Stripe customer id, Stripe subscription id, plan, status, and current period end

#### Scenario: Billing Subscription is not the topic Subscription
- **WHEN** the two tables are inspected
- **THEN** `billing_subscriptions` carries Stripe billing state while `subscriptions` carries the topic subscriber join, and neither references the other

### Requirement: Users carry a per-user budget override
The `users` table SHALL carry a nullable `budget_override_cents` column. When null, the user's effective monthly budget SHALL be their plan's monthly backstop; when set, the override SHALL take precedence in both directions. The effective budget SHALL be what the user's LiteLLM key budget is provisioned and resized to.

#### Scenario: A null override means the plan value
- **WHEN** `budget_override_cents` is null
- **THEN** the effective budget is the plan's monthly backstop

#### Scenario: A set override takes precedence
- **WHEN** `budget_override_cents` holds a value
- **THEN** the effective budget is that value, whether above or below the plan backstop

### Requirement: The change includes the authorization and billing migrations
The change SHALL include generated Drizzle migrations that create `billing_subscriptions` with its user cascade and add `budget_override_cents` to `users`. Applying them to a database at the current schema MUST succeed without altering any other table.

#### Scenario: The migrations are additive
- **WHEN** the generated migrations are applied to a database at the current schema
- **THEN** only the `billing_subscriptions` table and the `users.budget_override_cents` column are added

### Requirement: The Resource embedding column carries an HNSW cosine index

`resources.embedding` SHALL carry an HNSW index using the `vector_cosine_ops` operator class, so the near-duplicate lookup is an index walk rather than a sequential scan plus a full sort over the globally-scoped Resource table. pgvector supports HNSW up to 2000 dimensions and the column is 1024, so the column indexes without a width change. The index SHALL be created by a migration run after the embedding backfill has populated the column, since an index over a mostly-null column measures nothing.

#### Scenario: The nearest-neighbour lookup uses the index

- **WHEN** the near-duplicate query runs against a populated Resource table
- **THEN** its plan uses the HNSW index rather than a sequential scan and sort

#### Scenario: The index is created after the backfill

- **WHEN** the change's migrations are applied
- **THEN** the index migration runs after embeddings are populated, and creating it does not require altering the column's dimension

### Requirement: Chat Turn is a Topic-scoped record of one question and its reply
A `chat_turns` table SHALL record one row per chat turn, carrying the Topic it is about, the user who sent it, the
turn's estimated cost, its creation time, and its question and answer text. The question and answer SHALL be nullable,
holding text for every signed-in sender and staying null for a turn that never completed. A row SHALL always be written,
whether or not its text is kept, because every turn spends money the monthly meter must see. The user column SHALL be
non-null: chat is signed-in only, so every chat turn has a sender.

Chat Turn SHALL NOT be named "Chat Session"; `sessions` belongs to Better Auth's sign-in plumbing and stays distinct
from domain vocabulary.

The row SHALL carry whether the question was spoken, `is_spoken`, false by default. A transcription that calls the
model and each spoken part of a reply SHALL write a row with cost and no text, so voice spend reads from the same
table. A silent recording calls no model and writes no row.

The row SHALL have its `kind`, a non-null `chat_turn_kind` enum built from `chatTurnKinds` in
`packages/contracts/enums.ts`, with no default, so every insert names it:
- `private` for a private chat turn on a Topic, a Team, or the new-topic chat
- `podcast` for a turn asked from the podcast player
- `chat_room` for Carl's chat room turn
- `transcription` and `speech` for the voice spend rows

A `podcast` row SHALL also have the Podcast Episode, `episode_id`, which references `episodes` and is deleted with it,
the chapter's position, `chapter_position`, and the answer's speaker, `podcast_answer_speaker`, an `episode_speaker`
enum built from `podcastEpisodeSpeakers`, which SHALL hold `host` or `cohost`, never a host's name. Only the stored
question's note names the host who answered. Check constraints SHALL hold each kind's shape:
- a `room_message_id` on a `chat_room` row only and always, and no text on a `chat_room` row
- the episode, the chapter position, and the speaker on a `podcast` row only and always, with a Topic and no Team
- no question, answer, or tool calls on a `transcription` or `speech` row

No user's monthly spend sum SHALL filter by kind. A read that tells rows apart SHALL read `kind`, never which columns
are null: a conversation reads its `private` and `podcast` rows, and the team spend counts a Team's own room by its
`chat_room` rows.

#### Scenario: A persisted turn stores its text
- **WHEN** a user whose plan persists conversations completes a chat turn
- **THEN** a `chat_turns` row is written carrying the question, the answer, and the turn's cost

#### Scenario: An ephemeral turn stores cost without text
- **WHEN** a user whose plan does not persist conversations completes a chat turn
- **THEN** a `chat_turns` row is written carrying the turn's cost with null question and answer

#### Scenario: A voice spend row has no text
- **WHEN** a recording is transcribed
- **THEN** a chat turn row of kind `transcription` records its cost and tokens with a null question and answer

#### Scenario: Every write names its kind
- **WHEN** a private turn, a podcast chat turn, a room turn, a transcription, and a spoken part are each recorded
- **THEN** their rows read `private`, `podcast`, `chat_room`, `transcription`, and `speech`

#### Scenario: A row that does not match its kind is rejected
- **WHEN** an insert writes a `podcast` row with no episode, a `private` row with a room message id, or a `speech` row
  with a question
- **THEN** the database rejects it with a check violation

#### Scenario: A podcast row keeps its episode and speaker
- **WHEN** Vienna answers a question asked during chapter 2
- **THEN** the row is `podcast` with the episode's id, chapter position 1, and speaker `cohost`, and its speaker column
  holds no host name

### Requirement: The embedding model name is a schema-level constant
The name stamped into `resources.embedding_model` SHALL be defined once alongside the embedding dimension in the schema module, so the column, the curation pipeline that writes it, and the chat retrieval that filters on it all read one value.

#### Scenario: One constant serves every reader
- **WHEN** the curation pipeline stamps an embedding model name and chat retrieval filters on it
- **THEN** both read the same exported constant, and no module defines its own copy

### Requirement: The change includes the chat turns migration
The change SHALL ship generated migrations creating `chat_turns` and constraining its user column to non-null. They SHALL alter no table the change did not itself create, and SHALL require no backfill.

#### Scenario: The migration leaves every prior table alone
- **WHEN** the chat turns migrations are applied
- **THEN** `chat_turns` is created and constrained, and no table predating the change is altered

### Requirement: A Scan records when its workflow was accepted

The `scans` table SHALL carry a nullable timestamp recording when the Scan's workflow was accepted. Null SHALL mean the workflow was never started, which is the state a caller leaves behind when it dies between writing the row and starting the workflow.

The column SHALL be nullable rather than defaulted, because a default would make every row look dispatched and erase the distinction the column exists to record.

#### Scenario: A Scan opened but not dispatched

- **WHEN** a Scan row is written
- **THEN** its dispatch timestamp is null until its workflow is accepted

#### Scenario: A Scan whose workflow was accepted

- **WHEN** a Scan's workflow start returns
- **THEN** its dispatch timestamp records that moment

#### Scenario: Scans that predate the column

- **GIVEN** Scans that reached a terminal status before the column existed
- **WHEN** the column is added
- **THEN** they are not left looking like Scans awaiting dispatch

### Requirement: Users carry a public username and an avatar source

The `users` table SHALL include `username` (text), `username_normalized` (text, the comparison form), `avatar_source` (enum of `generated`, `oauth`, `upload`, default `generated`), and `avatar_key` (text, nullable). Both name columns SHALL be NOT NULL, since the name is drawn inside the signup insert and no row may exist without one. Uniqueness SHALL be enforced by a unique index on `users.username_normalized`.

`avatar_key` SHALL hold the object-storage key and SHALL be null unless `avatar_source` is `upload`. The provider photo is resolved from the user's email address and stores nothing, so it needs no key.

Better Auth's existing `users.image` SHALL be left as it is. It stays a private account-surface field and SHALL NOT become the public avatar.

#### Scenario: A username is unique regardless of case

- **WHEN** two users would hold usernames differing only by case
- **THEN** the unique index on `users.username_normalized` rejects the second

#### Scenario: Only an upload has a key

- **WHEN** a user's `avatar_source` is `generated` or `oauth`
- **THEN** their `avatar_key` is null

#### Scenario: The Better Auth image column is untouched

- **WHEN** the migration runs
- **THEN** `users.image` keeps its existing shape and meaning

#### Scenario: Only an upload carries a key

- **WHEN** a user's `avatar_source` is `generated` or `oauth`
- **THEN** their `avatar_key` is null

### Requirement: The change includes the social identity migration and the count backfill

The change SHALL include the migration adding the four `users` columns and `topics.subscriber_count`.

It SHALL also backfill `subscriber_count` from the existing subscription and audience-membership rows, and assign a username to every existing user. Without the backfill every Topic that already has subscribers reads zero, and without username assignment existing accounts have no profile route.

#### Scenario: The migration is applied with the change

- **WHEN** the change is deployed
- **THEN** the migration adding the user columns and the topic count has been applied

#### Scenario: Existing Topics carry their real counts

- **WHEN** the backfill completes
- **THEN** each existing Topic's `subscriber_count` matches its effective subscribers under the owner-excluded, audience-inclusive rule

#### Scenario: Existing users get usernames

- **WHEN** the backfill completes
- **THEN** every existing user holds a username meeting the uniqueness and blocklist rules

### Requirement: Resource carries an optional transcript URL

A Resource SHALL have a nullable `transcript_url` column holding the address of a transcript its Source published for it, filled at ingestion when the Source names one and null otherwise. It SHALL be the address only: the transcript's text lives where every other Resource body lives, in object storage under `content_key`, and is written by curation's fetch stage rather than at ingestion. The column SHALL be independent of Resource kind, so any Source that can name a transcript for what it finds fills the same column.

#### Scenario: An ingested episode carries its transcript address

- **WHEN** a podcast feed entry names a transcript and its Resource is upserted
- **THEN** the `resources` row holds that address in `transcript_url` and its `content_key` is still null

#### Scenario: A Resource with no published transcript

- **WHEN** a Resource is ingested from a Source that names no transcript for it
- **THEN** its `transcript_url` is null and the row is valid

### Requirement: Schema migration for the podcast source kind and transcript URL

The change SHALL include a generated Drizzle migration that adds `podcast` to the `source_kind` enum and adds the nullable `transcript_url` column to `resources`. Applying it to a database at the current schema MUST succeed without altering any other table, and MUST leave every existing Source and Resource row valid and unchanged.

#### Scenario: The migration applies cleanly

- **WHEN** the migration runs against a database at the current schema
- **THEN** `source_kind` accepts `podcast`, `resources.transcript_url` exists and is null on every existing row, and no other table is altered

### Requirement: Invites are token rows targeting a Topic or a Team

The schema SHALL record invite access in an `invites` table: its own `id` as the primary key, a nullable `topic_id` referencing `topics` with cascade delete, a nullable `team_id` referencing `teams` with cascade delete, a unique `token`, a nullable `email`, a nullable `invited_user_id` referencing `users` with cascade delete, a nullable `invited_by_user_id` referencing `users` with set-null delete, `max_uses`, `used_count`, a nullable `expires_at`, a nullable `declined_at`, and an `invited_at` timestamp. A check SHALL require exactly one target set. The email records which identifier the sender used and the invited user its resolved recipient, so a resolved email invite holds both, each creation path sets its own column, and a link invite holds neither. `(topic_id, email)`, `(team_id, email)`, `(topic_id, invited_user_id)`, and `(team_id, invited_user_id)` SHALL each keep a unique index so re-inviting the same address or person is a no-op, across modes included, and because Postgres treats nulls as distinct, any number of link rows coexist under them.

An invite row is one grant reached three ways. An email invite SHALL have its address and a `max_uses` of one, and when that address already belongs to an account, `invited_user_id` SHALL name it too. A username invite SHALL have the invited user and a `max_uses` of one, and never an address. A link invite SHALL have neither and a limited `max_uses`, and whoever holds its token may accept it until the uses are spent or the expiry passes. `invited_by_user_id` is nullable for the rows that predate tokens, and its set-null delete means closing a sender's account leaves the invitation standing with no sender. `declined_at` records a recipient turning an invitation down, kept instead of deleted so sender reputation can be measured.

Invites reference what the sender knew: an email for someone who may hold no account, a user for someone named by username. A topic invite SHALL grant topic-page view access and stand as a pending subscription offer, with no subscription until the invite is accepted or a token for it is. A Subscription row's `created_at` SHALL be its activation time — rows are created at self-subscribe, invite acceptance, token acceptance, or team join — and the invite-topic Finding visibility gate compares Scan start times against it. A team invite SHALL grant membership when the invite is accepted or a token for it is, as the teams capability specifies.

#### Scenario: An address is unique per topic and an invite follows its topic

- **WHEN** the same email is invited to a Topic twice and the Topic is later deleted
- **THEN** exactly one invite row existed for that address and Topic, and deleting the Topic removed every invite on it

#### Scenario: Many link invites coexist on one topic

- **WHEN** several address-free invites are created for the same Topic
- **THEN** every one is stored, because the unique index on the topic and address pair treats their null addresses as distinct

#### Scenario: Pending needs no schema of its own

- **WHEN** an invited email's user has no subscription row on the Topic
- **THEN** that state is the pending invite, and accepting creates the subscription row whose `created_at` is the activation time

#### Scenario: An invite has exactly one target

- **WHEN** an invite row sets both a Topic and a Team, or neither
- **THEN** the database rejects the row

#### Scenario: Re-inviting a person is a no-op in either mode

- **WHEN** the same account is invited to one Topic twice, whether by username both times or by username after a resolved email invite
- **THEN** exactly one invite row exists for that person and Topic, enforced by the unique index on the target and invited user

#### Scenario: A accepted token is spent against its limit

- **WHEN** a token is accepted
- **THEN** its `used_count` increases, and a token whose count has reached its `max_uses` no longer accepts

#### Scenario: Visibility gains no link value

- **WHEN** the schema is inspected after link and team invites ship
- **THEN** `topics.visibility` still holds only public, invite, and private, because what a link grants is recorded on the invite row, not on the Topic

### Requirement: Topic includes a denormalised subscriber count

The `topics` table SHALL include `subscriber_count` (integer, default zero), holding the number of the Topic's subscribers — every active subscribing user, never the owner's own subscription.

It SHALL be maintained by the write paths that change it instead of recomputed on read, and it is the column the public follower count and the popular ranking both read.

#### Scenario: The column defaults to zero

- **WHEN** a Topic is created
- **THEN** its `subscriber_count` is zero

#### Scenario: The count excludes the owner

- **WHEN** a Topic's owner holds their own subscription row
- **THEN** it is not reflected in `subscriber_count`

### Requirement: Room messages are an ordered, encrypted log

Chat room messages SHALL have ordered bigint IDs, a Topic when applicable, a required holding Team, recorded author name, nullable author and reply references, encrypted chat content and creation time.
The companion table SHALL keep one encrypted running summary and its last covered message ID per chat room, keyed by Topic and Team.
Readers SHALL accept older summaries during conversion. Chat room attachments SHALL require the same Team ID.

#### Scenario: Ids order the log

- **WHEN** messages are written concurrently
- **THEN** their ids give one total order an SSE cursor can resume from

#### Scenario: Attribution survives the author

- **WHEN** an author's account closes
- **THEN** the message keeps the recorded name with the account reference cleared, and never reads as Carl's

#### Scenario: A spoken message is marked
- **WHEN** a member's spoken message posts and Carl replies
- **THEN** both rows have `is_spoken` true, and a typed message keeps the default false
- **AND** Carl’s messages record his name with no account reference

#### Scenario: A team chat room has no Topic

- **WHEN** two turns advance the summary in a team's own chat room
- **THEN** one row holds ciphertext for that Team with a null Topic and the latest covered message ID
- **AND** each of its Topic chat rooms keeps its own summary

### Requirement: Signal capture columns and tables exist and stay inert

`findings` SHALL gain nullable `rated_by_user_id`, `rated_team_id`, and `rated_role`, written when a rating is cast and cleared with it. A feedback table SHALL store verbatim text against a Finding, its Topic, and its author. A view-event table SHALL record per-user opens and dismissals. No read path in scoring, ranking, retrieval, or the feed SHALL touch any of them.

#### Scenario: The captures write and nothing reads them

- **WHEN** ratings, feedback, and view events accumulate
- **THEN** the rows exist as specified and no query outside their own writes selects them

### Requirement: The change includes the teams migrations

The change SHALL include generated migrations that, in order: add the unique index on `users.username_normalized`; create `teams` with its caseless unique name index, `team_members`, `topics.team_id` for the owning team, and the `team_topics` share join — team, topic, and created_at, a primary key on the pair, and an index on the topic; drop the audiences scaffolding and make `subscriber_user_id` NOT NULL; rename the invites table with its target columns and checks; add the signal capture columns and tables; and create the room tables with their NOT NULL `team_id` columns. Applying them to a database at the current schema MUST succeed without altering any other table.

#### Scenario: No deploy window lacks usernames

- **WHEN** the usernames migration completes
- **THEN** every existing user already holds a username row, backfilled inside the same migration

### Requirement: Users carry a invite-access setting

The `users` table SHALL have a `invite_access` column with the values anyone, connected, and nobody, not null, defaulting to anyone. It gates nothing but invite creation, and the Account page's settings read and write it.

#### Scenario: The default is open

- **WHEN** an account is created
- **THEN** its invite-access value is anyone, so invitations work without setup

### Requirement: Finding is a topic-scoped review about a Resource
A Finding SHALL reference both its Topic and its Resource and carry a signal score, a why-summary, a `source_visibility` provenance value, and an optional thumbs value. It SHALL also record what it was reviewed against: a hash of the Topic's effective context at the moment it was scored, and the content hash of the Resource as scored. Both are nullable. A null context hash SHALL read as a review made against an unknown context, which the next Scan reviews again. A null content hash SHALL match a Resource that has no content hash, so a Resource that never had one is settled rather than reviewed again by every Scan forever. `(topic_id, resource_id)` MUST be unique, so re-scoring a Resource in the same Topic updates the existing Finding instead of inserting a duplicate. One Resource MUST still be able to have many Findings across different Topics.

#### Scenario: One resource yields findings in multiple topics
- **WHEN** the same resource is reviewed relevant to two topics
- **THEN** two `findings` rows exist, each referencing the shared `resources` row and its own `topics` row

#### Scenario: Re-scoring updates in place
- **WHEN** a resource already has a finding in a topic and is scored again in that topic
- **THEN** the existing `findings` row is updated and no duplicate row is created

#### Scenario: A finding records what it was reviewed against
- **WHEN** a finding is written or re-written by curation
- **THEN** its row carries the hash of the topic context and the resource content hash it was scored against

#### Scenario: A finding written before the columns existed reads as unknown
- **WHEN** a finding row carries a null reviewed context hash
- **THEN** it is treated as reviewed against an unknown context rather than the current one, so the next scan reviews again it

#### Scenario: A resource that never had a content hash is settled
- **WHEN** a finding's reviewed content hash and its resource's content hash are both null
- **THEN** the content counts as unchanged, so an untouched topic does not review again it on every scan

### Requirement: Prompt Version is an append-only history of a Topic's prompt
The schema SHALL hold `topic_prompt_versions`: a Topic reference that cascades on delete, the prompt text, a nullable reference to the user who saved it, cleared when that account closes, an origin of `editor`, `chat`, or `mcp`, and a creation time, indexed by Topic and time. Rows SHALL never be updated. There is no version number column. The time order is the history.

#### Scenario: A deleted Topic takes its history with it
- **WHEN** a Topic is deleted
- **THEN** its Prompt Version rows are gone

#### Scenario: The Topic keeps its history when an account closes
- **WHEN** a user who saved a version closes their account
- **THEN** the version row stays with its user reference cleared

### Requirement: Better Auth's OAuth provider tables persist beside the sign-in tables
The schema SHALL hold `jwks`, `oauth_clients`, `oauth_resources`, `oauth_client_resources`, `oauth_refresh_tokens`,
`oauth_access_tokens`, `oauth_consents`, and `oauth_client_assertions`, shaped to the models of Better Auth's `mcp`,
`jwt`, and `cimd` plugins, with the same plural naming and plain timestamps without time zone as `sessions`, `accounts`,
and `verifications`, text arrays and jsonb where the models hold lists and JSON, and every row a user or a client owns
deleted with it. They are identity plumbing like those tables, and no Source or Subscription SHALL reference them.

#### Scenario: A registered client's token resolves to its user
- **WHEN** a client registers dynamically and a user consents
- **THEN** a row exists in `oauth_clients` and in `oauth_consents`, the access token is a JWT the server verifies
  against a key in `jwks`, and it resolves to the user

### Requirement: The change includes the prompt version and OAuth migration
The migrations SHALL create `topic_prompt_versions` and the OAuth provider tables, applied on deploy. The 1.6 tables
`oauth_applications`, `oauth_access_tokens`, and `oauth_consents` SHALL be dropped before the 1.7 tables are created.

#### Scenario: The migration creates the tables
- **WHEN** the migrations run against an empty schema
- **THEN** `topic_prompt_versions` and every OAuth provider table exist with their references and indexes, and
`oauth_applications` does not

### Requirement: A user's LiteLLM virtual key is stored on the user row, and null until it is created
The `users` table SHALL have a nullable column that records the user's LiteLLM virtual key, beside the time that the key was created. The column SHALL be null only while the user has no key: during signup, and after a signup whose key creation failed, until the user's first model call creates and stores one. A key stored after signup SHALL record its own creation time, so the monthly budget reset treats it as created that month.

#### Scenario: A signup that created a key stores it
- **WHEN** a user signs up and the proxy creates their key
- **THEN** their key column is non-null

#### Scenario: A key created after signup records its own time
- **WHEN** a user whose signup could not create a key makes their first model call
- **THEN** the created key is stored, and its creation time is the time it was stored

### Requirement: A Podcast Episode's chapters join it to Findings

The schema SHALL persist a Podcast Episode's chapters in `episode_chapters`: the Podcast Episode, the chapter's
position, the Finding that it narrates, that Finding's Resource, the chapter's title and source url, its start and end
times, and a user's rating of the chapter. A chapter's Finding SHALL be cleared if the Finding is deleted, and the
chapter SHALL keep its Resource, title, source url, and rating. Chapters SHALL be written only when their Podcast
Episode publishes. The Finding and the Resource are those of a chapter of a Scan's Podcast Episode. A chapter of an
inspection podcast episode SHALL name neither, as the requirement "An inspection chapter names an Inspection Finding
and no Resource" states.

#### Scenario: A filtered-out Finding leaves its chapter

- **WHEN** a Scan filters out a Finding that a published Podcast Episode narrated
- **THEN** the chapter remains with its title, its source url, and its Resource, and with no Finding

#### Scenario: A failed render has no chapters

- **WHEN** a Podcast Episode fails before publishing
- **THEN** no chapter rows exist for it

### Requirement: Listen state is a per-user record, not a Podcast Episode column

The schema SHALL persist a user's listening in `episode_listens`, one row per user and Podcast Episode: a play count,
the progress in seconds, and when the user completed the Podcast Episode. Deleting the Podcast Episode or the user SHALL
delete the row.

#### Scenario: Two listeners keep separate progress

- **WHEN** two users listen to the same Podcast Episode
- **THEN** each has their own row with their own progress

### Requirement: A feed token names one listener and one Topic

The schema SHALL persist a per-listener podcast feed token in `episode_feed_tokens`: the Topic, the user, and a unique
random token. A user SHALL have at most one token per Topic. Deleting the Topic or the user SHALL delete the row.

#### Scenario: A listener has one token per Topic

- **WHEN** a listener opens the podcast feed dialog for the same Topic twice
- **THEN** both show the same token

### Requirement: A Topic records its podcast setting

`topics` SHALL include `is_podcast_enabled`, true by default.

#### Scenario: A new Topic has its podcast on

- **WHEN** a Topic is created
- **THEN** `is_podcast_enabled` is true

### Requirement: The change includes the podcast episodes migration

The change SHALL include generated migrations that create `episodes`, `episode_chapters`, `episode_listens`, and
`episode_feed_tokens`, and add `topics.is_podcast_enabled`, `findings.is_from_custom_source`, and
`episode_chapters.rating`.

#### Scenario: The migration applies to an existing database

- **WHEN** the migration runs against a database with Topics and users
- **THEN** every existing Topic has `is_podcast_enabled` true, and no existing row is otherwise changed

### Requirement: Podcast Episode is one recorded audio episode of a Topic

The schema SHALL persist a Podcast Episode in `episodes`: the Topic that it belongs to, the user that it bills, the Scan
that started it, a status of `recording`, `published`, `failed`, or `removed`, a failure reason, a title, a description,
a season, an episode number, the audio's object key, byte size, and duration, the speech model, the cost in dollars, the
checked script, when it published, and whether it was recorded as a short Podcast Episode. A Scan SHALL have at most
one Podcast Episode. A Podcast Episode's Topic, season, and number SHALL be unique together. Deleting a Topic SHALL
clear the Topic on its Podcast Episode rows instead of deleting them, the way a deleted Topic's Scans keep their spend
history. Deleting a user SHALL delete the Podcast Episode rows that bill them. The hosts' names SHALL NOT appear in the
schema. Every Podcast Episode created before this change SHALL read as not short. An inspection podcast episode SHALL
name the Inspection that started it and no Scan, as the requirement "A Podcast Episode names its kind and its
Inspection" states.

#### Scenario: A removed Podcast Episode keeps its row

- **WHEN** a Podcast Episode is removed by its Topic's owner or an admin
- **THEN** its row stays with the status `removed`, its season, its number, and its cost, and with no audio key, no
  script, and no chapters

#### Scenario: A replaced Podcast Episode keeps its chapters

- **WHEN** a later short Podcast Episode of the same Topic replaces a short Podcast Episode
- **THEN** the replaced row stays with the status `removed`, its season, its number, its cost, and its chapters, and
  with no audio key and no script

#### Scenario: A Scan has one Podcast Episode

- **WHEN** an episode workflow is retried for a Scan that already has a Podcast Episode row
- **THEN** no second row is created

#### Scenario: A deleted Topic's Podcast Episodes keep their spend

- **WHEN** a Topic with published Podcast Episodes is deleted
- **THEN** its Podcast Episode rows remain with no Topic, and their cost still counts in the month's spend

#### Scenario: Two Podcast Episodes never share a number

- **WHEN** two Podcast Episodes of one Topic publish in the same season
- **THEN** their numbers differ

#### Scenario: An inspection podcast episode names no Scan

- **WHEN** an inspection podcast episode's row is written
- **THEN** it holds the kind `inspection` and its Inspection, and it names no Scan

### Requirement: The change includes the chat turn kinds migrations
The change SHALL include three migrations, applied in order:
1. A generated migration that creates the `chat_turn_kind` and `episode_speaker` enums and adds `kind` as non-null with
   a temporary `private` default, plus `episode_id`, `chapter_position`, and `podcast_answer_speaker`. It also adds
   `team_id` and `topic_edit` to `chat_proposals`, makes `digest` nullable, widens the unique key with `team_id`,
   and adds the proposal shape check. Every existing proposal is a private chat's.
2. A custom migration that sets `kind` to `chat_room` on every row with a `room_message_id`. Every other existing row,
   including the voice spend rows, stays `private`.
3. A generated migration that drops the default and adds the three check constraints.

Every spend total SHALL be the same before and after.

#### Scenario: Existing rows backfill by their room message
- **WHEN** the migrations run on a database with private turns, room turns, and voice spend rows
- **THEN** each chat room turn is `chat_room`, every other row is `private`, `kind` has no default, and every check
  holds

#### Scenario: Spend is unchanged
- **WHEN** the migrations run
- **THEN** every user's monthly spend and every team's chat spend reads the same as before

### Requirement: A chat proposal is a private chat's digest or a room's encrypted preview
`chat_proposals` SHALL keep one standing preview per user, Topic, and page: `team_id`, null for a private chat, names
the team whose Topic chat room showed the preview, and the unique key SHALL be the user, the Topic, and `team_id`, so a
member of two teams sharing a Topic can agree to a preview only in the room that showed it. A private chat's row SHALL
hold the keyed `digest` and no words of the preview. A chat room's row SHALL hold the preview itself in `topic_edit`,
encrypted the way stored chat text is, and no digest. A check SHALL hold that shape: a digest and no topic edit with no
team, and a Topic, a topic edit, and no digest with one. Each row SHALL reference the chat turn row of the turn that
showed the preview: a `private` row in the private chat, and a `chat_room` row in a room.

#### Scenario: One editor's two previews on one Topic
- **WHEN** an editor has a preview standing in a Topic's private chat and another in its team room
- **THEN** `chat_proposals` holds two rows for that editor and Topic, a digest with no team and an encrypted topic edit
  with the room's team

#### Scenario: A preview shown in one team's room is not answered in another's
- **WHEN** a member of two teams that share a Topic has a preview standing in the first team's room and says yes in the
  second team's room
- **THEN** the second room's turn takes no preview and saves nothing, and the first room's preview still stands

#### Scenario: A chat room proposal without its preview is rejected
- **WHEN** an insert writes a chat room row with a digest and no topic edit
- **THEN** the database rejects it with a check violation

### Requirement: Viewer and listener counts persist beside their rows
`topics.viewer_count` and `episodes.listener_count` SHALL be integers, not null, defaulting to 0, written only by the
scheduled sync and never lowered. `viewer_counters` SHALL hold one row per Topic or Podcast Episode with a saved
counter: the counter's bytes, a cascading reference to its Topic or its Podcast Episode, a check that exactly one of the
two is set (`viewer_counters_ref_shape`), and its update time. A Topic's or a Podcast Episode's deletion SHALL delete
its counter.

#### Scenario: A deleted topic takes its counter with it
- **WHEN** a Topic with a saved counter is deleted
- **THEN** its `viewer_counters` row is deleted too

### Requirement: A finding's view count counts every open

`findings.view_count` SHALL be the number of times people have opened the Finding from the app, every open counted. A
signed-in person's open SHALL also add a `finding_views` row and mark the Finding read for them. A visitor's open SHALL
count only if it comes from the app's own origin, from a browser and not a crawler or a link unfurler, within the
per-address count rate limit, on a Finding a visitor may see, and it SHALL record nothing else. The view route SHALL
return 204 to a visitor in every case, so the response never says whether the Finding exists. The migration SHALL
backfill the count from `finding_views` as the opens it holds, keeping a larger count from before `finding_views`
recorded opens. `findings.viewer_count` SHALL stay in the database, unread and unwritten, until a later release drops it
once no process that counts Finding viewers runs. `finding_views` SHALL keep its one row per signed-in open.

#### Scenario: A second open by the same person counts again

- **WHEN** a signed-in person opens a Finding twice
- **THEN** its `view_count` rises by two and `finding_views` holds two rows

#### Scenario: A visitor's open counts a view

- **WHEN** a visitor opens a Finding on a public Topic from the site
- **THEN** its `view_count` rises by one, the route returns 204, and no `finding_views` row is written

#### Scenario: Another website's open counts nothing

- **WHEN** a page on another website posts a view of the Finding
- **THEN** the route returns 204 and `view_count` is unchanged

### Requirement: Topic images and their renders are persisted

The schema SHALL hold `topic_images`, one row per Topic keyed by the Topic, with the content hash, the origin
(generated or uploaded), the scene, the model, the width and height, and the creation time, and `topic_image_renders`,
one row per model call, with the Topic, the user or null for the platform, the kind, the model, the status, the cost,
the scene, and the start and finish times.

#### Scenario: The regeneration count reads the render rows

- **WHEN** an owner has two `regenerate` rows this UTC month
- **THEN** the count the editor shows is two

#### Scenario: A render row names its kind

- **WHEN** the backfill renders a Topic
- **THEN** the render row's kind is `backfill` and its user is null

### Requirement: A Topic's image rows and objects follow the Topic

Deleting a Topic SHALL cascade to its `topic_images` and `topic_image_renders` rows and schedule its image objects for
deletion. `podcast_episodes` SHALL gain a nullable `feature_order`, released when the Podcast Episode is removed.

#### Scenario: A Topic's image rows follow the Topic

- **WHEN** a Topic with an image and three renders is deleted
- **THEN** its image row and render rows are gone and its seven objects are scheduled for deletion

### Requirement: The inspection kind is one pg enum

The schema SHALL define `inspection_kind` as a pg enum built from `inspectionKinds` in
`packages/contracts/enums.ts`, which includes `performance` and `quality`. Every column that stores an inspection kind, on `topics`,
`topic_repositories`, `inspections`, and `fix_prompt_model_recommendations`, SHALL be of that enum, and none SHALL be
free text.

#### Scenario: A value outside the enum is rejected

- **WHEN** a write sets `inspection_kind` to a value that `inspectionKinds` does not hold
- **THEN** the database rejects it

#### Scenario: Every inspection kind column is the one enum

- **WHEN** the schema's `inspection_kind` columns on `topics`, `topic_repositories`, `inspections`, and
  `fix_prompt_model_recommendations` are inspected
- **THEN** each is of the pg enum `inspection_kind`, and none is free text

### Requirement: A Topic records its inspection kind

`topics` SHALL include `inspection_kind`, a nullable column of the `inspection_kind` enum. Null SHALL mean a Topic
that Scans, and every Topic created before this change SHALL read null. A value SHALL mark an inspection Topic and
SHALL be set when the Topic is created. A read that tells an inspection Topic from a Topic that Scans SHALL read this
column and SHALL need no join.

#### Scenario: Existing Topics read null

- **WHEN** the column is added to a database with Topics
- **THEN** every existing Topic's `inspection_kind` is null, and no other column of the row changes

#### Scenario: A new inspection Topic names its kind

- **WHEN** an inspection Topic is created for a Performance inspection
- **THEN** its `inspection_kind` is `performance`

### Requirement: An Inspection Repository is the repository of one inspection Topic

The schema SHALL hold `topic_repositories`, one row for each inspection Topic and keyed by the Topic: GitHub's numeric
repository id, the repository's GitHub owner and name, its default branch, and its visibility, each as last read. The
entity SHALL be `TopicRepository` in code, with no `repo` in an identifier.

#### Scenario: An inspection Topic has one Inspection Repository

- **WHEN** an inspection Topic is created from a public GitHub repository url
- **THEN** one `topic_repositories` row exists for the Topic, holding the repository's id, GitHub owner, name, default
  branch, and visibility

#### Scenario: A rename changes the stored owner and name alone

- **WHEN** the repository is renamed or transferred on GitHub and is read again
- **THEN** the row keeps its GitHub repository id and stores the new owner and name

### Requirement: An owner has one inspection Topic for each repository and inspection kind

`topic_repositories` SHALL hold a copy of the Topic's owner and of its inspection kind beside the GitHub repository
id. A unique index on those three columns SHALL keep an owner to one inspection Topic for each repository and
inspection kind. The copy exists for that index, because the owner and the kind are columns of `topics`.

#### Scenario: An Inspection Repository copies its Topic's owner and inspection kind

- **WHEN** a Performance inspection Topic is created
- **THEN** its `topic_repositories` row holds the Topic's owner and the inspection kind `performance`

#### Scenario: A second Topic for the same repository and kind is rejected

- **WHEN** an owner who has a Performance inspection Topic for a repository inserts another for the same repository
- **THEN** the database rejects the second row with a unique violation

#### Scenario: Two owners inspect the same repository

- **WHEN** two users each create a Performance inspection Topic for the same public repository
- **THEN** both rows are stored, because the unique index includes the owner

### Requirement: An Inspection Repository stores its module paths

`topic_repositories.module_paths` SHALL be a nullable `text[]`. Null SHALL mean the whole repository, which a create
that picks no module stores. Otherwise it SHALL hold the picked repository modules as repository-relative folder
paths, sorted, with `.` for the files at the root. No settings column on `topics` SHALL hold them.

#### Scenario: A create with no pick stores null

- **WHEN** an inspection Topic is created for a repository at or under the inspection size limit with no module picked
- **THEN** `module_paths` is null, and a repository module added later is inside what the next Inspection reads

#### Scenario: Picked module paths are stored sorted

- **WHEN** an owner picks the root files and the modules `packages/core` and `apps/api`
- **THEN** `module_paths` is `.`, `apps/api`, and `packages/core`, in that order

### Requirement: An Inspection Repository and an Inspection store the measured size

At creation and pin the Inspection Repository SHALL hold the selected whole-file byte sum in inspectable_bytes. Preserve the requested scope separately. The Inspection’s measured size stays null until pin, then holds that same selected size.

#### Scenario: A pin writes both

- **WHEN** an Inspection's pin measures 15,100,000 bytes
- **THEN** the Inspection's `inspectable_bytes` and its Inspection Repository's `inspectable_bytes` are both 15,100,000

#### Scenario: An oversized request

- **WHEN** 60 MB are eligible and 49,980,000 bytes fit
- **THEN** store 49,980,000 as the measured size and record the omitted scope separately

### Requirement: An Inspection Repository records its last inspected commit and its last check

The repository SHALL keep the commit of the last finished read in inspected_commit_sha, initially null, and the
nullable last skipped check time in commit_checked_at. It SHALL also keep next_inspection_check_at, the nullable time
the sweep next checks it. A failed Inspection or an unfinished read SHALL NOT advance the commit or evidence. A finished
read SHALL advance both even if its report is partial, as `inspection-read-planning` rules.

#### Scenario: A succeeded Inspection stores its commit SHA

- **WHEN** an Inspection of the Topic succeeds with complete coverage
- **THEN** the Inspection Repository's `inspected_commit_sha` is that Inspection's `commit_sha`

#### Scenario: A failed Inspection leaves the commit SHA

- **WHEN** an Inspection of the Topic fails
- **THEN** the Inspection Repository keeps the `inspected_commit_sha` of the last complete Inspection

#### Scenario: An unchanged commit writes the check time alone

- **GIVEN** a scheduled inspection Topic whose last Inspection has a complete report and whose module paths have not
  changed since then
- **WHEN** the sweep reads the default branch and the commit equals `inspected_commit_sha`
- **THEN** `commit_checked_at` is written and no `inspections` row is

#### Scenario: A partial success

- **WHEN** an Inspection whose read did not finish succeeds at a new commit
- **THEN** preserve the last complete commit and evidence

#### Scenario: A finished read misses a follow-up check

- **WHEN** an Inspection read every area to its end and one second check has no answer
- **THEN** the Inspection Repository's `inspected_commit_sha` is that Inspection's `commit_sha`

### Requirement: An Inspection Repository records its skipped-for-budget notice

`topic_repositories` SHALL include `budget_notice_sent_at`, a nullable timestamp of when the owner was last sent the
notice that a scheduled Inspection was skipped for budget, null until the first one is sent. The sender SHALL read it
to send that notice once a UTC month for a Topic, as `email-delivery` states, because a skipped Inspection writes no
`inspections` row to record it.

#### Scenario: A first skip writes the notice time

- **GIVEN** a scheduled inspection Topic whose `budget_notice_sent_at` is null
- **WHEN** the sweep's budget gate refuses its scheduled Inspection and the notice is sent
- **THEN** `budget_notice_sent_at` holds that time, and no `inspections` row is written

#### Scenario: A second skip in the same UTC month writes nothing

- **GIVEN** an Inspection Repository whose `budget_notice_sent_at` is in the current UTC month
- **WHEN** the sweep's budget gate refuses the Topic's scheduled Inspection again a day later
- **THEN** `budget_notice_sent_at` is unchanged

#### Scenario: An unchanged commit leaves the notice time alone

- **WHEN** the sweep reads a scheduled inspection Topic's commit and it equals `inspected_commit_sha`
- **THEN** the budget gate is not asked, and `budget_notice_sent_at` is not written

### Requirement: An Inspection Repository records its pause

`topic_repositories` SHALL include `paused_at`, a nullable timestamp, and `pause_reason`, nullable, one of `archived`,
`unavailable`, or `oversized`. Both SHALL be null for an Inspection Repository that is not paused, and both SHALL be set for
one that is. `unavailable` SHALL be the one reason for a private repository and a deleted one, which the repository
reader reads as the same not found. No column on `topics` SHALL record the pause.

#### Scenario: An archived repository pauses its Inspection Repository

- **WHEN** a pin finds that the repository is archived
- **THEN** the row's `paused_at` is set and its `pause_reason` is `archived`

#### Scenario: The sweep's commit read pauses and writes no Inspection

- **WHEN** the sweep's once-a-day commit read gets not found for a repository that was made private
- **THEN** the row's `paused_at` is set, its `pause_reason` is `unavailable`, and no `inspections` row is written

#### Scenario: A deleted repository stores the same reason as a private one

- **WHEN** a pin gets not found for a repository that was deleted
- **THEN** the row's `pause_reason` is `unavailable`, and no row stores `private` or `deleted` as a reason

#### Scenario: A cleared pause clears both columns

- **WHEN** an editor's check finds that the pause reason no longer holds
- **THEN** `paused_at` and `pause_reason` are both null

### Requirement: An Inspection is one execution at one commit SHA

The schema SHALL hold `inspections`, one row for each Inspection: its Topic, its inspection kind, a trigger of
`creation`, `scheduled`, or `manual`, a status of `running`, `succeeded`, or `failed` with a failure reason, its
stage, its `commit_sha`, null until the pin stores it, when it started, its cost in dollars, whether its finding
pass stopped at its Budget, and `finding_usage`, a nullable `jsonb` of the pass's turns, compactions, and input, cache
read, cache write, and output tokens.

#### Scenario: A Topic's first Inspection

- **WHEN** an inspection Topic is created
- **THEN** an `inspections` row exists for it with the trigger `creation` and the status `running`

#### Scenario: A failed Inspection keeps its reason and its cost

- **WHEN** an Inspection spends nothing and cannot recover any usable read or verified issue at the stage `finding`
- **THEN** its row reads `failed` with the failure reason, and its recorded spend is zero

#### Scenario: A pin that pauses the Inspection Repository ends the row failed

- **WHEN** the pin of an Inspection, its workflow's first activity, finds that the repository is archived
- **THEN** the row reads `failed` with a failure reason that names the pause, and its cost is 0

### Requirement: An Inspection's stage is apart from its status

The stage SHALL remain separate from status. Keep pinning, snapshotting, reading, finding, comparing, recording, rendering and done. Failed Inspections retain the reached stage. A report SHALL be succeeded at publication even during recording, rendering or a media pause.

#### Scenario: An Inspection that waited out the recording pause keeps its reason

- **WHEN** a historical failed Inspection with a recording pause reason is read
- **THEN** leave the historical reason intact without assigning it to a new Inspection

#### Scenario: A day-long pause ends only media work

- **WHEN** a recording remains paused for a day after publication
- **THEN** the report remains succeeded without a failure reason and the stage reaches done

#### Scenario: A succeeded Inspection may still be rendering

- **WHEN** an Inspection's podcast episode publishes while its topic video is still rendering
- **THEN** its row reads `succeeded` with the stage `rendering`, and the stage reads `done` once the topic video is
  ready or has failed

### Requirement: A Topic has at most one Inspection under way

`inspections` SHALL have a partial unique index on the Topic where the status is `running`, so a Topic never has two
Inspections under way. An insert that conflicts with it SHALL write no row, and the start SHALL return the Inspection
under way, as `repository-inspections` states. A `succeeded` or `failed` row SHALL be outside the index, so a Topic
keeps every earlier Inspection.

#### Scenario: A second start writes no second row

- **GIVEN** an inspection Topic whose Inspection is `running`
- **WHEN** a second start inserts an `inspections` row for that Topic as `running`
- **THEN** the insert conflicts with the partial unique index, and the Topic still has one `running` row

#### Scenario: Two starts a moment apart write one row

- **WHEN** the sweep and a member each start an Inspection of one Topic at the same moment
- **THEN** one insert is written and the other conflicts, so one workflow starts

#### Scenario: A finished Inspection leaves room for the next

- **GIVEN** an inspection Topic whose latest Inspection is `succeeded` or `failed`
- **WHEN** another Inspection of the Topic starts
- **THEN** its `running` row is written, and every earlier row stays

### Requirement: An Inspection writes no Scan

An Inspection SHALL write no `scans` row and SHALL reference none, so nothing that relays or reaps a Scan reads an
Inspection.

#### Scenario: An Inspection writes no Scan

- **WHEN** an Inspection starts, succeeds, or fails
- **THEN** no `scans` row is written for it, so nothing that relays or reaps a Scan reads it

### Requirement: An Inspection copies what it read and who started it

Until its Topic is deleted, each `inspections` row SHALL hold a copy of the module paths that it read, the repository's
visibility and GitHub owner as read at that time, the billed user, and `started_by_user_id`, which SHALL be null for an
Inspection that the sweep started. A later change to the Inspection Repository SHALL NOT change a stored Inspection.
Closing the account of a starter who doesn't own the Topic SHALL clear `started_by_user_id` and keep the row. If that
person paid for it, the Topic's owner SHALL become the billed user and the platform the payer. Closing the owner's
account SHALL remove the row.

#### Scenario: A later pick leaves earlier Inspections alone

- **GIVEN** an Inspection that read the module paths `apps/api` and `packages/core`
- **WHEN** the owner picks other module paths for the Inspection Repository
- **THEN** the stored Inspection still holds `apps/api` and `packages/core`

#### Scenario: A member's manual Inspection names both users

- **WHEN** a member of the owning Team starts a manual Inspection
- **THEN** the row's `started_by_user_id` is the member, and so is its billed user on the platform's models
- **AND** on the owner's own key its billed user is the Topic's owner

#### Scenario: A scheduled Inspection names no starter

- **WHEN** the sweep starts a scheduled Inspection
- **THEN** the row's `started_by_user_id` is null

#### Scenario: The member who started it closes their account

- **GIVEN** the member who started the Inspection is different from the billed owner
- **WHEN** that member closes their account
- **THEN** the row stays with `started_by_user_id` cleared

### Requirement: An Inspection marks when its Inspection Findings were written

`inspections.findings_written_at` SHALL be a nullable timestamp, null until the comparison writes. It SHALL be set in
the transaction that writes the comparison's Inspection Findings and Inspection Finding Events, so a retry of the
comparison writes nothing twice.

#### Scenario: The comparison sets the mark with its rows

- **WHEN** the comparison of an Inspection commits
- **THEN** `findings_written_at` is set, and the findings and events it wrote exist

#### Scenario: A retry after the commit writes nothing

- **WHEN** the comparison is retried for an Inspection whose `findings_written_at` is set
- **THEN** no Inspection Finding and no Inspection Finding Event is written or changed

### Requirement: An Inspection records its restart

The nullable restarted_at SHALL record the first reaper restart. Recover available work before deciding whether a restart is needed. A second loss SHALL publish remaining work or fail only if nothing usable exists and spend is zero.

#### Scenario: A new row has no restart

- **WHEN** an `inspections` row is written
- **THEN** its `restarted_at` is null

#### Scenario: A restart by the reaper is recorded on the row

- **WHEN** the reaper restarts an Inspection
- **THEN** that row's `restarted_at` holds the time, and no other row changes

### Requirement: An Inspection Finding is one row for each Topic and fingerprint

The schema SHALL hold `inspection_findings`: the Topic, the fingerprint, and what the finding names, which is the file
path, the symbol name as written, the finding type from its inspection kind's closed list, the start and end lines at
the commit, a one-sentence mechanism, the fix, and an impact of `high`, `medium`, or `low`. The Topic and the
fingerprint SHALL be unique together. The fingerprint SHALL hold the full symbol name as reported and no line number,
as `inspection-findings` states.

#### Scenario: A finding reported by two Inspections is one row

- **WHEN** two Inspections of a Topic report a finding with the same file path, symbol name, and finding type
- **THEN** `inspection_findings` holds one row for that Topic and fingerprint

#### Scenario: A symbol written with and without its class is one row

- **WHEN** one Inspection reports `OrderService.listOrders` and the next reports `listOrders` in the same file with
  the same finding type
- **THEN** the second report is treated as the stored row, as `inspection-findings` states, so the Topic holds one row
  with the fingerprint it was stored under

#### Scenario: A finding that moved ten lines keeps its row

- **WHEN** a later Inspection reports the same finding ten lines lower in its file
- **THEN** the row keeps its fingerprint and stores the new start and end lines

#### Scenario: A duplicate fingerprint is rejected

- **WHEN** an insert writes a second row with a Topic and fingerprint that a row already holds
- **THEN** the database rejects it with a unique violation

#### Scenario: A moved file is a second row

- **WHEN** a later Inspection reports the same symbol and finding type in a file that was moved to another path
- **THEN** a new row is written with its own fingerprint, and the stored row keeps its file path and its fingerprint

#### Scenario: Top-level code is named by the module symbol

- **WHEN** an Inspection reports a finding in top-level code that no function or method encloses
- **THEN** the row's symbol name is `<module>`

#### Scenario: A file holds one module row for a finding type

- **WHEN** top-level code of one file is reported twice with the same finding type
- **THEN** both reports have one fingerprint, so `inspection_findings` holds one `<module>` row for that file and
  finding type

#### Scenario: The entity is never a bare Finding

- **WHEN** the schema's entity, table, and type names are inspected
- **THEN** the entity is `InspectionFinding` and its table `inspection_findings`, and `findings` still holds a Scan's
  Findings alone

### Requirement: An Inspection Finding stores its focus line and an optional fix sketch

`inspection_findings` SHALL include `focus_line`, the line inside the start and end lines where the mechanism is, and
`fix_sketch`, nullable, at most 15 lines of replacement code that the model wrote. Both SHALL be written with the
finding's lines each time an Inspection reports it.

#### Scenario: A finding stores its focus line

- **WHEN** an Inspection reports a finding at lines 40 to 62 whose mechanism is at line 51
- **THEN** the row's `focus_line` is 51

#### Scenario: A finding with no sketch stores null

- **WHEN** an Inspection reports a finding with no `fixSketch`
- **THEN** the row's `fix_sketch` is null

#### Scenario: A later report replaces both

- **WHEN** a later Inspection reports the same fingerprint with another focus line and a `fixSketch`
- **THEN** the row holds the later focus line and sketch

### Requirement: An Inspection Finding stores the fix effort its report judged

`inspection_findings` SHALL include `fix_effort`, nullable, from the `inspection_fix_effort` enum of `small`, `medium`,
and `large`: how much work the finding's fix takes, as its report judged it. Each report of the finding SHALL rewrite it
with the fix. A row that no report judged SHALL hold null, which a Fix Prompt reads as `large`, as `fix-prompts`
states.

#### Scenario: A finding stores its fix effort

- **WHEN** an Inspection reports a finding whose fix effort is `medium`
- **THEN** the row's `fix_effort` is `medium`

#### Scenario: A later report rewrites the fix effort with the fix

- **WHEN** a later Inspection reports the same fingerprint with another fix and the fix effort `small`
- **THEN** the row holds the later fix and `small`

### Requirement: An Inspection Finding stores whether the latest Inspection inspected its file

Each `inspection_findings` row SHALL hold a not inspected mark. The comparison SHALL set it on a stored finding whose
file is in the commit's tree and not in the snapshot, and SHALL clear it once an Inspection's snapshot holds the file
again, as `inspection-findings` states.

#### Scenario: A module dropped from the module paths sets the mark

- **WHEN** an Inspection compares a stored `open` finding whose file is in the commit's tree and not in its snapshot
- **THEN** the row keeps the status `open` and holds the not inspected mark

#### Scenario: The mark is cleared

- **WHEN** a later Inspection's snapshot holds that file again
- **THEN** the row no longer holds the mark

### Requirement: An Inspection Finding stores its status and what last saw it

Each `inspection_findings` row SHALL hold a status of `open`, `fixedUnverified`, `fixed`, `dismissed`, or `reopened`,
which is `open` when the row is first written, and a dismissal reason of `wontFix` or `falsePositive`, set on a
dismissed finding. It SHALL also hold the Inspection that first reported it, the Inspection and commit SHA that last
saw it, a hash of the symbol's lines as last seen, and the note that a reopening wrote. No status of new SHALL be
stored.

#### Scenario: A first report is open

- **WHEN** an Inspection reports a finding that the Topic has no row for
- **THEN** the row is written with the status `open` and that Inspection as the one that first reported it

#### Scenario: A dismissal stores its reason

- **WHEN** a member dismisses an Inspection Finding as a false positive
- **THEN** the row's status is `dismissed` and its dismissal reason is `falsePositive`

#### Scenario: A reopening stores its note

- **WHEN** an Inspection at commit `abc1234` reports a finding that a member marked fixed on 2026-12-03
- **THEN** the row's status is `reopened` and its note reads "marked fixed on 2026-12-03, still present at abc1234"

#### Scenario: New is derived from the first Inspection

- **WHEN** a read asks which findings are new to an Inspection
- **THEN** it returns the rows that this Inspection first reported and reads no stored status of new

### Requirement: Inspection Finding Events record every status change

The schema SHALL hold `inspection_finding_events`, one row for each change to an Inspection Finding: the finding, a
kind of `reported`, `markedFixed`, `confirmedFixed`, `reopened`, `dismissed`, or `restored`, the user or the
Inspection that caused it, the commit SHA, the reason, and when it happened. A user's event SHALL hold the commit SHA
of the Topic's latest succeeded Inspection. Rows SHALL never be updated. A user reference SHALL be cleared if that
account closes, and the event SHALL stay.

#### Scenario: A member's mark is an event with its user

- **WHEN** a member marks an Inspection Finding fixed
- **THEN** an event of kind `markedFixed` is written with that user, no Inspection, and the commit SHA of the Topic's
  latest succeeded Inspection

#### Scenario: An Inspection's confirmation is an event with its Inspection

- **WHEN** an Inspection sets a finding to `fixed`
- **THEN** an event of kind `confirmedFixed` is written with that Inspection and its commit SHA, and no user

#### Scenario: A dismissal's event holds the reason

- **WHEN** a member dismisses an Inspection Finding as a false positive
- **THEN** the `dismissed` event's reason is `falsePositive`

#### Scenario: The event outlives the member's account

- **WHEN** a member who dismissed an Inspection Finding closes their account
- **THEN** the event stays with its user reference cleared, and the week's counts still include it

### Requirement: Fix Prompt Model Recommendations are one ordered list for each kind, case, and fix effort

The schema SHALL hold `fix_prompt_model_recommendations`: `inspection_kind`, `case_name`, `fix_effort`, `position`,
`coding_agent`, `model_name`, `effort_name`, an optional `note`, `updated_at`, and `updated_by_user_id`. The rows of
one inspection kind, case, and fix effort SHALL be one list in order of position, as the admin console shows it, and
those four columns SHALL be unique together. `fix_effort` SHALL default to `large`. A Fix Prompt sorts the lines, as
`fix-prompts` states.

#### Scenario: A list reads in position order

- **WHEN** the rows of the `performance` kind, the `default` case, and the `large` fix effort are read
- **THEN** they return in position order, the position 0 row first

#### Scenario: Two rows never share a position

- **WHEN** an insert writes a second row with an inspection kind, case, fix effort, and position that a row already
  holds
- **THEN** the database rejects it with a unique violation

#### Scenario: Each fix effort is its own list

- **WHEN** the `performance` and `default` rows hold Claude Code at position 0 for `large` and at position 0 for
  `small`
- **THEN** both rows are stored, because the fix effort is part of the unique index

#### Scenario: One coding agent holds two positions of a list

- **WHEN** the `performance`, `default`, and `large` list holds Claude Code at position 0 and Claude Code again at
  position 2
- **THEN** both rows are stored, because the coding agent is no part of the unique index

### Requirement: A recommendation's labels are stored as written

`coding_agent`, `model_name`, and `effort_name` SHALL be labels stored as written, with no enum behind them and no
list of them in TypeScript. `updated_by_user_id` SHALL name the admin who last saved the row and SHALL be cleared if
that account closes, and the row SHALL stay.

#### Scenario: A new coding agent is one row

- **WHEN** an admin adds a row with a `coding_agent` label that no other row holds
- **THEN** the row is stored at the next position of its list, with no migration and no code change

#### Scenario: The row outlives the admin who saved it

- **WHEN** the admin who last saved a row closes their account
- **THEN** the row stays with `updated_by_user_id` cleared

### Requirement: A recommendation's case name comes from its inspection kind

`fix_prompt_model_recommendations.case_name` SHALL be a name from the list of cases that its inspection kind defines
in code. The `performance` kind SHALL define `default` alone. A later inspection kind SHALL add its own case names
with no change to the table.

#### Scenario: Performance has the default case alone

- **WHEN** the cases of the `performance` inspection kind are read
- **THEN** the list is `default`

#### Scenario: A case name outside the kind's list is refused

- **WHEN** a save writes a `performance` row whose `case_name` is not `default`
- **THEN** the save is refused and no row is written

### Requirement: The migration seeds three Fix Prompt Model Recommendations for large fixes

The complete migration sequence for `fix_prompt_model_recommendations` SHALL leave these three rows once, each of the
inspection kind `performance`, the case `default`, and the fix effort `large`, in this order. A later deploy SHALL never
overwrite an admin's edit. Only a migration for a newer version of the same model SHALL change the name in every row
that still names the older one, and nothing else in those rows.

| Position | Coding agent | Model name | Effort name | Note |
|---|---|---|---|---|
| 0 | Claude Code | Fable 5.2 | high | null |
| 1 | Codex | GPT-6.3 Astra | high | null |
| 2 | Claude Code | Opus 5.5 | high | without Fable access |

#### Scenario: The table holds the large rows after the migration

- **WHEN** the migration runs against a database without the table
- **THEN** the table's `large` rows are exactly those three, with Claude Code and Fable 5.2 at position 0

#### Scenario: A later deploy keeps an admin's edit

- **GIVEN** an admin who changed the Codex row's `model_name` to a model that no migration replaces
- **WHEN** the next release deploys
- **THEN** the row still holds the admin's value

#### Scenario: An installation already has recommendations

- **WHEN** a stored Codex recommendation of any inspection kind still names GPT-6.2 Astra or GPT-6 Astra
- **THEN** the migration names GPT-6.3 Astra in it, also if an admin saved the row
- **AND** preserve ordering, notes, efforts, other names, Security restrictions and every other admin edit

#### Scenario: An admin has customized a recommendation

- **WHEN** the editor, note or model identifies a custom choice
- **THEN** preserve that row, its effort and its order
- **AND** change only a GPT-6.2 Astra or GPT-6 Astra that it still names

### Requirement: Small and medium fixes have two recommendations each

The Performance defaults SHALL use low reasoning effort for small fixes, medium for medium fixes and high for
large fixes. An upgrade SHALL preserve administrator edits, including changes to the effort or note.

#### Scenario: The medium rows after the migration

- **WHEN** the migrations finish on a new database
- **THEN** positions 0 and 1 hold Claude Code with Sonnet 5.5 and Codex with GPT-6.2 Sol, both at medium

#### Scenario: The small rows after the migration

- **WHEN** the migrations finish on a new database
- **THEN** positions 0 and 1 hold Claude Code with Haiku 5.5 and Codex with GPT-6 Luna, both at low

### Requirement: A Podcast Episode names its kind and its Inspection

`episodes` SHALL include `kind`, `scan` or `inspection`, not null and defaulting to `scan`, and a nullable
`inspection_id` under a unique index, so an Inspection has at most one Podcast Episode. A read that tells the kinds
apart SHALL read `kind`, never which columns are null. Deleting an Inspection SHALL clear it on its Podcast Episode
row, which stays.

#### Scenario: Existing Podcast Episodes read scan

- **WHEN** the column is added to a database with Podcast Episodes
- **THEN** every existing row's `kind` is `scan` and its `inspection_id` is null

#### Scenario: An Inspection has one Podcast Episode

- **WHEN** the recording of an Inspection's Podcast Episode is retried for an Inspection that already has a row
- **THEN** no second row is created

### Requirement: An inspection podcast episode stores its visuals apart from its script

`episodes` SHALL include `inspection_visuals`, a nullable jsonb column, null for a `scan` row and written when an
inspection podcast episode publishes. It SHALL hold the diagram stills' D2 text, each chapter's highlights, the code
stills' lines, and each `fixSketch`, as `inspection-topic-videos` states. It SHALL be a column apart from the script,
so a read of the script holds none of it, and no route SHALL return it.

#### Scenario: Existing Podcast Episodes read null

- **WHEN** the column is added to a database with Podcast Episodes
- **THEN** every existing row's `inspection_visuals` is null

#### Scenario: An inspection podcast episode stores its visuals at publish

- **WHEN** an inspection podcast episode publishes
- **THEN** its `inspection_visuals` holds the D2 text of each diagram still, each chapter's highlights, the lines of
  each code still, and each `fixSketch`

#### Scenario: The script holds no visual

- **WHEN** the stored script of an inspection podcast episode is read
- **THEN** it holds no D2 text, no code line, and no `fixSketch`

### Requirement: A Podcast Episode's kind limits which reference it names

A check on `episodes` SHALL hold that a `scan` row names no Inspection and an `inspection` row names no Scan. Either
reference MAY be null after a delete, so the check SHALL require neither.

#### Scenario: A row that names the other kind's reference is rejected

- **WHEN** an insert writes an `inspection` row with a Scan, or a `scan` row with an Inspection
- **THEN** the database rejects it with a check violation

#### Scenario: A row whose reference was deleted passes the check

- **WHEN** the Inspection of an `inspection` row is deleted
- **THEN** the row stays with the kind `inspection`, no Inspection, and no Scan, and the check holds

### Requirement: An inspection chapter names an Inspection Finding and no Resource

`episode_chapters.resource_id` SHALL be nullable, and the table SHALL include a nullable `inspection_finding_id`,
cleared if the Inspection Finding is deleted. A chapter of a `scan` Podcast Episode SHALL still name its Resource. A
chapter of an `inspection` Podcast Episode SHALL name no Resource and no Finding, and its finding chapters SHALL each
name their Inspection Finding. `source_url` SHALL stay not null.

#### Scenario: A finding chapter names its Inspection Finding

- **WHEN** an inspection podcast episode publishes with a chapter that narrates an Inspection Finding
- **THEN** the chapter row holds that `inspection_finding_id`, no Resource, no Finding, and as its source url the
  GitHub permalink of the code still's shown lines at the pinned commit

#### Scenario: An architecture chapter names no finding

- **GIVEN** an Inspection with no Inspection Finding to narrate
- **WHEN** its podcast episode publishes its one architecture chapter
- **THEN** the row holds no Inspection Finding and no Resource, and its source url is empty

#### Scenario: A Scan's chapter is unchanged

- **WHEN** a Podcast Episode of a Scan publishes
- **THEN** each chapter row names its Resource and holds no `inspection_finding_id`

### Requirement: A deleted Topic keeps its Inspections with the Topic cleared

Deleting a Topic SHALL clear its Inspections' Topic reference and content in one transaction.
It SHALL retain IDs, inspection kind, operational status and enums, times, counts, usage, cost and report card scores for accounting.
It SHALL delete the Inspection Repository, Inspection Findings and Inspection Finding Events.
The same content limits SHALL apply to previously orphaned rows and later writes.

#### Scenario: A deleted inspection Topic keeps its cost rows

- **WHEN** an inspection Topic with two Inspections and five Inspection Findings is deleted
- **THEN** the two `inspections` rows remain with no Topic, each with its cost, its inspection kind, and its billed
  user
- **AND** both keep their status, times, counts, usage and scores without repository content

#### Scenario: Everything else of the Topic is deleted

- **WHEN** that inspection Topic is deleted
- **THEN** its Inspection Repository, its Inspection Findings, and their Inspection Finding Events are gone

#### Scenario: Its checkpoint objects are deleted

- **WHEN** that inspection Topic is deleted
- **THEN** the finding pass's checkpoint objects of the Topic are deleted, as `inspection-findings` states

#### Scenario: The kept rows still count in spend

- **WHEN** the owner's monthly spend and the admin console's week are read after the Topic is deleted
- **THEN** both still include the cost of the Topic's Inspections

#### Scenario: Its Podcast Episodes keep their rows

- **WHEN** an inspection Topic with a published Podcast Episode is deleted
- **THEN** the Podcast Episode row remains with no Topic and still names its Inspection, its chapters remain with
  their titles and source urls and no Inspection Finding, and its cost still counts in the month's spend

#### Scenario: A retained row contains no repository details

- **WHEN** a Topic with public or non-public repository history is deleted
- **THEN** its Inspections lose `read_evidence`, `upgrade_rows` including fix guidance, `commit_subject`, `module_paths` and `private_module_paths`
- **AND** no GitHub owner name, model selection, free text or nested evidence remains in the retained rows
- **AND** another Topic's Inspections remain unchanged

### Requirement: Inspection rows that bill a user go with the account

Deleting a user SHALL delete the `inspections` rows that bill them, as it deletes the Podcast Episode rows that bill
them. An Inspection of another owner's Topic that the user started or paid for SHALL stay, with `started_by_user_id`
cleared and that owner as its billed user.

#### Scenario: Closing the owner's account deletes the rows that bill them

- **WHEN** the owner of an inspection Topic closes their account
- **THEN** the Topic is deleted through the Topic delete, and the `inspections` rows that bill the owner are deleted
  with the `users` row

#### Scenario: A member's Inspection on another owner's Topic stays

- **WHEN** a member who started an Inspection on another owner's Topic closes their account
- **THEN** the row stays with the Topic's owner as its billed user and with `started_by_user_id` cleared
- **AND** no sum of that owner changes

### Requirement: Deleting a Topic or an account deletes no snapshot

Deleting a Topic and closing an account SHALL delete no snapshot and SHALL schedule none for deletion. A snapshot is
stored once for a repository, a commit SHA, and module paths, and Topics that inspect one repository share it. No
table and no column SHALL track a snapshot or a read of one, because the sweep's 90 day rule reads the object's own
last modified time. That rule and an `unavailable` pause, both of which `repository-inspections` states, SHALL be the
only things that delete a snapshot.

#### Scenario: A deleted inspection Topic leaves its snapshots

- **WHEN** an inspection Topic whose two Inspections each stored a snapshot is deleted
- **THEN** both snapshots stay in object storage, and no pending deletion names them

#### Scenario: Another Topic still reads a shared snapshot

- **GIVEN** two inspection Topics for one repository whose Inspections read the same snapshot of commit `abc1234`
- **WHEN** one of the two Topics is deleted
- **THEN** the other Topic's Inspection at `abc1234` still reads the snapshot

#### Scenario: No table tracks a snapshot

- **WHEN** the schema's tables and columns are inspected
- **THEN** none holds a snapshot's key, the time it was written, or a time it was read

#### Scenario: A closed account leaves its snapshots

- **WHEN** the owner of an inspection Topic closes their account
- **THEN** no snapshot is deleted with the account

### Requirement: The change includes the inspection migrations

The change SHALL include generated migrations that add `enterprise` to the `plan` enum, create the `inspection_kind` and
`inspection_fix_effort` enums, add `topics.inspection_kind`, `episodes.kind`, `episodes.inspection_id` with its check,
`episodes.inspection_visuals`, and `episode_chapters.inspection_finding_id`, make `episode_chapters.resource_id`
nullable, create each table that this delta adds, and seed the model recommendations. They SHALL rewrite no existing
row and need no backfill.

#### Scenario: The migrations create every inspection table

- **WHEN** the migrations run against a database at the current schema
- **THEN** `topic_repositories`, `inspections`, `inspection_findings`, `inspection_finding_events`, and
  `fix_prompt_model_recommendations` exist with their references and unique indexes

#### Scenario: The migrations apply to an existing database

- **WHEN** the migrations run against a database with users, Topics, Podcast Episodes, and chapters
- **THEN** no user's plan changes, every Topic's `inspection_kind` is null, every Podcast Episode's `kind` is `scan`
  and its `inspection_visuals` is null, and every chapter keeps its Resource

### Requirement: Free public ownership is explicit

The system SHALL record whether an Inspection Repository uses the free public repository allowance (`usesFreePublicInspectionAllowance` in code and `uses_free_public_inspection_allowance` in storage) and preserve funding attribution on historical work. Allow at most one such Topic per owner and kind, in addition to the existing owner, repository and kind uniqueness. Deleting the Topic SHALL release its slot without erasing recorded spend.

#### Scenario: Concurrent requests

- **WHEN** two confirmations for different public repositories compete for one owner’s free Quality slot
- **THEN** exactly one succeeds and only that Topic starts work

#### Scenario: Paid records

- **WHEN** existing Topics migrate
- **THEN** they retain their current funding and none claims the free allowance

### Requirement: The inspection kind enum holds security

The `inspection_kind` pg enum SHALL add `security` after the existing values. Nothing in the migration that adds the
value SHALL use it as an enum literal, and rows that name it SHALL be written only after that migration commits.
Existing rows SHALL keep their kinds.

#### Scenario: Migrate an existing database

- **WHEN** the migrations run on a database with Performance, Quality and Tech Stack Topics
- **THEN** every existing row keeps its kind and a new Security Topic can be written

### Requirement: The database refuses a public Security Topic

`topics` SHALL hold a check constraint that refuses a row whose `inspection_kind` is `security` and whose `visibility`
is `public`. The constraint SHALL compare the kind as text, so it can ship in the migration that adds the value.

#### Scenario: An insert

- **WHEN** a write inserts a public Security Topic
- **THEN** the database rejects it

#### Scenario: An update

- **WHEN** a write changes a Security Topic's visibility to `public`
- **THEN** the database rejects it and the row keeps its visibility

### Requirement: Finding and charge records commit atomically

For every step the system SHALL commit the private reported findings, cursor, pass fields, usage and step charge together in Postgres. Scope deduplication to the authorized resume chain. Keep physical attempt measurements separate from once-only step charging. No API, cache, MCP or media read can expose unpublished records.

#### Scenario: A write fails halfway

- **WHEN** a transient failure interrupts the transaction after the charge statement
- **THEN** commit neither the charge nor the reports until the complete transaction succeeds

#### Scenario: An acknowledgement is lost

- **WHEN** the same completed step is submitted after a connection loss
- **THEN** return its committed progress without another charge, duplicate issue, tool measurement or public event

#### Scenario: An issue is awaiting publication

- **WHEN** a reader opens a Topic that has new private progress
- **THEN** the reader sees only previously published issues until the new report commits

### Requirement: Inspection queries retry transient Postgres failures

Every query in an Inspection activity and every per-step database write SHALL retry connection errors, terminated connections, serialization failures and deadlocks. Retry an interrupted transaction as a unit with jittered exponential backoff for about 60 seconds or the remaining activity time if shorter. Keep stable step and dispatch identities. Suppress additional spending while a required result or charge remains unsettled.

#### Scenario: An activity loses a connection

- **WHEN** a query fails twice with a transient connection error
- **THEN** retry and return the third result

#### Scenario: A failover lasts several seconds

- **WHEN** Neon recovers after more than five transient failures inside the time limit
- **THEN** the activity continues and commits the step exactly once

#### Scenario: A step write conflicts

- **WHEN** a charge, pass update, finding write or tool measurement encounters a deadlock or serialization failure
- **THEN** retry safely and retain exactly one committed effect

#### Scenario: A permanent database error

- **WHEN** a query has invalid input
- **THEN** do not retry as a transient failure or dispatch a second paid call

### Requirement: Inspection progress survives cache loss

Each Inspection SHALL retain its selected scope, coverage, reason codes, current revision, verified result deltas and once-only step receipts independently of checkpoint objects. Result pages SHALL reside only in the private Postgres tables. Distinguish new charges from inherited Budget spend. Encrypt protected data, support rotation and remove temporary evidence on expiry or deletion. Preserve permitted billing records.

#### Scenario: An error interrupts a pass

- **WHEN** a paid step commits but its save fails
- **THEN** its output and charge can be recovered and the error does not set a Budget-stop flag

#### Scenario: A reader lists omissions

- **WHEN** coverage contains private paths or package names
- **THEN** only authorized readers can access details and no protected names appear in numeric metrics

#### Scenario: A Topic is removed

- **WHEN** temporary progress exists when the Topic is deleted
- **THEN** erase its content, prohibit resume and retain only permitted non-content history

#### Scenario: A historical row

- **WHEN** a client reads an Inspection predating these fields
- **THEN** return the historical status without inventing detailed coverage or billable steps

### Requirement: Only new Inspection Topics take the new default

The default for a new Inspection Repository SHALL be Claude Opus 5.6 once both modes qualify. A change of default SHALL
leave every existing Topic’s selection and baseline intact.

#### Scenario: The upgrade sees mixed payers

- **WHEN** the migration runs
- **THEN** change only the column default and add a nullable field for the platform model saved at the start of an
  Inspection
- **AND** preserve existing platform and customer rows, Security, user settings and Fix Prompt recommendations

#### Scenario: The owner changes models after a preview

- **WHEN** a start sees a different model from the one used for the quote
- **THEN** require another preview and reserve no funds

#### Scenario: An Inspection is underway

- **WHEN** a Topic’s current choice differs from the model saved at the start of an Inspection
- **THEN** keep the original model for that Inspection and make its result the baseline of the next read, whatever model
  that read uses

#### Scenario: A later choice survives another deployment

- **WHEN** the owner explicitly chooses Fable and the deployment runs again
- **THEN** the saved Fable selection remains

### Requirement: A Finding stores the package it is about

`findings` SHALL hold an optional package key and package version. The key SHALL be the registry and the name in the
format that Skill Topics use, so that a Finding and a Skill of one package match exactly. Only Findings of the Releases
Topic SHALL have them.

#### Scenario: A chosen package becomes a Finding

- **WHEN** a Scan of Open Source Releases stores the Finding of an npm and of a PyPI package
- **THEN** each row holds the registry, the name and the version

#### Scenario: An ordinary Finding

- **WHEN** any other Topic stores a Finding
- **THEN** both columns are null

### Requirement: Unused schema leaves in two releases

`resources.engagement`, `findings.viewer_count` and `package_skills.next_release_check` with its index SHALL leave the
schema that the code reads and writes, and SHALL stay in the database until a later release drops them.

#### Scenario: The previous release still runs

- **WHEN** the migration has run and the release being replaced inserts a Resource, a Finding and a Skill's record
- **THEN** the inserts succeed, because the three columns still exist

#### Scenario: The new release writes

- **WHEN** the new release inserts the same three rows without naming the columns
- **THEN** the inserts succeed, because each column is nullable or has a default

#### Scenario: The database is compared with the schema

- **WHEN** the drift check runs before the later release
- **THEN** it accepts these three columns and the index by name and still fails on any other difference

### Requirement: An offer of a transfer is a row of its own

`topic_transfer_offers` SHALL hold one row for each offered Topic with its sender, the named account or address, its end
date and how it ended. Topics that are offered together SHALL share one token. The database SHALL allow one open offer
for a Topic. Deleting the Topic or either account SHALL delete the row.

#### Scenario: A second open offer

- **WHEN** two requests offer the same Topic at once
- **THEN** one row is written, and the other request is refused

### Requirement: An Inspection Repository stores its last takeover

`topic_repositories` SHALL hold `taken_over_at`, the time when the Topic's present owner took it over, and null for a
Topic that was never taken over. The takeover SHALL write it with the new owner. Work on an episode from before that
time SHALL bill the Topic's owner. The time SHALL stay when the accepted offer is deleted with one of its accounts.

#### Scenario: A former owner closes their account

- **GIVEN** a Topic that was taken over twice
- **WHEN** the second owner closes their account, which deletes both offers
- **THEN** `taken_over_at` still tells that the first owner's episodes are from before the takeover
