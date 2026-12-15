# Spec Delta

## MODIFIED Requirements

### Requirement: An Inspection Finding's text in the inspection email is never a link

A listed Inspection Finding's text is written by a model from the repository. The inspection email SHALL show it
escaped, with every url in it written so that no mail client turns it into a link, and SHALL render no markup from
it.

#### Scenario: A url in a finding's text is not a link

- **GIVEN** a listed Inspection Finding from a public repository whose mechanism holds a url
- **WHEN** the inspection email is built
- **THEN** the email shows the url as text that no mail client links

#### Scenario: Markup in a finding's text shows as text

- **GIVEN** a listed Inspection Finding from a public repository whose mechanism holds an html tag
- **WHEN** the inspection email is built
- **THEN** the email shows the tag's characters and renders no element from them

#### Scenario: A restricted title contains a URL

- **WHEN** a private repository's Inspection Finding title contains a URL or markup
- **THEN** show escaped text with automatic links suppressed and keep the inspection Topic link separate

### Requirement: Each inspection email's subject names the feature and the repository

For public repositories, the inspection email subject SHALL keep its current Health Code heading with the inspection
kind, capitalized repository name and applicable counts. For other repositories the report subject SHALL say
"Health Code Inspection" without repository or Topic details. Each separate inspection notice SHALL still name
"Health Code Inspection" and the repository as `owner/name`.

#### Scenario: The inspection email's subject

- **WHEN** the inspection email for the public repository `acme/shop` is built
- **THEN** its subject starts with the Health Code heading for its kind and names Shop

#### Scenario: A notice's subject

- **WHEN** the notice of an `unavailable` pause of `acme/shop` is built
- **THEN** its subject holds "Health Code Inspection" and `acme/shop`

#### Scenario: A private repository's report

- **WHEN** a private repository's inspection email is prepared
- **THEN** neither the subject nor preview includes the repository name, Topic name or any commit details

### Requirement: The inspection email is laid out like the topic scan email

Every inspection email SHALL link the Topic and show the published Podcast Episode's cover, title and episode
page link. It SHALL link no audio or video file. Only public repository reports SHALL include the episode description
when present, repository heading, counts and "Carl's notes" with GitHub repository and pinned commit links.
Other reports SHALL omit that material and use a generic Topic link label.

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
- **THEN** its podcast episode links open the podcast episode's page, and no link opens the MP3 or the topic video's
  file

#### Scenario: A private repository has no listed titles

- **WHEN** its Podcast Episode publishes with a description and no Inspection Finding has a displayable title
- **THEN** the HTML includes the cover image, episode title, episode page link and inspection Topic link
- **AND** the plain text includes the episode title and both page links
- **AND** neither version includes the episode description, and each keeps the recipient's unsubscribe link

### Requirement: The inspection email lists five Inspection Findings linked to GitHub

The inspection email SHALL select the first five `open` or `reopened` Inspection Findings in chapter order.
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

## ADDED Requirements

### Requirement: Visibility limits every copy of the inspection report

The service SHALL send a detailed report only if the repository is public at inspection and delivery. Otherwise the
only repository-derived content sent SHALL be the selected Inspection Finding titles and the Podcast Episode
cover and title. Links SHALL open the inspection Topic and episode pages without exposing private names.
This limit SHALL apply to every provider payload, including retries, regardless of payer and Topic visibility.

#### Scenario: A non-public repository with distinctive code details

- **GIVEN** a private or internal repository with a titled Inspection Finding, commit subject and episode description
- **WHEN** its inspection email is sent
- **THEN** the title, Topic link, episode cover, episode title and episode page link survive
- **AND** no path, symbol, mechanism, impact, line range, GitHub permalink, commit ID, commit subject or episode description appears in the subject, preview, HTML, text, headers or URLs

#### Scenario: A private Topic inspects a public repository

- **WHEN** the repository was public at inspection and remains public at delivery
- **THEN** the full public report includes its existing GitHub links, details and available episode description even on a customer model key

#### Scenario: A retry restores an older delivery

- **WHEN** a saved detailed report is retried and either repository visibility is missing or non-public
- **THEN** send only the restricted copy to eligible unsent recipients, preserving delivery identity and avoiding duplicates
- **AND** a restricted report never gains extra details on retry

### Requirement: Push notifications respect the same inspection disclosure limit

A push notification about an Inspection SHALL obey the same repository visibility and content limits as its
email, including the title, body, data and destination URL. Pushes SHALL omit chat message text. The existing
notification triggers SHALL remain unchanged.

#### Scenario: A non-public inspection result in a push

- **WHEN** a push carries information about an Inspection of a non-public repository
- **THEN** it includes at most the allowed titles and CarlNotes links, with no code details, GitHub references or episode description in visible or hidden fields

#### Scenario: Existing notification triggers

- **WHEN** an Inspection publishes its Podcast Episode
- **THEN** it starts no Scan push and creates no new push kind
- **AND** a mention in the Topic's chat room continues to open the room without quoting its messages

#### Scenario: A private repository name appears in the room name

- **WHEN** an existing mention notification names a non-public repository's inspection Topic
- **THEN** it uses a generic Health Code label and preserves the sender and room link without exposing the repository name
