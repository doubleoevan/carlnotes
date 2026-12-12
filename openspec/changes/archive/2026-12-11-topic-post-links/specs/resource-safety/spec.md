# Spec Delta

## ADDED Requirements

### Requirement: A link Topic Post's page is judged before it publishes

A link Topic Post's page whose text was fetched SHALL get the cheap tier's relevance scoring call against its Topic's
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

### Requirement: A link Topic Post's judgment changes no Finding

The judgment of a link Topic Post's page SHALL write no Finding and change no Finding. A Topic that already keeps a
Finding for the page's Resource SHALL keep it under the rules of an unsafe Resource.

#### Scenario: Another Topic's Finding stays

- **WHEN** a page that another Topic keeps as a Finding is judged unsafe for a link Topic Post
- **THEN** that Finding and its notes remain, and the page's chat cards lose their image

#### Scenario: A page a Scan marked unsafe is refused at once

- **WHEN** an author links a page whose Resource a Scan marked unsafe
- **THEN** the publish is rejected, and no fetch and no scoring call are made

### Requirement: A published link Topic Post whose page is later marked unsafe stays published

A link Topic Post whose page's Resource is marked unsafe after it published SHALL stay published with its own image,
which passed the image moderation on its own. The report button and admin delete SHALL work on it as on any Topic
Post.

#### Scenario: A later Scan marks the page unsafe

- **WHEN** a Scan marks unsafe the page of a published link Topic Post
- **THEN** the Topic Post stays on its page and its cards, and it can be reported

