# Spec Delta

## ADDED Requirements

### Requirement: A published report sends its email once

Every succeeded Inspection SHALL queue one email per eligible recipient at publication. Wait for the published episode and include its link, or release immediately when recording is skipped, paused, fails or reaches its deadline. Never wait for video. Apply the same recipient rules on creation, manual and scheduled triggers. Use stable delivery identities through worker and provider retries. A failed or skipped Inspection sends no report email.

#### Scenario: A report is ready

- **WHEN** a complete or partial report publishes under any trigger
- **THEN** hold delivery while recording normally, then send the report and episode link once on audio publication

#### Scenario: A retry follows acceptance

- **WHEN** the provider accepted a batch but the response or worker was lost
- **THEN** retry under the original identity, deliver remaining batches and give no recipient a second copy

#### Scenario: Media fails or is delayed

- **WHEN** recording fails, pauses, is skipped or reaches its deadline
- **THEN** the report sends immediately once and later media does not trigger another email

#### Scenario: No publication

- **WHEN** an Inspection fails or its scheduled start is skipped
- **THEN** send no report email

## MODIFIED Requirements

### Requirement: The inspection email is an activity of the Inspection's workflow

The Inspection workflow SHALL use its own email activity and template after report publication. Recover pending delivery after workflow loss. Keep the Scan email workflow unchanged.

#### Scenario: An Inspection starts no Scan email workflow

- **WHEN** an Inspection's report publishes
- **THEN** the Inspection's workflow sends the inspection email itself, from `inspection-email.tsx`, and no
  `sendScanEmailWorkflow` is started

#### Scenario: A Scan's email is sent as before

- **WHEN** a scheduled Scan of a Topic that is not an inspection Topic succeeds with new Findings
- **THEN** its email is sent by `sendScanEmailWorkflow` as before this change

### Requirement: Three notices to an inspection Topic's owner share one template

Send owner-only inspection notices through the shared template. Explain archived or unavailable repositories, an unreadable archive, or a scheduled budget skip. For legacy oversized notices offer to inspect what fits. An eligible selection exceeding the size limit alone SHALL NOT trigger a pause notice.

#### Scenario: An archived repository's notice names the reason

- **GIVEN** an Inspection whose pin finds the repository archived
- **WHEN** the Inspection Repository is paused with the reason `archived` and the Inspection ends `failed`
- **THEN** the owner is sent a notice of the kind `inspection-notice` that says the repository was archived
- **AND** no inspection email is sent for that Inspection

#### Scenario: The sweep's commit read sends the same notice

- **WHEN** the sweep's once-a-day commit read gets a not found for the repository, which is private or was deleted
- **THEN** the Inspection Repository is paused with the reason `unavailable`, and the owner's notice says that the
  repository "is private or was deleted"
- **AND** no Inspection row is written

#### Scenario: Picked modules over the limit ask the owner to pick again

- **WHEN** a legacy notice for an earlier oversized pause is retried
- **THEN** offer to inspect what fits and present a new workspace pick as optional

#### Scenario: A workspace grows

- **WHEN** a later commit takes the requested selection past the size limit
- **THEN** send the normal report with coverage and no pause notice

#### Scenario: A size-related notice

- **WHEN** a genuine archive pause or an existing oversized notice needs explanation
- **THEN** describe the read limitation and offer to check again and inspect what fits

#### Scenario: A skipped scheduled Inspection's notice says why

- **GIVEN** a scheduled inspection Topic whose default branch has a new commit, and whose owner's remaining monthly
  budget, less their open reservations, is below the Topic's inspection estimate
- **WHEN** the sweep starts no Inspection for it
- **THEN** the owner is sent a notice that says the scheduled Inspection was skipped because the monthly budget could
  not pay for it

#### Scenario: An unchanged commit sends no budget notice

- **GIVEN** a scheduled inspection Topic whose default branch commit equals its last complete Inspection's, with
  unchanged module paths, and whose owner's remaining monthly budget is below the Topic's inspection estimate
- **WHEN** the sweep checks it
- **THEN** the sweep reads the commit before it asks the budget gate, starts nothing, and sends no notice

#### Scenario: A subscriber gets no notice

- **GIVEN** an inspection Topic with a subscriber whose email is on and a Team that holds it
- **WHEN** any of the three notices is sent
- **THEN** the owner alone gets it

### Requirement: The inspection email is laid out like the topic scan email

Every report email SHALL link the Topic. Include episode cover, title and page link only if published. Never link raw media. Only public repository reports can include episode description, repository heading, available counts and Carl’s notes with GitHub and commit links. Retain generic Topic links and restricted content for other repositories.

#### Scenario: The heading names the inspection kind and the repository

- **GIVEN** a Performance Inspection of the public repository `doubleoevan/carlnotes`
- **WHEN** its email is built
- **THEN** its heading reads "Health Code Performance Inspection of Carlnotes", and its subject starts with the same
  words

#### Scenario: A later Inspection gives the counts

- **GIVEN** a public repository's second Inspection, whose comparison set three Inspection Findings to `fixed`, found one new, and
  left two still open
- **WHEN** its email is built
- **THEN** its intro reads "Carl's inspection found 1 new issue worth your time on", then the Topic's name, then
  "with 2 still open and 3 fixed."

#### Scenario: Carl's notes link the repository and the commit

- **GIVEN** a public repository's Inspection pinned at a commit whose subject is "docs: show fixed issues"
- **WHEN** its email is built
- **THEN** Carl's notes link the repository and the commit's short SHA on GitHub, followed by the commit's subject

#### Scenario: An Inspection with no Inspection Findings still sends its email

- **GIVEN** a public repository's Inspection that reported no Inspection Finding and whose podcast episode has published
- **WHEN** its email is built
- **THEN** its intro says Carl found nothing new, it lists no Inspection Finding, and it links the podcast episode's
  page

#### Scenario: The email links no media

- **WHEN** a recipient reads the inspection email
- **THEN** any podcast episode links open the podcast episode's page, and no link opens the MP3 or the topic video's
  file

#### Scenario: A private repository has no listed titles

- **WHEN** its Podcast Episode publishes with a description and no Inspection Finding has a displayable title
- **THEN** the HTML includes the cover image, episode title, episode page link and inspection Topic link
- **AND** the plain text includes the episode title and both page links
- **AND** neither version includes the episode description, and each keeps the recipient's unsubscribe link

#### Scenario: No episode exists

- **WHEN** the report publishes without an episode or comparison
- **THEN** both formats link the report, omit unsupported counts and media, and retain unsubscribe and visibility protections

### Requirement: The inspection email lists five Inspection Findings linked to GitHub

The inspection email SHALL select the first five `open` or `reopened` Inspection Findings in chapter order if available, otherwise in report order.
For public repositories each SHALL show its title or fallback symbol linked to its lines on GitHub at the last
seen commit, with its file path, impact and mechanism. For all other repositories the list SHALL contain only
the selected titles in order, with a link to the inspection Topic. Those reports SHALL omit missing or blank titles.

#### Scenario: An Inspection with more than five Inspection Findings lists five

- **GIVEN** a public repository's Inspection that left two `high`, three `medium`, and two `low` Inspection Findings open, none ranked
- **WHEN** its email is built
- **THEN** it lists the two `high` and the three `medium` Inspection Findings, and the counts say how many there are
  in all

#### Scenario: Carl's ranks are listed first

- **GIVEN** an Inspection whose `low` Inspection Finding Carl ranked first, whose `high` one Carl ranked second, and
  whose other `high` one Carl did not rank
- **WHEN** its email is built
- **THEN** it lists the ranked `low` one, then the ranked `high` one, then the unranked one

#### Scenario: A fixed or dismissed Inspection Finding is not listed

- **GIVEN** an Inspection whose comparison set one `high` Inspection Finding to `fixed`, left one `high` one
  `dismissed`, left one `medium` one `open`, and set one `low` one to `reopened`
- **WHEN** its email is built
- **THEN** it lists the `medium` one and then the `low` one, and neither `high` one

#### Scenario: A listed Inspection Finding links its lines on GitHub

- **GIVEN** a public repository's open `high` Inspection Finding in `src/orders.ts` at lines 10 to 20, last seen at commit `older123` of
  `acme/shop`
- **WHEN** its email is built
- **THEN** its title links `https://github.com/acme/shop/blob/older123/src/orders.ts#L10-L20`, and the line under it
  reads "src/orders.ts · High impact"

#### Scenario: A private report cannot substitute code for a missing title

- **GIVEN** three selected Inspection Findings with one titled, one untitled and one with a blank title
- **WHEN** the email is rendered for a private repository
- **THEN** the list contains the single available title and no fallback text
- **AND** the recipient can open the inspection Topic

## REMOVED Requirements

### Requirement: An Inspection sends its email once, after its podcast episode publishes

**Reason**: The report can be ready long before an episode, or without one.

**Migration**: Use “A published report sends its email once”.
