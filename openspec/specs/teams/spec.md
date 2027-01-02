# teams Specification

## Purpose
Define how people form Teams, share Topics and manage membership, invitations and access.

## Requirements

### Requirement: Team pages are id-addressed

A Team's page SHALL live at `/teams/:teamId`, the way a profile lives at `/profiles/:userId`. Teams register no slug: the name changes freely and no url points at it, and usernames keep their own reserved list. A team's name SHALL be unique without regard to case, enforced by a database index, and a taken name is rejected in place at create and rename alike.

#### Scenario: A team page resolves by id

- **WHEN** a Team is created
- **THEN** its page is reachable at `/teams/:teamId` immediately, and renaming the Team changes no URL

### Requirement: A Team holds Topics without owning them

A `teams` table SHALL have id, name, description, avatar key, `is_public` defaulting to false, and created_at. A `team_members` table SHALL have team, user, a role of leader or member, `is_members_visible` defaulting to true, who invited them, and created_at, unique per team and user. `topics` SHALL gain a nullable `team_id` naming the owning team, and a `team_topics` join table SHALL record the additional teams a Topic is shared into.

#### Scenario: Maintain ownership on attachment

- **WHEN** someone attaches a Topic to a Team
- **THEN** `topics.owner_id` SHALL remain the creator and continue to fund every Scan. Attachment grants access and places the Topic on the team page; it transfers nothing. A Topic has at most one owning team and any number of teams it is shared into. The owning slot belongs to the Topic owner's own teams alone: attaching an unowned Topic SHALL make the team its owner only when the Topic's owner leads that team, and every other attach SHALL share it in through `team_topics`, so a team the owner does not lead never owns what it added. Only a team that already holds the Topic SHALL reject the attach, with a clear message. A picker offering Topics to attach SHALL leave out only what the target team already holds.

#### Scenario: Detach a Topic

- **WHEN** a Topic leaves a Team
- **THEN** Detaching SHALL end whichever holding that team has, and when the owning team lets go, the oldest holding team the Topic's owner leads SHALL take the owning slot, its share row consumed, so an owner's held Topic always has an owning team; with no such team the Topic returns to its creator alone. Attach and detach SHALL both be reversible. Through every attach and detach, `topics.owner_id` and Scan funding never move; the owning-team column is the only thing that moves.

#### Scenario: Only a team that already holds the Topic rejects the attach

- **WHEN** a leader attaches a Topic their team already holds, and another leader attaches the same Topic to a second team
- **THEN** the first request is rejected with a message naming the conflict, and the second shares the Topic into the second team

#### Scenario: Attachment does not move ownership or funding

- **WHEN** a Topic is attached to a Team
- **THEN** its `owner_id` is unchanged and its Scans keep drawing on the creator's plan and budget

#### Scenario: Detach ends one holding

- **WHEN** a leader detaches a Topic
- **THEN** that team's holding ends and the Topic leaves its page, with ownership never having moved, and a member still reached through another holding team keeps their fan-out Subscription

### Requirement: One permission helper resolves an effective role

A single helper SHALL resolve a viewer's effective role on a Topic from the union of its grants — owner when `owner_id` matches, the member's strongest role across the Topic's holding teams — the owning team and every team it is shared into — when the viewer belongs to one, and a direct per-topic grant if one is later added — instead of a boolean from one table.

#### Scenario: Resolve effective permissions

- **WHEN** a reader tries to use a Team capability
- **THEN** `isAllowed` SHALL stay the one gate; route handlers and query builders SHALL both reach the decision through it and the helper's query fragments, and no inline ownership or visibility comparison SHALL survive outside them.

Capabilities SHALL resolve as: reads for owner and every member; edits for the owner and for the owning team's members while the owner is still on that team, never for a team holding only a share; attach, membership management, and the public toggle for leaders — a leader may attach any Topic they can read except someone else's private one, which stays its owner's alone to hand over; detach for leaders and also for the Topic's owner, who may always pull their own topic back with no team role at all; deletion and Scan triggers for the owner alone, who funds them; and each holding team's room — read, stream, and post — for that team's members alone, so ownership without membership opens no room and a Topic no team holds has none.

#### Scenario: Reject unauthorized access

- **WHEN** a request does not have the required permission
- **THEN** An unauthorized read or write of a private or team Topic SHALL answer 404, indistinguishable from a missing id, so existence is not disclosed. The invite-visibility gate — the named answer that walks an invitee through sign-in — keeps its current behavior, because disclosure to the invited is its purpose.

#### Scenario: A member reads and edits, an outsider sees nothing

- **WHEN** a private Topic is held by a Team
- **THEN** every member of the owning team can read and edit it, a team holding only a share reads but never edits, and a non-member's read or write answers 404

#### Scenario: Scans stay the owner's

- **WHEN** a team member who is not the creator triggers a Scan on a team Topic
- **THEN** the request is rejected, since Scans draw on the creator's plan

#### Scenario: Every role and visibility combination resolves

- **WHEN** the helper is asked about each combination of owner, leader, member, and outsider against public, invite, and private Topics
- **THEN** each answers per the capability table, with no path bypassing the helper

### Requirement: A team Topic's history is open to its members

A team member SHALL see a team Topic's full Finding history, like an owner, because the owning team's members edit the Topic. The invite-visibility cutoff — Findings only from Scans after a subscription activated — SHALL continue to govern exactly what it governs today: non-member subscribers of invite-visibility Topics.

#### Scenario: A new member sees the full history

- **WHEN** a user joins a Team holding a Topic with months of Findings
- **THEN** they see the full history, not just Findings from Scans after they joined

### Requirement: Joining a Team writes muted Subscriptions

Joining a Team SHALL write a Subscription per team Topic — active, email muted, frequency copied from the Topic —
and attaching a Topic SHALL write the same for every member. A subscription is one row per user and Topic whatever
the number of holding teams: a join reuses an existing row through the unique-index upsert, reactivating it and
leaving its preferences alone, and never writes a second row.

#### Scenario: Show Topics and subscription controls

- **WHEN** a reader joins a Team
- **THEN** Active rows put team Topics in members' feeds and
follower counts through the mechanisms that already read Subscriptions; the muted flag sends no digests at join. A
member SHALL be able to unmute delivery per Topic with the existing preference.

Membership and subscription SHALL stay separable: a member who unsubscribes from a team Topic keeps access through the
Team, since access comes from membership and delivery from the Subscription.

#### Scenario: Clean up membership

- **WHEN** a reader leaves or is removed from a Team
- **THEN** Removing a member SHALL deactivate their
Subscriptions on the Team's Topics, and a member keeps their row while any of their teams — the owning team or a
shared-into one — still reaches the Topic, so a private team Topic never lingers in a departed member's feed and no
still-reached Topic loses its row.

A Subscription to a Topic the departing user owns SHALL stay active. A member who leaves or is removed, and a leader
who deletes the Team as its only member, keeps the row for every team Topic whose owner they are, since the Topic
returns to them and stays in their feed. Only their Subscriptions to the Team's other Topics deactivate.

#### Scenario: Joining is quiet but present

- **WHEN** a user joins a Team with twenty Topics
- **THEN** twenty muted Subscriptions are written, no email is sent, the Topics appear in their feed, and each Topic's
  follower count includes them

#### Scenario: Unsubscribing does not eject

- **WHEN** a member unsubscribes from one team Topic
- **THEN** they keep reading and editing it through the Team, and only delivery stops

#### Scenario: Removal clears the feed

- **WHEN** a member is removed from the Team
- **THEN** their Subscriptions on the Team's Topics deactivate, and the Team's private Topics leave their feed

#### Scenario: A departing owner keeps their own Topic

- **WHEN** a member who owns one of the Team's Topics leaves, is removed, or deletes the Team as its only member
- **THEN** their Subscription to that Topic stays active, while their Subscriptions to the Team's other Topics
  deactivate

### Requirement: Bookmarks stay personal, with a team scope for display

Bookmarks SHALL remain keyed to the user with no schema change. Anyone the permission helper grants access SHALL be able to bookmark a team Topic's Findings. Removing a bookmark SHALL only ever remove the acting user's own row.

#### Scenario: Display a bookmark on a Team Topic

- **WHEN** a reader views a bookmark on a Team Topic
- **THEN** On a team Topic, the Bookmarked position in the feed filter SHALL offer two scopes — Mine and Team — with Team showing every member's bookmarks with the avatar of whoever saved each one. The scan-time prune SHALL spare a Finding only while some holder of a bookmark on it still has access to the Topic, so a departed member's saves stop holding Findings and leave the Team scope together. A deliberately assembled shared reading list is a different noun — a collection — and is deferred, not solved by overloading bookmark.

#### Scenario: The two scopes return different rows

- **WHEN** a member filters a team Topic to Bookmarked
- **THEN** Mine returns only their own bookmarks and Team returns every member's, each row showing its saver

#### Scenario: One member cannot destroy another's save

- **WHEN** a member removes a bookmark from the Team scope
- **THEN** only their own row is deleted, and another member's bookmark on the same Finding survives

#### Scenario: A departed member's bookmarks stop protecting

- **WHEN** a member with bookmarked Findings loses access and the prune next runs
- **THEN** Findings held only by their bookmarks may be pruned, and their rows leave the Team scope

### Requirement: A Team is private or public, with a leader-only toggle that says what it shows

Team visibility SHALL have exactly two values. Private, the default: to everyone but members, admins, and anyone a pending invitation names, the team page answers 403 with nothing but the Team's name and a way to ask for an invitation, so an outsider can request their way in without learning anything else, while a team id that resolves to nothing still answers 404.

#### Scenario: Decide who can see the page

- **WHEN** a visitor or invitee opens the Team page
- **THEN** An invitee reading the page before joining sees the members as the public page shows it and every held Topic, since the list is what they are deciding on. Public: the page renders to anyone. There is no invite state, because membership already is the invite list.

The toggle SHALL be leader-only.

#### Scenario: A private team shows outsiders its name and nothing more

- **WHEN** anyone who is not a member and holds no pending invitation requests a private Team's page
- **THEN** it answers 403 with the Team's name and a request-an-invitation action and nothing else, while a team id that resolves to nothing answers 404

### Requirement: Member visibility is per member per Team

Each membership SHALL have its own member-visibility opt-out, defaulting to visible. Opting out hides that member from the public page only — members always see the full members list. The public page SHALL list visible members and then a count of the remainder, so a Team never appears smaller than it is, and every member may opt out, leaving a public page with no members listed.

#### Scenario: Opting out hides from the public only

- **WHEN** a member opts out of the members
- **THEN** the public page omits them while counting them in the remainder, and other members still see them listed

#### Scenario: The remainder count keeps the size honest

- **WHEN** three of five members opt out
- **THEN** the public page lists two members and reports three more

### Requirement: Attribution on a public Topic is derived, never stored

A public Topic's byline SHALL credit the owning team when the Team is public or the viewer is one of its members, and the creator otherwise, derived at read time so flipping a Team public moves attribution with no migration. A team the Topic is only shared into never takes the byline. A member who opted out of the members stays hidden under team attribution.

#### Scenario: Choose the byline link

- **WHEN** the viewer follows the attribution on a public Topic
- **THEN** The byline SHALL link to the team page only when the viewer can reach it — the Team is public or the viewer is a member — and to the creator's profile otherwise, so an outsider is never linked to a team page that refuses them.

#### Scenario: Flipping the Team moves the credit

- **WHEN** a private owning Team with a public Topic goes public
- **THEN** that Topic's byline credits the Team, with no data written to the Topic

#### Scenario: The byline never links to a refusing page

- **WHEN** an outsider views a public Topic whose Team is private
- **THEN** the byline credits and links the creator, not the gated team page

### Requirement: Signals are recorded and never acted on

Three captures SHALL be added, all inactive. The existing thumb SHALL gain rater identity — who cast it, the Topic's owning team at the time (null when no team owns it, even when shared-into teams hold it), and the caster's effective role at the time, denormalized so the label keeps the meaning it had when cast. A feedback table SHALL store verbatim freeform text against the Finding and Topic, written from the finding popover, with no extraction and no effect on scoring.

#### Scenario: Record opens and dismissals

- **WHEN** a person opens or dismisses a Finding
- **THEN** A view-event table SHALL record opens and dismissals — marked read without opening. How long a finding stays open belongs to the analytics product, not this database.

Nothing SHALL surface, aggregate, score with, or rank by any of it. Tuning is a later decision; what ships is the columns, because none of them can be backfilled.

#### Scenario: A thumb records its rater

- **WHEN** a member rates a Finding on a team Topic
- **THEN** the rating records who cast it, the Topic's owning team at that moment — null when only shared-into teams hold it — and the caster's effective role, and clearing the rating clears all three

#### Scenario: Feedback is stored verbatim and changes nothing

- **WHEN** a user types feedback on a Finding
- **THEN** the text is stored as written against that Finding and Topic, and no score, rank, or rule changes anywhere

#### Scenario: Ranking is untouched

- **WHEN** any amount of signal accumulates
- **THEN** feed order, prune decisions, and scoring are exactly what they would be with none of it

### Requirement: A join request is a member that is not active

An outsider on a team page SHALL see a Join Team button — a plus icon with an "Ask to join" tooltip naming the Team, becoming a minus with a delete-request tooltip once asked — at the header row's top right with the flag directly below it, and the same button in a private Team's gate notice. A signed-out visitor sees the same button with a sign-up tooltip, and their click goes to sign-up. Clicking it SHALL write the viewer's `team_members` row with `is_active` false.

#### Scenario: Count admitted members

- **WHEN** a request is pending
- **THEN** An inactive row grants nothing: every read that grants through membership — roles, feeds, rooms, quotas, counts, connections — SHALL filter to active rows, and the row SHALL be visible only to the Team's leaders, who see it in the members table with the Active toggle off. Member counts everywhere — the page header, the table totals, share previews, the teams index — SHALL count active members alone.

#### Scenario: Admit a requester

- **WHEN** a leader reviews a pending membership
- **THEN** Switching an inactive row's toggle on SHALL admit the requester through the same join path any admission takes — activating the row, writing the muted Subscriptions, and enforcing the member limit — and the row's X removes it like any member's, which is the decline. While a request stands, the requester's Join button SHALL show the icon filled with a "Delete request to join" tooltip, and clicking it takes the request back by deleting the row; the withdraw SHALL only ever delete a row that is not active, never a real membership.

#### Scenario: A request grants nothing

- **WHEN** a signed-in outsider asks to join a Team
- **THEN** an inactive member row exists that no one but a leader can see, and the requester still holds no role, feed access, or room access through it

#### Scenario: The toggle admits and the X declines

- **WHEN** a leader switches a request row's Active toggle on
- **THEN** the requester becomes a member with muted Subscriptions under the member limit, and pressing the row's X instead would have deleted the request

#### Scenario: The requester takes it back

- **WHEN** a requester clicks their filled Join button
- **THEN** their request row is deleted, and the same action on an admitted membership deletes nothing

### Requirement: Two roles, and a Team never reaches zero leaders

Roles SHALL be leader and member only. A leader manages membership, promotes other leaders, attaches and detaches Topics, and controls the public toggle; a member edits team Topics and chats. Multiple leaders are allowed, and the last leader SHALL be blocked from leaving or demoting themselves until another leader exists.

#### Scenario: The last leader is held

- **WHEN** a Team's only leader tries to leave or demote themselves
- **THEN** the request is rejected until they promote someone

### Requirement: Departure and deletion have explicit rules

When a team Topic's creator leaves its owning Team or their plan can no longer fund it, its Scans SHALL pause instead of failing silently. The pause holds until the creator can fund it again or the Topic leaves the Team; ownership never moves.

Deleting a Team, by its leader or with the account of its only member, SHALL also delete its stored avatar image. A failed image delete SHALL be logged and SHALL NOT fail the team deletion.

#### Scenario: A departed creator's Topic pauses

- **WHEN** the creator of a team Topic leaves its owning Team
- **THEN** the Topic's Scans stop running instead of failing silently, and it stays the creator's own

#### Scenario: Deleting a Team returns its Topics

- **WHEN** a leader deletes a Team
- **THEN** every Topic it owned returns to its creator and every shared holding ends, with team access ended

#### Scenario: Deleting a Team deletes its avatar image

- **WHEN** a Team with an uploaded avatar is deleted, by its leader or with its only member's account
- **THEN** its stored avatar image is deleted too

### Requirement: One Team icon, three entry points, one create modal

A Team SHALL be represented by the Lucide Users icon everywhere one appears, which is the header menu item, the Team Up
button, the teams index, the team badge on a Topic, and the team page header, and no second team icon is introduced.

The topic page's action row SHALL hold exactly one button on each end.

#### Scenario: Choose the Topic page actions

- **WHEN** the Topic page renders its action row
- **THEN** The right end is the page's one call to action,
picked in this order: Brew for whoever may scan, New Topic for any other signed-in user, Join Team for a visitor on a
Topic that a public Team owns, and Follow for any other visitor. The left end holds Join Team for a signed-in user who
may not scan and is on none of the Topic's holding Teams, on a Topic that a public Team owns, then Team Up where it
renders, and Share where nothing else claims the side. If Join Team holds the left, Team Up SHALL move into the search
bar's actions menu as Add topic to team, which opens the same teams and actions in a dialog. Following SHALL never be a
second button on the left. It is either the call to action or an option in the search bar's actions menu, which keeps
the action row to one control a side on a narrow screen. Share SHALL appear in that menu whether or not the Share button
renders, directly above Edit, and the follow option leads the menu.

#### Scenario: Offer Team Up

- **WHEN** a signed-in reader opens a Topic
- **THEN** Team Up renders for any signed-in user, except a
user who does not own a private Topic, which stays its owner's alone to hand over. Toggling follow from either place
SHALL confirm with a toast naming the Topic. On an unheld Topic it opens the create modal, with two lines on what a Team
gives, shared editing and a room with Carl, then attach to a Team the user leads or create a new one with the name
prefilled from the Topic. On a held Topic its icon fills for a leader of any holding Team, whose menu lists each led
holding Team with a remove X and each other led Team as an "Add to <team>" option behind a plus, sharing the Topic in.
Every other user keeps the plain attach view.

#### Scenario: Select a Team while editing

- **WHEN** a reader creates or edits a Topic
- **THEN** The topic create and edit form SHALL offer a Team field to the same users Team Up serves: no team, one of the teams the
user leads, or a new team created on save with the saved topic attached. The new team's draft opens in place with a
name, its Members fields, and the Public toggle. A draft left unnamed creates nothing, and the topic saves on its own.
On a topic whose owning team the user leads it offers that team or no team, and on one owned by a team the user does not
lead it stays hidden. The picked destination applies after the topic saves, and a failed attach keeps the saved topic and says so.

#### Scenario: List Teams and invitations

- **WHEN** a reader opens Teams from the header
- **THEN** A teams index SHALL live behind a Teams item in the header menu directly below Profile, listing the user's Teams with
their role in each and who invited them, or the user's own profile if nobody did, beside a New Team button and the only
leave button, governed by the last-leader rule. A pending team invitation SHALL render as an inactive row of the same
table: its role reads invited, Invited by names the sender, the member and topic counts open the same members and topics
subtables a membership row has, read-only, so an invitee can look before joining, the spend shows like a membership's,
and the Active toggle joins, with the tooltip "Join <team>", while the X declines. A membership's toggle leaves with a
"Leave <team>" tooltip, except for a team's only leader, whose toggle reads "Assign a new leader to leave" and opens the
members subtable instead of toggling. If the user belongs to no teams, the index SHALL offer a call-to-action line that
opens the create modal, in the shape the activity page's empty topics section uses. A Team created from any entry point
appears there immediately.

#### Scenario: Create a Team

- **WHEN** a reader opens the Team form
- **THEN** Creating from the index offers a multiselect of the Topics the user may bring, their own at
any visibility first, then every public Topic and the invite Topics they can read, each group alphabetical, with a Topic
held elsewhere offered too because attaching shares it in. It suggests a name instead of presenting an empty field.
Every entry point SHALL share one modal, differing only in prefill and multiselect.

The team form SHALL offer a username field beside its email field, staging each entered username as a chip the save
sends. When the invitations send on save, a rejected one, an unknown username included, is reported by name and no
invite exists for it.

#### Scenario: The action row holds one button a side

- **WHEN** the topic page renders for an owner, a team member, a signed-in non-member, and a signed-out visitor
- **THEN** each of them sees exactly one button on the left and one on the right, with following in the actions menu
  wherever it is not the call to action

#### Scenario: A Topic a Team holds offers the way in

- **WHEN** a signed-in user on none of a Topic's holding Teams opens its page and the owning Team is public
- **THEN** New Topic is the right-hand call to action, Join Team holds the left, and Follow and Add topic to team are in
  the actions menu

#### Scenario: A follower who may not scan starts a new topic

- **WHEN** a signed-in user who follows a Topic they do not own, on a Topic with no public owning team, opens its page
- **THEN** New Topic is the right-hand call to action, Team Up holds the left, and Unfollow and Share are in the actions menu

#### Scenario: A visitor joins the owning team

- **WHEN** a visitor opens a Topic that a public Team owns
- **THEN** Join Team is the right-hand call to action and Share holds the left

#### Scenario: The picker leaves out only what the team holds

- **WHEN** the create modal offers Topics to attach
- **THEN** only Topics the new team already holds are absent from the multiselect, and a Topic held by other teams alone
  is offered

#### Scenario: One modal serves every entry point

- **WHEN** a Team is created from the topic page and from the index
- **THEN** the same modal ran both times, differing only in the Topic prefill and the multiselect, and the new Team
  lists on the index at once

### Requirement: The team page is the profile template pointed at a Team

The team page SHALL reuse the profile page's layout, topic table, and follower count, adding the members and, for a leader, membership and role management, attach and detach, and the public toggle. The topic table SHALL be the profile page's own component over the same row contract — Topic, Created, Updated, Visibility, Followers, and Kept / reviewed, with the mention badges and totals — so the two pages never drift, and no creator's plan name appears anywhere on it.

#### Scenario: Show the Team tables

- **WHEN** a leader or member opens the page
- **THEN** For a leader alone it adds an Active column: its header's tooltip reads "Active team topics", its toggle detaches the topic with a "Deactivate <topic>" tooltip, and the X beside it detaches the same way. The members table's Active column includes the matching tooltips — "Active team members" on the header, and "Activate <member>" or "Deactivate <member>" on the toggle by its state. Its sections SHALL be titled Team members, All Topics, and Team notes, each with its count at the far right as every page section's is.

#### Scenario: The topic table matches the profile page

- **WHEN** a member views the team page's topic table
- **THEN** it shows the profile page's columns and totals over the same rows contract, with the Active column added only for a leader

#### Scenario: Leader controls are leader-only

- **WHEN** a member who is not a leader views the team page
- **THEN** the members and Topics render without membership, attach, detach, or visibility controls

### Requirement: Team creation and size are limited

A daily creation limit SHALL keep team creation from flooding the invitations others receive, and each plan SHALL limit how many members a led Team may hold, with the best plan among a Team's leaders setting the limit. No plan SHALL limit how many Teams an account leads.

#### Scenario: The daily creation limit holds

- **WHEN** an account that already created its daily allowance of Teams creates another
- **THEN** the creation is rejected as over quota until the next day

#### Scenario: One paying leader lifts the member limit

- **WHEN** a free-led Team at its member limit promotes a paid member to leader
- **THEN** the next join is admitted under the lifted limit

### Requirement: Deleting a led team never blocks and never strands members

A leader SHALL be able to delete any team they lead, including the last one — no code depends on a
user leading a team, and the teams index designs the zero-team state. Deleting a team whose only
active member is the caller SHALL delete it outright, its topics returning to their owners.

#### Scenario: Delete a Team with members

- **WHEN** a leader deletes a Team that includes other members
- **THEN** Deleting a team that has other active members SHALL NOT destroy their shared space: the caller
leaves instead, and when no other leader remains, the oldest active member — earliest membership
row — SHALL be promoted to leader first. The response SHALL name the new leader so the UI can say
who holds the team now.

#### Scenario: The solo default team deletes to zero teams

- **WHEN** a user deletes the only team they lead and they are its only member
- **THEN** the team is deleted and the user has no teams

#### Scenario: A populated team survives its leader leaving

- **WHEN** the only leader deletes a team that has other active members
- **THEN** the oldest member becomes leader, the caller is removed, and the team survives

### Requirement: An invite targets a Topic or a Team, with liveness by expiry and uses

The invites table SHALL have exactly one target — a Topic or a Team — with the token lifecycle (limits, expiry, rejections) unchanged from the invite-links change. Creating a team invite SHALL require membership. Accepting a leader's invitation SHALL write a membership row and the muted Subscriptions.

#### Scenario: Check who can accept an invitation

- **WHEN** someone follows a member’s invitation
- **THEN** Accepting a member's open link SHALL write a not-yet-active membership row instead — a join request a leader activates like any other, with the muted Subscriptions written at activation — so a link pasted anywhere cannot add a stranger.

An invitation addressed to the accepter SHALL admit them outright, whoever created it. Addressed means the invitation names their account in `invited_user_id`, or carries an email address their account has verified — an email invite sent before they signed up resolves to no account, and matches by address instead. Naming someone is a deliberate act toward one person, so it is a convenience and SHALL NOT wait on a leader.

An unverified address SHALL NOT match. Signup does not require verifying an address, so matching one would admit whoever claims it. An accepter whose address is unverified SHALL fall through to the join request.

#### Scenario: Validate membership and expiry

- **WHEN** someone redeems an open link or an addressed invitation
- **THEN** An open link SHALL also admit outright when a separate live invitation to the same Team addresses the accepter: they were already expected, and which invitation they happened to open SHALL NOT decide whether they get in. Addressed means the same thing on both paths, so an invitation carrying a verified address admits through an open link exactly as one naming the account does. An invitation that names nobody SHALL NOT admit anyone this way. Liveness SHALL be the same refusal check both accept paths already apply, so an expired or spent invitation admits nobody.

Admission SHALL be the same write in every case: a membership row that activates a waiting join request where one already exists, with the muted Subscriptions written at that moment.

Either way the accepter is sent to the team page. Removing a member SHALL revoke access on the next request and leave their authored room messages in place, still attributed.

#### Scenario: A team invite makes a member

- **WHEN** a signed-in visitor accepts a team invite token
- **THEN** a member-role membership is written, muted Subscriptions follow, and they arrive on the team page

#### Scenario: A member's invitation by username admits its recipient

- **WHEN** someone a member invited by username accepts that invitation
- **THEN** a membership row and the muted Subscriptions are written, and no join request is created

#### Scenario: An email invite admits someone who signed up afterward

- **WHEN** someone whose address is verified accepts an invitation sent to that address before their account existed
- **THEN** the address matches them, a membership row is written, and no join request is created

#### Scenario: An unverified address does not match

- **WHEN** someone whose address is unverified accepts an invitation carrying that address
- **THEN** the address does not match them and they appear as a not-yet-active row

#### Scenario: A member's invitation waits on a leader

- **WHEN** someone accepts an open link a non-leader member created and no invitation addresses them
- **THEN** they appear in the members table as a not-yet-active row a leader can activate, and hold no access until then

#### Scenario: An outstanding invitation admits through an open link

- **WHEN** someone already invited by name accepts a member's open link to the same Team
- **THEN** a membership row and the muted Subscriptions are written, and no join request is created

#### Scenario: An outstanding email invitation admits through an open link

- **WHEN** someone whose address is verified, invited at that address before their account existed, accepts a member's open link to the same Team
- **THEN** the address matches them, a membership row is written, and no join request is created

#### Scenario: An unnamed link vouches for nobody

- **WHEN** someone accepts a member's open link while the team's only other live invitation names nobody
- **THEN** they appear as a not-yet-active row, exactly as if no other invitation existed

#### Scenario: A dead invitation vouches for nobody

- **WHEN** someone accepts a member's open link and the invitation naming them is expired or spent
- **THEN** they appear as a not-yet-active row

#### Scenario: A waiting join request activates

- **WHEN** someone who already appears as a not-yet-active row accepts an invitation addressed to them
- **THEN** their existing row becomes active instead of a second row being written

#### Scenario: Only a member invites to a Team

- **WHEN** someone outside the team creates a team invite
- **THEN** the request is rejected

#### Scenario: Removal is immediate and non-destructive

- **WHEN** a leader removes a member
- **THEN** the member's next request finds no access, and every message they authored remains, attributed to them

### Requirement: A team created for an invite link attaches its Topics once

The create modal SHALL create the team before Save only if the user asks for an invite link first, since a token needs
a team to point at. That early create SHALL send no Topics. The final Save SHALL then update the team the early create
made and attach the selected Topics once, so no Topic is attached twice and no attach is rejected as already held. A
Save with no earlier create SHALL create the team with its selection in one request.

#### Scenario: An invite link before Save attaches nothing

- **WHEN** a user names a new team, picks Topics, makes an invite link, then saves
- **THEN** the team exists from the link onward with no Topics, and the Save attaches each picked Topic exactly once

#### Scenario: A Save with no link creates in one step

- **WHEN** a user names a new team, picks Topics, and saves without making a link
- **THEN** one create request writes the team with its selection

### Requirement: A failed team save is reported as a failure

A team create or update that fails SHALL be reported to the user as a failure, never as a success and never as a
rejection it was not. A create SHALL read a 409 as a taken name and a 429 as the daily creation limit; an update SHALL
read a 409 as a taken name. Every other failed response, a network failure included, SHALL read as a failure, and the
modal SHALL show an error in place and stay open.

#### Scenario: A failed update shows an error

- **WHEN** a leader saves a rename and the api responds 500
- **THEN** the modal says the save failed and stays open, and nothing says the name was taken

#### Scenario: A failed create shows an error

- **WHEN** a user creates a team and the request fails with a status that is neither 409 nor 429
- **THEN** the modal says the team was not made, and nothing says the daily limit was reached

### Requirement: Team actions that can't be undone ask first

The web and mobile apps SHALL open a confirmation before they remove a member, leave a team from the members table,
delete a sent or received team invitation, remove a topic from a team, or save a leader's change of their own role to
member. Cancelling the confirmation SHALL leave the member, the invitation, the topic, and the role unchanged.

#### Scenario: A leader removes a member

- **WHEN** a leader presses the remove button or the active switch on another member's row
- **THEN** the app asks whether to remove that member, and the member stays on the team until the leader confirms

#### Scenario: A leader steps down

- **WHEN** a leader changes their own role to member
- **THEN** the app asks first, says that only another leader can restore the role, and saves the role on confirmation

#### Scenario: A team leader removes a topic

- **WHEN** a leader presses the remove button, the active switch, or the topic menu's team option for a topic on a team
- **THEN** the app asks first, and the topic stays on the team until the leader confirms

#### Scenario: A user deletes an invitation

- **WHEN** a user presses delete on a team invitation they sent or received
- **THEN** the app asks first, and the invitation stays until the user confirms

### Requirement: The team page's buttons sit in a row under the search bar

The team page SHALL keep its header's identity row free of buttons, on the web and in the mobile app. A row under the
search bar, above the header, SHALL hold Add Member at the left for a member, or Join Team for anyone else, and at the right Add Topic for a leader,
or New Topic for anyone else. The All Topics title SHALL hold no button.

#### Scenario: A leader sees Add Member and Add Topic

- **WHEN** a leader opens their team's page
- **THEN** the row under the search bar reads Add Member at the left and Add Topic at the right

#### Scenario: A visitor sees Join Team and New Topic

- **WHEN** someone who is not on the team opens its public page
- **THEN** the row under the search bar reads Join Team at the left and New Topic at the right

### Requirement: The team page's summary line counts its podcast episodes and notes

After its members and topics, the team page's summary line SHALL show how many podcast episodes its House pick
podcasts section lists and how many notes its Team notes section lists for the reader, each left out at zero, on the
web and in the mobile app. The note count SHALL join the line once the notes load.

#### Scenario: The line counts the podcast episodes and the notes

- **WHEN** a member opens a team page with three members, one topic, four House pick podcasts cards, and two notes
- **THEN** the summary line reads "3 members · 1 topic · 4 podcast episodes · 2 notes"

#### Scenario: A team with no note shows no note count

- **WHEN** a visitor opens a public team's page that lists one podcast episode and no note the visitor may read
- **THEN** the summary line ends with "1 podcast episode"

### Requirement: The team page's header keeps its Coffeehouse heading beside the avatar

The team page SHALL draw the team's avatar as tall as a Topic's image on the Topics page. Its heading SHALL be the
team's name followed by Coffeehouse, beside the avatar at every width, with the counts and the description under it.
The page's head title SHALL read the same heading. Identifiers, routes, and the url SHALL keep team.

#### Scenario: The heading names the Coffeehouse

- **WHEN** a visitor opens the public team Design Guild, which has four members, two public Topics, and a description
- **THEN** the heading reads "Design Guild Coffeehouse", with "4 members · 2 topics" and the description beside the avatar

#### Scenario: A narrow screen drops the description first

- **WHEN** a visitor narrows a team page until the description no longer fits beside the avatar
- **THEN** the description takes the whole width below the avatar while the heading and the counts stay beside it

#### Scenario: A phone keeps the heading beside the avatar

- **WHEN** a visitor opens a team page on a phone
- **THEN** the heading sits beside the avatar over two lines, and the counts and the description take the whole width
  below it

### Requirement: A user's default team is their oldest led Team

A user's default team SHALL be the Team of their oldest active leader membership, by the membership's creation time
and then the Team's. A user who leads no Team SHALL have none. A Topic that a Team already owns or has shared in SHALL
keep its Teams.

#### Scenario: Two led Teams

- **WHEN** a user leads two Teams and joined one of them before the other
- **THEN** the default team is the one they joined first

#### Scenario: A held Topic keeps its Team

- **WHEN** a private Topic that a Team already holds is made public
- **THEN** it stays on that Team and is not added to the default team

### Requirement: Every create path puts a shared Topic on the default team

A Topic created public or invite SHALL go on the default team from the web and mobile form, the new-topic chat, and
MCP `create_topic`. The form's Team field SHALL start on the default team for a new Topic and for a private Topic no
Team holds, SHALL let the user pick another led Team or no team, and SHALL NOT be required. MCP `create_topic` SHALL
take an omitted `team` as the default team and `null` as no team.

#### Scenario: A new public Topic from the form

- **WHEN** a user who leads two Teams opens the create form and makes the Topic public
- **THEN** the Team field shows the led Team they joined first, and the saved Topic is on it

#### Scenario: The form saves with no team

- **WHEN** the user clears the Team field on a public Topic and saves
- **THEN** the Topic saves public on no Team

#### Scenario: A user who leads no Team

- **WHEN** a user who leads no Team creates a public Topic from any path
- **THEN** the Topic is created public on no Team

### Requirement: A switch from private puts a Topic on the default team

A private Topic switched to public or invite through the chat or MCP `edit_topic` SHALL go on its owner's default team,
and the saved line SHALL name the Team. An MCP edit that names its own team change SHALL skip the default.

#### Scenario: A private Topic goes public through Carl

- **WHEN** a leader asks Carl to make their private Topic, which no Team holds, public
- **THEN** the Topic goes on their default team, and Carl's saved line names it

### Requirement: The Team field marks the default team, and a save names it

The Team field on the web and in the mobile app SHALL label the default team's option with "(default)" after its name.
A save that adds a Topic to the default team SHALL show a message that names the Team as the default team. A save that
leaves the Topic's Teams as they were, or adds only other Teams, SHALL show no such message.

#### Scenario: A new public Topic

- **WHEN** a user who leads a Team saves a new public Topic with the Team field left on the default team
- **THEN** the message says the Topic was added to that Team, the user's default team

#### Scenario: An edit that keeps the Team

- **WHEN** the user edits a Topic already on the default team and saves
- **THEN** no default team message shows

### Requirement: The team page shows its Topics and their Podcast Episodes as cards

Above its members, the team page SHALL show the Topics the reader may open as cards under House pick topics, and those
Topics' published Podcast Episodes under House pick podcasts, as a Café does. The ones their owners featured SHALL lead by
their profile order, the newer first where two share a position.

#### Scenario: Fill the remaining cards

- **WHEN** the Team has fewer featured items than available places
- **THEN** House pick topics SHALL follow the home's trending order
after those picks. House pick podcasts SHALL keep one episode per remaining Topic and fill to twelve as on a Café.
A section with no card SHALL be hidden.

#### Scenario: Five Topics fill a Team's podcast section

- **GIVEN** five visible Topics with at least twelve published Podcast Episodes between them and none featured
- **WHEN** a reader opens the Team
- **THEN** one episode from each Topic leads, followed by the next seven by listener count, newest first on ties

#### Scenario: Two owners' featured items share one order

- **WHEN** a team holds one member's Topic featured first on their Café and another member's Topic featured first on
  theirs
- **THEN** both lead the House pick topics cards, the newer Topic first, ahead of every Topic that no owner featured

#### Scenario: A visitor sees the public Topics' cards alone

- **WHEN** a visitor opens a public team that holds one public Topic and one private Topic
- **THEN** House pick topics shows the public Topic's card alone, and House pick podcasts shows only its Podcast Episodes

#### Scenario: A pending invitee sees the public Topics' cards alone

- **WHEN** a user with a pending invite opens a team that holds one public Topic and one private Topic
- **THEN** the topics table lists both, and the cards show the public Topic's alone

### Requirement: The team page shows its Topics' Topic Posts as cards

Directly below House pick podcasts, the team page SHALL show every published Topic Post of the Topics the reader may open
as cards under House pick posts, on the web and in the mobile app, six a page under the whole count. The ones their
authors featured on their Cafés SHALL lead by their profile order, the newer first where two share a position, and every
other post SHALL follow, newest first. A team SHALL hold no featured items of its own, and a section with no card SHALL
be hidden.

#### Scenario: An author's featured item leads the team's posts

- **WHEN** a team holds a Topic with two published Topic Posts, and the author of the older one featured it on their
  Café
- **THEN** House pick posts leads with the featured post, and the newer post of that Topic follows it

#### Scenario: A team lists more than twelve posts

- **WHEN** a member opens a team whose Topics hold fourteen published Topic Posts
- **THEN** House pick posts reads "14 posts" and pages through all fourteen, six a page

#### Scenario: A visitor sees the public Topics' posts alone

- **WHEN** a visitor opens a public team that holds a public Topic and a private Topic, each with a published Topic Post
- **THEN** House pick posts shows the public Topic's post alone

#### Scenario: A team with no post shows no section

- **WHEN** none of a team's Topics that the reader may open has a published Topic Post
- **THEN** the team page shows no House pick posts section, and its action menu holds no posts option

### Requirement: The team page read holds the team's head and its saved Visitors count

`GET /api/teams/:id/page` SHALL also return the team's head and the team's saved Visitors count, so the server render of
a team page sends one api request. A visitor's read of a public team SHALL be served from the team page's 60-second
copy, as the page-reads capability states.

#### Scenario: Read the page with a session

- **WHEN** a signed-in reader requests the Team page
- **THEN** A signed-in reader's read SHALL hold the shared copy and their own part
only if the request asks with `userState=1`, and the whole read built for them otherwise, so a released app reads what
it read. The team's notes SHALL stay a read of their own.

#### Scenario: A team render is one request

- **WHEN** the server renders a public team's page
- **THEN** its loader sends the page read alone, where it sent the head and the page as two

#### Scenario: The Visitors line reads the saved count

- **WHEN** a visitor's team page mounts
- **THEN** the Visitors line shows the saved count that the page read holds, and the server-rendered line stays empty,
  as the viewer-counts capability states

#### Scenario: The saved count may lag

- **WHEN** a team's Visitors count rises and a visitor opens its page inside the copy's lifetime
- **THEN** the page read MAY hold the earlier count, and the page's next counts read shows the new one

#### Scenario: A member's own rows are never in the copy

- **WHEN** a member of the team opens its page
- **THEN** the page shows the members and the Topics that the member may see, read for that member alone, and the
  visitors' copy holds none of what a visitor may not see

#### Scenario: The notes load on their own

- **WHEN** a reader opens a team page
- **THEN** the team's notes are requested apart from the page read

### Requirement: The team page reads its Topics one page at a time

The team page read SHALL hold one page of six House pick topics cards and one page of fifty All Topics rows, the
team's own Topics first and then the oldest first, each with its page and the count of its whole list. The read SHALL
leave out the Topics the reader may not see before it limits the rows. Each later page SHALL be read from
`GET /api/teams/:id/topic-cards` or `GET /api/teams/:id/topics`. House pick podcasts SHALL still draw from every Topic
the reader may see.

#### Scenario: A large team's page holds one page of each

- **GIVEN** a team with 70 Topics, some private
- **WHEN** a member opens the team page
- **THEN** the read holds six cards and fifty table rows in order, the All Topics title counts 70, and the table's page
  buttons read each later page from the server

#### Scenario: A reader who is not a member gets a full page of public Topics

- **GIVEN** a team with 70 Topics, 60 of them public
- **WHEN** a signed-in user who is not a member opens the team page
- **THEN** the table holds fifty public Topics and a count of 60, and no private Topic

#### Scenario: A pending invitee still sees every Topic in the table

- **WHEN** a user with a pending invite opens a team that holds one public Topic and one private Topic
- **THEN** the table lists both, and the cards show the public Topic's alone

### Requirement: Add Topic skips an empty picker

A Team leader pressing Add Topic SHALL go directly to New Topic if there are no addable Topics. Otherwise the
picker SHALL focus a case-insensitive filter and keep New topic available regardless of the filter.

#### Scenario: A leader first visits an empty Team

- **WHEN** the Team has no Topics and the leader's choices load
- **THEN** offer Edit Team for existing choices or New Topic if none are available
- **AND** dismissing the offer keeps it closed on refresh

#### Scenario: A leader has no Topics to attach

- **WHEN** the leader taps Add Topic and the list returns empty
- **THEN** New Topic opens for that Team

#### Scenario: A filter finds no matches

- **WHEN** the filter excludes every available Topic
- **THEN** the picker stays open with a no-match message and New topic

### Requirement: A Team can hold the Skills of one language

A Team MAY store one language whose Skills it holds, and no two Teams SHALL store the same one. Code SHALL find the Team
of a Skill by that language and never by a Team's name. Saving the Skill form for a language without a Team SHALL store
the language on the chosen Team, unless that Team already holds another language.

#### Scenario: The Teams that exist

- **WHEN** the migration runs with Teams named TypeScript Skills, GO Skills and C# Skills
- **THEN** they store TypeScript, Go and C#, and no other field of a Team changes

#### Scenario: A Team that no listed language names

- **WHEN** the migration runs with a Team named Javascript Skills
- **THEN** it stores no language, and the next npm Skill joins the Team that holds TypeScript

#### Scenario: The first Skill of a language

- **WHEN** an admin saves the Skill form for a Rust package with a Team that holds no language, and no Team holds Rust
- **THEN** that Team stores Rust, and the next Rust Skill joins it

#### Scenario: The language has a Team

- **WHEN** an admin saves the Skill form for a Go package with another Team than the one that holds Go
- **THEN** the Skill joins the chosen Team, and neither Team's language changes

#### Scenario: A second Team for one language

- **WHEN** a write stores a language on a second Team
- **THEN** the database refuses it
