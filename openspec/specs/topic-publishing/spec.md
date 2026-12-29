# topic-publishing Specification

## Purpose
TBD - created by archiving change add-activity-page-and-subscriptions. Update Purpose after archive.

## Requirements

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

### Requirement: Self-subscribing to a public Topic stays consentless and idempotent
The Subscribe control SHALL create and remove the calling user's own subscription row on a public Topic they can already see, rejected on a private Topic, idempotent on repeat. No consent step SHALL be added: the user is only granting themselves read access to already-public content. The subscribe bell SHALL render on the topic page and on each homepage feed card (right of the "# new" count, non-owners only), filled in the primary color while subscribed; a signed-out click SHALL route to signup instead of calling the api.

#### Scenario: Subscribe and unsubscribe round-trip
- **WHEN** a signed-in non-owner subscribes to a public Topic and later unsubscribes
- **THEN** their subscription row is created then removed, and repeating either action changes nothing

#### Scenario: A visitor's bell click routes to signup
- **WHEN** a signed-out visitor clicks a subscribe bell on the feed or a topic page
- **THEN** they land on the signup page and no subscription request is sent

### Requirement: Invites are pending until the invitee accepts
An invite SHALL never silently subscribe anyone or force a Topic into their view. An owner's invite SHALL create a pending invite that grants no subscription until the invitee accepts. The invitee SHALL see their pending invites on their own Activity page and approve or deny each: approval creates their subscription row, active from that moment; denial deletes the invite. No email SHALL be sent — the approve/deny inbox is on-platform. Only the owner MAY add invitees, and only to their own Topic. Authority stays `topic.owner_id` throughout: a subscriber gets read access through the subscription path, never through a role.

An admin SHALL be able to subscribe themselves to any invite Topic without an invite, since an admin can already read every Topic. This grants the admin no read access they did not have — it puts the Topic in their own feed and emails. It is still self-initiated: an admin SHALL NOT be able to subscribe anyone else, and their subscription SHALL be an ordinary one, counted and emailed and bounded by activation like every other.

#### Scenario: An invite grants nothing until accepted
- **WHEN** an owner invites a user's email to an invite Topic
- **THEN** the Topic does not enter that user's subscriptions or feed, and no Findings open to them, until they accept

#### Scenario: Accepting activates the subscription
- **WHEN** the invitee approves the pending invite on their Activity page
- **THEN** their subscription row is created and active from that moment

#### Scenario: Denying removes the invite
- **WHEN** the invitee denies the pending invite
- **THEN** the invite is deleted and nothing else changes

#### Scenario: An admin subscribes without an invite
- **WHEN** an admin subscribes to an invite Topic they neither own nor were invited to
- **THEN** the api accepts it and their subscription is created, active from that moment

#### Scenario: An uninvited non-admin is still refused
- **WHEN** a user who is neither the owner, an invitee, nor an admin subscribes to an invite Topic
- **THEN** the api rejects it

#### Scenario: A private Topic takes no subscribers at all
- **WHEN** an admin subscribes to a private Topic
- **THEN** the api rejects it, since a private Topic is the owner's alone whoever asks

### Requirement: Invite-topic Findings open only from activation forward
On an invite Topic — where the subscription is the sole access grant — a subscriber SHALL see only Findings whose Scan started after their subscription became active, never the back catalogue, so Scans influenced by earlier configuration (including private-era context) stay invisible to later joiners. The filter SHALL compare the start time of the Scan that last touched each Finding (its `scanId`'s Scan) against the subscription's activation time. The owner SHALL be exempt and always see full history. Public Topics SHALL stay fully browsable for everyone, subscribers included.

#### Scenario: A new subscriber sees no back catalogue
- **WHEN** a user accepts an invite on a Topic with existing Findings
- **THEN** they see no Findings until a Scan starts after their activation, and Findings from that Scan onward are visible

#### Scenario: The owner keeps full history
- **WHEN** the owner views their invite Topic
- **THEN** every Finding renders regardless of any subscriber's activation time

#### Scenario: A public topic's catalogue stays open to its subscribers
- **WHEN** a user subscribes to a public Topic
- **THEN** they continue to see the Topic's full Findings history, exactly as any visitor does

### Requirement: The consent moment sets the next-scan expectation
Because an invite acceptor sees nothing until the next scheduled Scan runs, the accept controls SHALL carry a static disclaimer and acceptance SHALL show a toast, both worded around the next scheduled scan rather than an immediate result, so a Topic scanned weekly does not read as broken during the wait.

#### Scenario: Accepting sets the expectation
- **WHEN** the invitee accepts a pending invite
- **THEN** a toast tells them the Topic fills in after its next scheduled scan, and the accept control carried the same disclaimer before the click

### Requirement: Personal sources do not broaden private data access

Visibility, invitations, Team shares, and ownership transfers SHALL follow ordinary Topic authorization without moving sender-owned private material to another account. Legacy explanations generated from private text SHALL be converted or withheld before a broader read can expose them.

#### Scenario: Sending and publishing race
- **WHEN** an authorized send and visibility change run concurrently
- **THEN** both may succeed while the private item remains readable only by its sender

#### Scenario: Topic ownership changes
- **WHEN** ownership transfers after Personal sources were received
- **THEN** the new owner gains no access to another sender's items, summary, or annotations

#### Scenario: Legacy private-derived text exists
- **WHEN** an old Finding or report predates separate public and private layers
- **THEN** its private text is preserved privately and withheld from broader readers until converted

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
