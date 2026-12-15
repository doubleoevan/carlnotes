# Spec Delta

## MODIFIED Requirements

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

### Requirement: An Inspection copies what it read and who started it

Until its Topic is deleted, each `inspections` row SHALL hold a copy of the module paths that it read, the repository's visibility and GitHub
owner as read at that time, the billed user, and `started_by_user_id`, which SHALL be null for an Inspection that the
sweep started. A later change to the Inspection Repository SHALL NOT change a stored Inspection. If the starter is a different account from the billed owner, closing the starter's account SHALL clear
`started_by_user_id` and keep the row. Closing the billed owner's account SHALL remove the row.

#### Scenario: A later pick leaves earlier Inspections alone

- **GIVEN** an Inspection that read the module paths `apps/api` and `packages/core`
- **WHEN** the owner picks other module paths for the Inspection Repository
- **THEN** the stored Inspection still holds `apps/api` and `packages/core`

#### Scenario: A member's manual Inspection names both users

- **WHEN** a member of the owning Team starts a manual Inspection
- **THEN** the row's `started_by_user_id` is the member, and its billed user is the Topic's owner

#### Scenario: A scheduled Inspection names no starter

- **WHEN** the sweep starts a scheduled Inspection
- **THEN** the row's `started_by_user_id` is null

#### Scenario: The member who started it closes their account

- **GIVEN** the member who started the Inspection is different from the billed owner
- **WHEN** that member closes their account
- **THEN** the row stays with `started_by_user_id` cleared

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
