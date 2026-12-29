# Spec Delta

## ADDED Requirements

### Requirement: Only public Topics expose their package

A Skill Topic SHALL stay public. No save, tool, chat or old client may make it private or invite-only while marked. An admin SHALL clear the mark through a public edit before a separate visibility change. Preserve ordinary deletion rights and list eligibility. Clearing or deleting SHALL suppress publication, invalidate pending work and queue withdrawal.

#### Scenario: A marked Topic cannot become private
- **WHEN** an authorized editor asks for private or invite visibility on a Skill through any path, even alongside a clear request
- **THEN** preserve the public Topic and mark and reject the whole save without removing the package

#### Scenario: An admin clears the mark
- **WHEN** Package is cleared and saved on a public Skill
- **THEN** suppress its advice, queue a checked withdrawal, and allow the usual visibility choices on the next ordinary edit

#### Scenario: The Topic is deleted
- **WHEN** an authorized deletion leaves a publication to clean up
- **THEN** retain only the public package information needed for withdrawal and suppression, without carrying Topic-private data into GitHub

## MODIFIED Requirements

### Requirement: The owner publishes a Topic by setting its visibility

Where visibility is editable, the edit-topic modal's visibility field SHALL set `topics.visibility` (public, invite, or
private) through the topic-update endpoint, authorized through the gate like every other Topic write, with no dedicated
visibility endpoint. An invite Topic stays unlisted — off the homepage, its URL gated by the invited-email list.
Demoting a public Topic to private SHALL leave its subscription rows in place: they simply stop resolving, since a
private Topic rejects everyone but the owner, and nothing is deleted, so re-publishing restores the previous
subscribers.

A new ordinary Topic in the manual form SHALL start on invite. New skill SHALL start and stay public. While marked, a Topic SHALL hide visibility and refuse any change away from public. Personal sources SHALL NOT restrict the ordinary publishing controls. A Topic MAY be
made public at any time, including at creation while it still holds nothing. Sender-owned private data SHALL remain
isolated when visibility changes. The Finding minimum SHALL sit on being shown rather than on the visibility flag: a
public Topic that is not an inspection Topic and holds fewer than three Findings SHALL be withheld from the Featured
and Popular sections and from its owner's profile table, while its own URL still opens. This still stops an empty Topic
being farmed to carry links, because what a link farm needs is to be shown, not the flag. Three clears on one
successful Scan at the smallest max-results setting, so a real owner waits no longer than their first Scan.

An inspection Topic has no Scans and never holds a Finding, so the Finding minimum SHALL NOT apply to it and its
Inspection Findings SHALL NOT count as Findings. A public inspection Topic SHALL be withheld from the same places
until it has a published Podcast Episode and SHALL be shown in them once it has one, while its own URL opens either
way. A published Podcast Episode SHALL NOT show a Topic that is not an inspection Topic. Every public list that
withholds a public Topic below the Finding minimum SHALL apply this rule to an inspection Topic in the minimum's
place, so a Topic is shown or withheld in all of them alike. How an inspection Topic's visibility starts, and the one
pause that sets it private and refuses a change, are `repository-inspections`'s rules.

The preview card and the feed SHALL serve every public Topic whatever it holds. Both are reached only by following the
Topic's own link, so the minimum buys nothing there and costs the Topic its first impression because a platform caches
whatever card it is served when a link is pasted, and a reader app that is refused a feed creates no subscription to
retry with.

#### Scenario: Publishing opens the Topic
- **WHEN** the owner sets a private Topic, including one with Personal sources to public
- **THEN** the Topic appears on the public read path and its findings are browsable

#### Scenario: Demoting keeps subscription rows inert
- **WHEN** the owner sets an ordinary public Topic with subscribers back to private and later re-publishes it
- **THEN** no subscription row is deleted, subscribers see nothing while private, and re-publishing restores their
  access

#### Scenario: A non-owner cannot change visibility
- **WHEN** a signed-in user without edit rights submits a visibility change through the topic-update
  endpoint
- **THEN** the api rejects it

#### Scenario: A new Topic starts private
- **WHEN** a user selects private in the ordinary manual form and creates a Topic
- **THEN** the Topic starts private and carries no package mark

#### Scenario: The manual form keeps the ordinary visibility default
- **WHEN** a user opens the ordinary manual form without selecting Skill or changing visibility
- **THEN** it starts on invite and can still be changed to private or public

#### Scenario: A Topic may be made public while it holds nothing
- **WHEN** a Topic holding no Findings is set to public
- **THEN** the api accepts it, and the Topic is simply shown nowhere yet

#### Scenario: A public Topic below the minimum is not shown
- **GIVEN** a public Topic that is not an inspection Topic and holds fewer than three Findings
- **WHEN** a stranger browses Featured or Popular, or opens the owner's profile
- **THEN** the Topic appears in none of them, while its own URL still opens

#### Scenario: The preview card and the feed ignore the minimum
- **GIVEN** a public Topic holding fewer than three Findings
- **WHEN** a platform fetches the Topic's preview card, or a reader app fetches its feed
- **THEN** both are served, the feed carrying a channel with no items

#### Scenario: One successful Scan shows the Topic
- **GIVEN** a public Topic whose first Scan kept at least three Findings
- **WHEN** the same places are read again
- **THEN** the Topic appears in them

#### Scenario: A Topic with Personal sources becomes public
- **WHEN** an authorized owner changes its visibility to public or invite
- **THEN** the normal visibility change succeeds and readers see only public explanations
- **AND** sent text, summaries, annotations, and private provenance remain sender-only

#### Scenario: A public inspection Topic waits for its first Podcast Episode
- **GIVEN** a public inspection Topic whose first Inspection reported five Inspection Findings and whose Podcast
  Episode has not published
- **WHEN** a visitor browses Featured or Popular, or opens the owner's profile
- **THEN** the Topic appears in none of them, while its own URL still opens

#### Scenario: A published Podcast Episode shows a public inspection Topic
- **GIVEN** a public inspection Topic that holds no Findings and whose first Inspection's Podcast Episode has published
- **WHEN** a visitor browses Featured or Popular, or opens the owner's profile
- **THEN** the Topic appears in them, as a public Topic with three Findings does

#### Scenario: A Podcast Episode alone does not show a Topic that is not an inspection Topic
- **GIVEN** a public Topic that is not an inspection Topic, with two Findings and a published Podcast Episode
- **WHEN** a visitor browses Featured or Popular, or opens the owner's profile
- **THEN** the Topic appears in none of them

#### Scenario: The preview card and the feed serve a public inspection Topic before its first Podcast Episode
- **GIVEN** a public inspection Topic whose first Inspection is still under way
- **WHEN** a platform fetches the Topic's preview card, or a reader app fetches its feed
- **THEN** both are served
