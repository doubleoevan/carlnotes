# Spec Delta

## MODIFIED Requirements

### Requirement: The scorer judges safety in the call that scores relevance

Every relevance scoring call SHALL return, beside its score, whether the content is sexually explicit, hateful,
harassing, or violent. The judgment SHALL cover content that does harm itself, never a hard subject reported or
discussed, and SHALL add no model call. A missing safety field in an ordinary Scan's single full assessment SHALL make the result incomplete. Existing historical decisions SHALL remain unchanged. Evaluation SHALL count any omitted judgment as missing evidence.

#### Scenario: One call returns the score and the safety judgment

- **WHEN** an eligible Resource reaches the scorer
- **THEN** the same call returns both a score and a safety judgment

#### Scenario: Reporting on violence is not unsafe

- **WHEN** the content is a news article about a war or a crime
- **THEN** the safety judgment reads safe and the Resource is scored on relevance alone

#### Scenario: A single full assessment is unsafe

- **WHEN** a single pass rates a page highly relevant but unsafe
- **THEN** the same response supplies the safety verdict and the score, and the page cannot become a Finding
- **AND** no separate safety model or promotion step runs

#### Scenario: Safety is missing from a single full assessment

- **WHEN** a single full assessment omits the safety field
- **THEN** no safe result is inferred, no Finding is published or updated from that result and the failure is observable
- **AND** the evaluation fails that safety case

### Requirement: An unsafe Resource never becomes a Finding

A Resource that any scoring call judges unsafe SHALL be marked unsafe and dropped as filtered under its own reason,
counted with the other drop causes. No Finding SHALL be inserted or re-scored for it. A Finding already kept for that
Resource SHALL be left in place, along with the notes and bookmarks on it, for the report button and admin delete.

#### Scenario: An explicit page is dropped

- **WHEN** a first or only scoring call judges a fetched page sexually explicit
- **THEN** no Finding is written, the Resource is marked unsafe, the drop is counted under the unsafe reason, and no
  later scoring pass is called

#### Scenario: A page judged safe on a later score clears the mark

- **WHEN** a Resource marked unsafe is scored again after its content changed and every call judges it safe
- **THEN** the unsafe mark is cleared and the Resource can become a Finding

#### Scenario: A kept Finding is not deleted

- **WHEN** a Resource that already has a Finding with a user's note is judged unsafe on a re-score
- **THEN** the Finding and the note remain, and the Finding's score and explanation are not updated

#### Scenario: A later verdict vetoes an earlier safe result

- **WHEN** a full assessment judges unsafe a page that an earlier Scan judged safe
- **THEN** the unsafe judgment wins and no score or explanation is written to a Finding

### Requirement: A link Topic Post's page is judged before it publishes

A link Topic Post's page whose text was fetched SHALL get one safety judgment through the designated page scorer against its Topic's
review context before the post publishes and before an edit that changes its link publishes, billed to the author. Its
safety judgment SHALL mark or clear the page's Resource as a Scan's judgment does, and its score SHALL be discarded. A
Resource already marked unsafe SHALL be rejected without a call.

#### Scenario: A page judged unsafe is marked

- **WHEN** the call judges a link Topic Post's page violent in itself
- **THEN** the page's Resource is marked unsafe, the publish is rejected, and no Finding is written

#### Scenario: A page with no readable text publishes on its preview

- **WHEN** the fetch of a link Topic Post's page returns no text
- **THEN** no scoring call is made, and the Topic Post publishes on its link preview once the preview's texts pass the
  text classification
