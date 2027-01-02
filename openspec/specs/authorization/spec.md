# authorization Specification

## Purpose
TBD - created by archiving change add-authz-plans-billing. Update Purpose after archive.

## Requirements

### Requirement: One gate answers every authority and entitlement check

The system SHALL route every authority check (who may act on a resource) and every entitlement check (what a plan
allows) through a single `isAllowed(user, capability, resource)` gate. A role or plan read that is not a gate decision,
such as which controls a page renders or which rows a footer counts, SHALL go through the helpers beside the gate:
`isAdminRole`, `isLeaderRole`, and `isPaidPlan` in `packages/contracts/enums.ts`, which the api's gate module
re-exports. No `===` or `!==` comparison on a role, plan, or tier value SHALL appear outside those two modules, in the
api or the web app; call sites SHALL ask the gate or a helper instead of branching on role or plan themselves. A test
SHALL enforce it over `apps/api` and `apps/web/src`, matching `===` and `!==` against any name ending in `role`,
`plan`, or `tier` whatever its case, and a role or plan literal compared with anything, skipping only the gate module,
the dev seed script, and a smoke section whose comparisons are assertions. The helpers' own comparisons sit in
`packages/contracts/enums.ts`, outside the scanned folders. `isPremiumPlan` SHALL be removed with its last caller,
and no helper SHALL name one plan as the highest plan: whether a user has a higher plan to buy SHALL be read from the
catalog's ranks through the shared rule in `store-subscriptions`.

Topic authority SHALL be resolved inside the gate as an effective role, not a boolean from one table: owner when the
Topic's `owner_id` matches, the member's strongest team role across the teams holding the Topic — the owning team and
every team it is shared into, and a direct per-topic grant if one is later added. Query builders SHALL reach the same
decision through query fragments the gate module exports, so a feed query and a route handler can never disagree, and
no inline `owner_id` or visibility comparison SHALL survive at any call site.

An unauthorized read or write of a private or team Topic SHALL answer 404, indistinguishable from a missing id, so a
hidden Topic's existence is not disclosed. The other private reads SHALL answer the same way: a non-admin's request for
another user's activity, and a kept chat attachment the user does not own, answer 404. The invite-visibility gate keeps
its named 403 answer for an invite Topic's page alone, since walking an invitee through sign-in is its purpose; a
private or team Topic's page answers 404.

#### Scenario: An authority decision goes through the gate

- **WHEN** a route needs to know whether a user may read, edit, or delete a Topic, run a manual Scan, or view the admin
  console
- **THEN** it calls `isAllowed(user, capability, resource)` and acts on the answer, performing no direct role, plan, or
  ownership comparison of its own

#### Scenario: No scattered role or tier checks remain

- **WHEN** the api and web app sources are inspected for authority and entitlement logic
- **THEN** `===` and `!==` comparisons on a role, plan, or tier name, `teamRole`, `previousPlan`, and `.plan` included,
  exist only inside the gate module and the enums helpers, inline `owner_id` comparisons only inside the gate module
  and its exported fragments, and every other call site defers to them

#### Scenario: Membership grants through the gate

- **WHEN** a team member acts on a team Topic
- **THEN** the gate resolves their effective role from membership and answers each topic capability from it; team-side
  questions read `team_members` through the `toTeamRole` and `loadChatRoom` helpers routes consume, never inline in a
  route

#### Scenario: A hidden Topic does not exist

- **WHEN** a user with no grant requests a private or team Topic, or writes to one
- **THEN** the answer is 404, identical to a Topic id that matches nothing

#### Scenario: The web app reads roles and plans through the helpers

- **WHEN** a page decides whether to show a leader's or an admin's control, or a paid plan's feature
- **THEN** it calls `isLeaderRole`, `isAdminRole`, or `isPaidPlan`, and a footer that counts leaders filters with the
  same helper

#### Scenario: Another user's activity does not exist for a non-admin

- **WHEN** a signed-in user without the admin console capability requests the activity of another user id
- **THEN** the answer is 404, identical to a user id that matches nothing

#### Scenario: Someone else's kept attachment does not exist

- **WHEN** a user deletes a kept chat attachment by an id they do not own
- **THEN** the answer is 404, identical to an attachment id that matches nothing

#### Scenario: An invite Topic's gate still names itself

- **WHEN** a user who may not view an invite Topic requests its page
- **THEN** the answer is 403 with the gate naming the Topic, while the same request for a private or team Topic
  answers 404

#### Scenario: No call site compares a plan with premium

- **WHEN** a mic past the spoken questions cutoff decides whether to offer an upgrade
- **THEN** it reads the shared rule for a higher plan, neither the page nor a helper compares the plan with
  `premium`, and no `isPremiumPlan` helper exists

### Requirement: Admin is platform authority that bypasses entitlement and overrides Topic authority
A user whose `role` is `admin` SHALL pass every entitlement check regardless of plan, and SHALL be the single override permitted to edit or delete any Topic regardless of `topic.owner_id`. A non-admin's authority over a Topic SHALL follow ownership and existing owning-Team edit rules, and a non-admin's entitlements SHALL come from their plan. Administrative authority SHALL NOT grant access to another sender’s Personal Source Entries, summary, or annotations.

Every check that asks whether a user may reach a Topic SHALL ask the gate, so that the override applies wherever it is asked rather than only where it is remembered. A write that asks the underlying visibility rule directly, bypassing the gate, SHALL be treated as a defect: it leaves an admin able to open a Topic and unable to act on it.

#### Scenario: An admin acts on a Topic they do not own
- **WHEN** `isAllowed(admin, "topic:edit", topic)` or `isAllowed(admin, "topic:delete", topic)` is asked for a Topic the admin does not own
- **THEN** the gate allows it

#### Scenario: A non-admin non-owner is rejected
- **WHEN** `isAllowed(user, "topic:edit", topic)` is asked for a user with neither ownership, owning-Team edit authority, nor admin authority
- **THEN** the gate rejects it

#### Scenario: An admin bypasses an entitlement limit
- **WHEN** an admin is at or beyond a plan limit (for example the topic cap) and asks the gate for the gated capability
- **THEN** the gate allows it regardless of the limit

#### Scenario: A write reaches the override through the gate
- **WHEN** a write decides whether a user may reach a Topic
- **THEN** it asks the gate rather than the visibility rule beneath it, so an admin is answered the same way there as on the page that offered the action

#### Scenario: Administrative authority does not reveal another sender's content
- **WHEN** an administrator requests another sender's private items, summary, references, or annotations
- **THEN** the sender-only read gate refuses access
- **AND** the admin may still contribute their own material wherever normal Topic edit authority permits

### Requirement: The plans catalog is an additive, rank-ordered capability map

The plans catalog SHALL define `free`, `plus`, `premium`, and `enterprise`, each with an integer `rank` and a
capability map holding the topic limit, the daily topic limit, the daily scan limit, the monthly spend backstop, the
repository limit, and price. A higher-rank plan SHALL inherit every capability of the plans below it and MAY raise a
limit. These limits SHALL live as configuration, not as literals scattered through call sites.

`enterprise` SHALL have the rank 3, above `premium` at 2, so it inherits every capability of the plans below it. A
capability that a lower plan grants SHALL be granted on `enterprise` too, so a requirement that names Plus or Premium
as the plan a capability needs reads as that plan or any plan above it. The numbers that the `enterprise` map holds,
its `repositoryLimit` among them, are the ones that `subscription-billing` states.

A limit that differs by billing interval SHALL be typed per interval rather than as a single number, so every read site
has to name the interval it means. The daily topic limit and the daily scan limit SHALL both be per-interval. A user
with no subscription SHALL resolve as monthly, since a free plan is billed on no other frequency.

The yearly interval SHALL carry limits at least as high as monthly for the same plan, because a yearly subscription
cannot carry metered overage: its limit is hard where a monthly one's is soft.

The monthly spend backstop SHALL be set against the plan's own revenue, so that a fully utilized user costs
approximately nothing.

#### Scenario: A higher tier inherits and raises limits

- **WHEN** the catalog is resolved for `premium`
- **THEN** premium's limits are at least those of `plus` and `free`, and any raised limit is read from config

#### Scenario: The gate resolves entitlements from the effective plan

- **WHEN** `isAllowed(user, capability, resource)` evaluates an entitlement for a non-admin
- **THEN** it reads the limit from the user's effective plan's capability map and answers from that value

#### Scenario: A per-interval limit names its interval at every read

- **WHEN** a caller reads the daily topic limit or the daily scan limit
- **THEN** it must supply a billing interval to get a number, so a yearly subscriber can never silently read a monthly
  subscriber's limit

#### Scenario: A user with no subscription reads monthly

- **GIVEN** a free user, who has no billing subscription
- **WHEN** their limits are resolved
- **THEN** they resolve at the monthly interval

#### Scenario: Yearly is never the lesser interval

- **WHEN** any plan's two intervals are compared
- **THEN** the yearly daily-topic and daily-scan limits are greater than or equal to the monthly ones

#### Scenario: The Enterprise plan inherits everything in premium

- **WHEN** the catalog is resolved for `enterprise`
- **THEN** its rank is 3, which is higher than premium's 2, and every capability that premium grants is granted

#### Scenario: A gate that names premium passes the Enterprise plan

- **WHEN** a non-admin user on the Enterprise plan forwards an email to Carl or creates an AI Agent API key
- **THEN** the gate allows both, as it does for a user on premium

### Requirement: Manual scans are gated by the daily scan limit, soft with a card on file

`isAllowed(user, "scan:manual", topic)` SHALL enforce the effective plan's daily scan limit **at the user's billing interval**, counted per user per UTC day across the user's Topics (the shared scheduled-and-manual pool). Whether that limit is hard or soft SHALL follow the metered-overage rule in `subscription-billing` — soft with a card on file and a subscription that carries the overage price, hard otherwise; an admin SHALL bypass it.

A manual Scan SHALL be charged to the user who started it, not to the Topic's owner. The Scan's recorded owner, which is what the daily count and the monthly spend sum read, SHALL be the acting user, and the Scan's model calls SHALL bill that user's LiteLLM key. For an owner scanning their own Topic these are the same person. For an admin scanning a Topic they do not own, the Topic owner's daily quota and monthly budget SHALL be untouched, so an admin's Scan can never make the owner's own scheduled Scans skip for quota.

A scheduled Scan SHALL remain charged to the Topic's owner, since no user started it.

#### Scenario: An admin sees the scan control on a Topic they do not own

- **WHEN** an admin opens a Topic owned by someone else
- **THEN** the page reports a remaining count and shows the scan control, and a reader who may not scan is given no count and no control

#### Scenario: A manual scan within the daily limit is allowed
- **WHEN** a non-admin owner has run fewer scans this UTC day than their plan's daily scan limit at their interval
- **THEN** the gate allows the manual Scan

#### Scenario: A manual scan at the daily limit is gated
- **WHEN** a non-admin owner has reached their plan's daily scan limit at their interval
- **THEN** the gate denies the manual Scan unless the metered-overage rule makes the limit soft, while an admin is never denied

#### Scenario: A yearly subscriber reads the yearly limit
- **GIVEN** two users on the same plan, one billed monthly and one yearly
- **WHEN** each runs manual scans
- **THEN** the yearly subscriber's daily allowance is the yearly number, not the monthly one

#### Scenario: An admin's scan does not draw down the owner's quota
- **WHEN** an admin runs a manual Scan on a Topic they do not own
- **THEN** the Scan is recorded against the admin, the Topic owner's remaining scans for the day are unchanged, and the owner's monthly spend does not move

#### Scenario: An owner's own scan is charged to them
- **WHEN** a Topic's owner runs a manual Scan on their own Topic
- **THEN** the Scan is recorded against that owner, exactly as before

#### Scenario: An admin's scan cannot suppress the owner's scheduled scans
- **WHEN** an admin runs manual Scans on a free-plan user's Topics and the sweep later runs
- **THEN** that user's own Topics are still scanned, because the admin's Scans never entered their daily pool

### Requirement: Chat capabilities are answered by the gate
`isAllowed(user, "chat:send", topic)` SHALL answer whether a user may send a chat turn about a Topic, combining the Topic view rule with the user's remaining monthly spend budget. `isAllowed(user, "chat:persist")` SHALL answer whether the conversation is kept server-side, which every signed-in user has on every plan. No chat call site SHALL compare a plan or role itself.

#### Scenario: Chat send reuses the Topic view rule
- **WHEN** `isAllowed(user, "chat:send", topic)` is asked
- **THEN** it rejects any user who could not view the Topic, introducing no second visibility rule

#### Scenario: An exhausted budget rejects chat send
- **WHEN** a user's chat and scan spend together have reached their effective monthly budget
- **THEN** `isAllowed(user, "chat:send", topic)` rejects, even though the user may still view the Topic

#### Scenario: Persistence is answered by capability, not tier comparison
- **WHEN** the system decides whether to store a chat turn's text
- **THEN** it calls `isAllowed(user, "chat:persist")` and no `plan ===` or rank comparison appears at the call site

#### Scenario: Every chat capability requires sign-in
- **WHEN** any `chat:*` capability is asked for a signed-out caller
- **THEN** the gate rejects it, so no anonymous request can spend against a model

### Requirement: A daily topic limit caps how many Topics run on a daily frequency

The plans catalog SHALL carry a daily topic limit per billing interval, and the gate SHALL enforce it against the number
of the user's Topics whose frequency is a daily frequency.

This is the limit that decides whether a monthly budget survives the month. A Topic scanning daily costs roughly seven
times one scanning weekly, so the topic limit alone says almost nothing about spend, and a user who schedules every
Topic daily exhausts their budget partway through the month against a limit they were never shown.

A `weekdays` Topic SHALL count against this cap exactly as a `daily` one does. It costs about a quarter less, but one
cap is far easier to explain than a weighted one, and under-consuming the budget is the safe direction to err.

An inspection Topic SHALL never count against this limit, in the gate or in the sweep. Its `frequency` column stays at
its default and is never read, because its inspection kind sets how often it is inspected.

An admin SHALL bypass it, as with every other quota.

The limit SHALL bind the Topics that already exist, not only the ones being written. The scheduled sweep SHALL scan only
as many of an owner's daily-frequency Topics as their plan allows, taking the ones they have held longest and skipping
the rest. Without this the limit would be decorative for anything already there: an owner who downgrades, or who held
the Topics before the limit existed, would keep every one of them scanning daily forever. Ordering by age rather than
arbitrarily means the same Topics keep their frequency from one sweep to the next, instead of a different subset going
quiet each day.

#### Scenario: A user at the daily topic limit is rejected

- **GIVEN** a non-admin whose Topics already fill their plan's daily topic limit at their interval
- **WHEN** they try to put another Topic on a daily frequency
- **THEN** the gate rejects, and no Topic's frequency changes

#### Scenario: Weekdays counts as a daily frequency

- **GIVEN** a user whose daily topic limit is 1, already used by a `weekdays` Topic
- **WHEN** they set a second Topic to `daily`
- **THEN** the gate rejects, because both frequencies draw on the same cap

#### Scenario: A weekly topic is never capped

- **WHEN** a user sets any number of Topics to `weekly`
- **THEN** the daily topic limit does not apply, and only the plan's total topic limit does

#### Scenario: An admin bypasses the cap

- **WHEN** an admin sets a Topic to a daily frequency past any plan's limit
- **THEN** it is allowed

#### Scenario: The sweep holds existing Topics to the limit

- **GIVEN** an owner whose plan allows one daily Topic and who holds three, after a downgrade
- **WHEN** the scheduled sweep runs
- **THEN** it scans the oldest of the three and skips the other two, and it skips the same two on the next sweep

#### Scenario: A weekly Topic is never skipped by the sweep

- **WHEN** the sweep reaches a Topic on a weekly frequency
- **THEN** the daily topic limit does not apply to it, however many daily Topics its owner holds

#### Scenario: An admin's Topics are never skipped by the sweep

- **WHEN** the sweep reaches an admin's daily Topics
- **THEN** all of them are scanned, since an admin bypasses the limit here as everywhere else

#### Scenario: An inspection Topic takes no daily slot

- **GIVEN** a user whose daily topic limit is 6, who holds five daily Topics and one inspection Topic
- **WHEN** they put another Topic on a daily frequency
- **THEN** the gate allows it, because the inspection Topic is not counted

#### Scenario: An old inspection Topic displaces no daily Topic in the sweep

- **GIVEN** an owner whose plan allows one daily Topic, who holds an inspection Topic and a newer daily Topic
- **WHEN** the scheduled sweep runs
- **THEN** the daily Topic is scanned, and the inspection Topic takes none of the owner's daily slots

### Requirement: Closing another user's account is a gated admin capability

The gate SHALL answer an `admin:deleteUser` capability, and SHALL grant it to an admin only. Like every other `admin:` capability it SHALL be rejected for a non-admin regardless of plan, and no route SHALL decide it by comparing a role itself.

Closing one's own account SHALL NOT be gated by this capability, since it needs nothing beyond being signed in as the account in question.

#### Scenario: An admin may close another account

- **WHEN** `isAllowed(admin, "admin:deleteUser")` is asked
- **THEN** the gate allows it

#### Scenario: A non-admin may not

- **WHEN** `isAllowed(user, "admin:deleteUser")` is asked for a user whose role is not admin
- **THEN** the gate refuses it, whatever their plan

#### Scenario: Closing your own account asks no capability

- **WHEN** a signed-in user closes their own account
- **THEN** the route requires only their session, and does not ask the gate for `admin:deleteUser`

### Requirement: The gate decides whether a user may remove a Podcast Episode

`isAllowed(user, "podcastEpisode:remove", topic)` SHALL decide whether a user may remove a Podcast Episode of a Topic. It SHALL
be true for the Topic's owner and for an admin, and false for everyone else, a team leader and a subscriber included.
The removal route SHALL ask the gate before it deletes anything, and the topic page SHALL read the same result to show
the remove control.

#### Scenario: The owner may remove

- **WHEN** a Topic's owner asks to remove one of its Podcast Episodes
- **THEN** the gate allows it

#### Scenario: An admin may remove

- **WHEN** an admin asks to remove a Podcast Episode of another user's Topic
- **THEN** the gate allows it

#### Scenario: A subscriber may not remove

- **WHEN** a subscriber of the Topic asks to remove one of its Podcast Episodes
- **THEN** the gate rejects it

### Requirement: The gate decides whether a Topic gets full Podcast Episodes

`isAllowed(user, "podcastEpisode:full", topic)` SHALL decide whether a Topic gets full Podcast Episodes, read for the
Topic's owner, whose plan funds it. It SHALL be true for an owner on a paid plan and for an owner who is an admin, and
false for an owner on the free plan. A Topic with full Podcast Episodes SHALL get episodes of up to 30 minutes and 15
Findings and SHALL keep every one. A Topic without them SHALL get short episodes of up to 10 minutes and 5 Findings and
SHALL keep only its latest short one. The episode workflow SHALL check the same rule before it spends anything, and the
topic page SHALL read the same result to show the free plan's hint and upgrade link on that Topic's podcast switch.

#### Scenario: A paid plan gets full Podcast Episodes

- **WHEN** a Scan of an owner on plus succeeds
- **THEN** the gate allows full Podcast Episodes, and the Podcast Episode plans up to 30 minutes

#### Scenario: An admin's free-plan Topic gets full Podcast Episodes

- **GIVEN** an admin whose plan is free
- **WHEN** a Scan of the admin's Topic succeeds
- **THEN** the gate allows full Podcast Episodes

#### Scenario: A free Topic gets short Podcast Episodes

- **GIVEN** a Topic whose owner is on the free plan and is not an admin
- **WHEN** its Scan succeeds
- **THEN** the gate rejects full Podcast Episodes, and the Podcast Episode plans up to 10 minutes and 5 Findings

#### Scenario: Upgrading gives full Podcast Episodes

- **GIVEN** a Topic on the free plan
- **WHEN** the owner moves to a paid plan and the Topic's next Scan succeeds
- **THEN** the gate allows full Podcast Episodes, the new Podcast Episode replaces none, and the earlier short one stays

### Requirement: Personal sources capabilities use the shared authority and entitlement gate

Sending and importing SHALL use the central Topic edit gate. Reading private material SHALL require its sender identity
and appropriate Topic read access. Deletion SHALL permit senders to clean up their own data. For non-admins, email SHALL
require the sender's Plus or Premium capability on each request; AI Agent API keys SHALL retain their Premium gate.
Admins SHALL bypass those plan gates while remaining subject to the shared 200-delivery ceiling and sender-only privacy.

#### Scenario: An owning-Team editor sends
- **WHEN** the user has ordinary Topic edit authority through the owning Team
- **THEN** their send may be accepted and its private content remains theirs alone

#### Scenario: A worker processes mail after downgrade or edit revocation
- **WHEN** the sender loses required entitlement or Topic edit permission after webhook confirmation
- **THEN** the worker stores no new entry and does not report successful filing

#### Scenario: Plus includes forwarding
- **WHEN** a Plus sender forwards authenticated mail with shared send allowance remaining
- **THEN** email entitlement permits normal editable-Topic filing

#### Scenario: Free has send allowance but no forwarding
- **WHEN** a Free sender forwards authenticated mail while AI Agent sends remain available
- **THEN** no email is filed or charged, and Carl replies with Plus-or-Premium upgrade guidance

#### Scenario: A downgraded sender removes content
- **WHEN** a sender without Premium requests deletion of their own item or credential revocation
- **THEN** cleanup remains permitted without exposing another sender's content

### Requirement: AI Agent sends and forwarded emails share one daily allowance

One shared configuration constant SHALL define a placeholder ceiling of 200 accepted deliveries per UTC day across MCP, API, and forwarded email on every plan, to stop runaway AI Agents. Non-admin email entitlement SHALL be Plus or Premium; admins bypass that plan gate. Each accepted delivery SHALL count once across all destination Topics. Existing accepted sends and emails SHALL contribute to the same total. Days SHALL reset at UTC midnight; plan changes SHALL not reset usage.

#### Scenario: The common ceiling stops runaway AI Agents
- **WHEN** any account, including an admin, reaches 200 accepted sends and emails in one UTC day
- **THEN** further new deliveries are refused with “The day's limit is reached.” for AI sends or “The day's email limit is reached.” for email, and the UTC reset
- **AND** upgrading cannot raise this operational ceiling or clear its count

#### Scenario: Multiple AI Agents share the same allowance
- **WHEN** a user on any plan has accepted 200 sends across several AI Agents
- **THEN** the next new send is refused until the next UTC day
- **AND** switching clients or keys cannot reset the count

#### Scenario: Email and an AI Agent compete for the last slot
- **WHEN** a forwarded email and AI Agent send concurrently compete for the last shared daily acceptance
- **THEN** at most one consumes it and no accepted count exceeds the configured cap

#### Scenario: A Plus sender mixes email and AI Agent sends
- **WHEN** a Plus user accepts 150 AI Agent sends and 50 forwarded emails, in either order
- **THEN** the shared count is 200 and either transport's next new delivery is refused until reset
- **AND** every plan has the same 200 ceiling, with non-admin email available only on Plus and Premium

#### Scenario: Existing usage is retained
- **WHEN** the shared-cap implementation reads pre-existing send and email counters for the current UTC day
- **THEN** their accepted counts combine without resetting usage or counting multi-Topic items separately

#### Scenario: A plan changes during the day
- **WHEN** the user upgrades or downgrades after accepted deliveries
- **THEN** the same 200 ceiling applies to the unchanged combined count
- **AND** a count at or above the limit blocks new deliveries without deleting existing items

#### Scenario: A delivery has several destinations
- **WHEN** one send or email is accepted into several editable Topics
- **THEN** it consumes one allowance in the sender's shared daily pool and creates one independent item per Topic
- **AND** separate Topic-owner model charges do not multiply the delivery allowance

#### Scenario: A deleted entry is followed by another send
- **WHEN** an accepted entry is deleted on the same day
- **THEN** the consumed daily allowance is not refunded

#### Scenario: The day changes
- **WHEN** UTC midnight passes
- **THEN** the next accepted delivery counts toward the new day's pool without resurrecting prior content

### Requirement: Rejected and repeated deliveries do not consume allowance

A rejected, untargeted, duplicate, or replayed request SHALL not consume a fresh daily allowance. Imports and unfiled account-guidance, upgrade, cap, recipient-correction, and clarification emails SHALL not consume the shared send pool. The accepted-content transaction SHALL be atomic with quota consumption.

#### Scenario: Persistence fails after checking allowance
- **WHEN** the entry cannot be committed
- **THEN** no daily allowance remains consumed by that failed acceptance

#### Scenario: A retry reaches another API replica
- **WHEN** a second replica processes an already accepted delivery ID
- **THEN** it returns the prior outcome without another charge

### Requirement: The gate decides who posts and who moderates reactions and comments

`isAllowed` SHALL decide two capabilities on the Topic a social target belongs to. `social:post` SHALL be granted to
a signed-in user who may view that Topic, is under no admin block, and is in no block in either direction with the
Topic's owner. `social:moderate` SHALL be granted to the Topic's owner and to an admin. No route SHALL decide either
with its own role check. A Comment's Topic SHALL be the Topic its own social target belongs to.

#### Scenario: A Reaction on a Comment checks the Comment's Topic

- **WHEN** a follower of a public Topic saves a Reaction on a Comment in that Topic's thread
- **THEN** the gate grants `social:post` for that Topic

#### Scenario: A follower may post and may not moderate

- **WHEN** a follower of a public Topic asks to react to one of its Findings and to delete another user's Comment
- **THEN** the gate grants `social:post` and rejects `social:moderate`

#### Scenario: The owner moderates the Topic's Findings and Podcast Episodes

- **WHEN** a Topic's owner deletes a Comment on one of the Topic's Podcast Episodes
- **THEN** the gate grants `social:moderate` for that Topic

#### Scenario: A user under an admin block may not post

- **WHEN** a user under an admin block saves a Reaction on a public Topic
- **THEN** the gate rejects `social:post` and nothing is saved

#### Scenario: A user without access may not post

- **WHEN** a user who may not view a private Topic posts a Comment on it
- **THEN** the gate rejects `social:post`

### Requirement: An edit of a Comment needs social:post

An edit of a Comment SHALL need `social:post`, as a post and a Reaction do.

#### Scenario: An edit needs social:post

- **WHEN** an author under an admin block edits their Comment inside the edit time
- **THEN** the gate rejects `social:post` and the body is unchanged

### Requirement: Unconverted Personal sources close a Topic to a non-owner

On a Topic with unconverted Personal sources, a user other than its owner, a team member included, SHALL read no
Finding, thread, or reaction summary and SHALL post nothing.

#### Scenario: A team member reads nothing and posts nothing

- **WHEN** a member of a Team that holds the Topic reads a Finding, a thread, or a reaction summary on it, or posts on
  it, while its Personal sources are unconverted
- **THEN** the request is rejected and nothing is stored

### Requirement: Sharing a Comment with Carl checks the Topic edit capability

Sharing and unsharing a Comment, and reading a Topic's shared comment slot count and its shared Comments list, SHALL
each be granted by `topic:edit` on the Topic the Comment's social target belongs to, through `isAllowed`. Reading the
shared Comments list SHALL need `topic:view` too. No new capability SHALL be added for it.

#### Scenario: The owner and the owning Team's member may share

- **WHEN** a Topic's owner or a member of the Team that owns it shares a Comment
- **THEN** the gate grants `topic:edit` and the Comment is shared

#### Scenario: A follower may not share

- **WHEN** a follower sends the share request
- **THEN** the gate rejects `topic:edit` and nothing changes

#### Scenario: A follower reads no shared list

- **WHEN** a follower asks for a Topic's shared Comments list
- **THEN** the request is rejected

#### Scenario: The shared list needs topic:view too

- **WHEN** a user who may edit a Topic and may not view it asks for its shared Comments list
- **THEN** the request is rejected

### Requirement: Blocking a user everywhere is a gated admin capability

`isAllowed` SHALL grant `admin:setAdminBlock` to an admin only. Setting and clearing an admin block SHALL each check it.

#### Scenario: An admin sets an admin block

- **WHEN** an admin blocks a user from the admin console
- **THEN** the gate grants `admin:setAdminBlock` and the block is set

#### Scenario: A Topic's owner cannot set one

- **WHEN** a user who is not an admin sends the admin block request
- **THEN** the gate rejects it and nothing changes

### Requirement: Inspection creation checks the selected funding and account eligibility

The gate SHALL allow any signed-in user to request free public Quality, subject to public repository and allowance checks at preview and confirmation. Keep all other Topic creation checks except the numeric Topic limit for this entitlement. Paid creation still requires admin or a positive repository limit and topic:create. Decide paid eligibility before repository lookup.

#### Scenario: A user on the Enterprise plan passes when the dialog opens

- **GIVEN** a user on the Enterprise plan who inspects no repository
- **WHEN** the New Topic dialog asks `inspection:create` with no repository
- **THEN** the gate allows it, because the plan's `repositoryLimit` is above 0

#### Scenario: A user at the repository limit still passes the gate

- **GIVEN** a user on the Enterprise plan whose inspection Topics already name as many distinct repositories as the
  plan's `repositoryLimit`
- **WHEN** the New Topic dialog asks `inspection:create`
- **THEN** the gate allows it, and the new inspection dialog opens
- **AND** a create for another repository is refused as over the repository limit by the create's own rule, and the
  gate's answer does not change

#### Scenario: The preview and the create get the same answer

- **WHEN** a user on the Enterprise plan sends the preview and then the create for a repository
- **THEN** each asks `inspection:create` again, and the gate allows both from the plan alone

#### Scenario: A plan with no repository is rejected

- **WHEN** a non-admin user requesting paid work on a plan whose `repositoryLimit` is 0 asks `inspection:create`
- **THEN** the gate rejects it, and no Topic is created

#### Scenario: A visitor is rejected

- **WHEN** a visitor asks to create an inspection Topic
- **THEN** the gate rejects `inspection:create`

#### Scenario: A user at the topic limit is rejected

- **GIVEN** a user on the Enterprise plan whose Topics fill their plan's topic limit
- **WHEN** they ask to create a paid inspection Topic
- **THEN** the gate rejects `topic:create`, and no Topic is created

#### Scenario: An admin creates one on any plan

- **WHEN** an admin on the free plan asks to create an inspection Topic
- **THEN** the gate allows `inspection:create`

#### Scenario: An owner at both limits

- **WHEN** an authenticated Free user at the Topic limit requests free public Quality
- **THEN** allow preview and recheck the free allowance and the repository’s public visibility under the creation lock

#### Scenario: No private grant

- **WHEN** that user supplies an installation or asks for a private repository
- **THEN** deny the free path without granting paid rights

### Requirement: Starting a manual Inspection needs the Topic's edit authority and the owner's plan

Free public Quality supports creation and scheduled work only. Manual starts require explicit paid conversion. The following rules govern paid work. `isAllowed(user, "inspection:start", topic)` SHALL pass for a user who passes `topic:edit` on the inspection Topic,
and only while the Topic's owner is on a plan that allows inspections, one whose `repositoryLimit` is above 0. A user
who may view the Topic and may not edit it SHALL be rejected. An admin SHALL pass.

#### Scenario: The owner starts a manual Inspection

- **WHEN** the owner of an inspection Topic, on the Enterprise plan, presses "Inspect"
- **THEN** the gate allows `inspection:start`

#### Scenario: A member of the owning Team starts one

- **WHEN** a member who passes `topic:edit` through the owning Team asks to start a manual Inspection
- **THEN** the gate allows `inspection:start`

#### Scenario: A member of a Team the Topic is shared into may not start one

- **WHEN** a member of a Team that the Topic is only shared into, who does not pass `topic:edit`, asks to start one
- **THEN** the gate rejects `inspection:start`

#### Scenario: An owner who left the Enterprise plan

- **GIVEN** an inspection Topic whose owner moved to the premium plan
- **WHEN** the owner or a member of the owning Team asks to start a manual Inspection
- **THEN** the gate rejects `inspection:start`, and the Topic, its podcast episodes, its Inspection Findings, and their
  Fix Prompts stay readable

### Requirement: Reading a Fix Prompt needs the Topic's edit role

`isAllowed(user, "fixPrompt:read", topic)` SHALL pass for a user that `toTopicEditRole` gives a role, the rule that
`topic:edit` and `inspection:start` use: the Topic's owner, or an active member of the Topic's owning Team while the
owner is an active member of it. It SHALL need nothing of the owner's plan. The Fix Prompt route and `read_fix_prompt`
SHALL each ask it on every read. An admin SHALL pass.

#### Scenario: A member of the owning Team reads a Fix Prompt

- **WHEN** an active member of the Topic's owning Team, which the owner is an active member of, opens the Fix Prompt
  of an Inspection Finding
- **THEN** the gate allows `fixPrompt:read`, and the Fix Prompt costs nothing

#### Scenario: A Fix Prompt stays readable after the owner left the plan

- **GIVEN** an inspection Topic whose owner left the Enterprise plan
- **WHEN** a member of the Topic's owning Team opens the Fix Prompt of an `open` Inspection Finding
- **THEN** the gate allows `fixPrompt:read`, and the member reads the Fix Prompt

#### Scenario: The owner left the owning Team

- **GIVEN** an inspection Topic whose owner is not an active member of its owning Team
- **WHEN** an active member of that Team reads a Fix Prompt
- **THEN** the gate rejects `fixPrompt:read`, and the owner still passes it

#### Scenario: A visitor is rejected

- **WHEN** a visitor reads a Fix Prompt on a public inspection Topic
- **THEN** the read is refused

### Requirement: A Team that a Topic is only shared into gives no inspection role

A member of a Team that an inspection Topic is only shared into SHALL have no role for `fixPrompt:read` or
`inspectionFinding:update`, because any user may share a public Topic into a Team of their own. A subscriber and an
invitee of a public or invite Topic SHALL have none either. Each SHALL read the Topic's Inspection Findings as any
reader does.

#### Scenario: A member of a Team the Topic is shared into may not read a Fix Prompt

- **GIVEN** a public inspection Topic that a user shared into a Team of their own
- **WHEN** an active member of that Team reads the Fix Prompt of an Inspection Finding
- **THEN** the gate rejects `fixPrompt:read`, and no Fix Prompt is returned

#### Scenario: A member of a Team the Topic is shared into may not update

- **WHEN** an active member of a Team that the Topic is only shared into asks to mark an Inspection Finding fixed or
  to dismiss one
- **THEN** the gate rejects `inspectionFinding:update`, and the finding's status is unchanged

#### Scenario: A subscriber may not read or update

- **WHEN** a subscriber of a public inspection Topic who is not on its owning Team reads a Fix Prompt or sends a
  dismissal
- **THEN** the gate rejects each, and the user still reads the Topic's Inspection Findings

### Requirement: Updating an Inspection Finding needs the Topic's edit role

`isAllowed(user, "inspectionFinding:update", topic)` SHALL pass for the same roles as `fixPrompt:read`: the Topic's
owner, or an active member of the Topic's owning Team while the owner is an active member of it. It SHALL need nothing
of the owner's plan. Mark fixed, dismiss, and restore SHALL each ask it. An admin SHALL pass.

#### Scenario: A member of the owning Team marks an Inspection Finding fixed

- **WHEN** an active member of the Topic's owning Team marks an open Inspection Finding fixed
- **THEN** the gate allows `inspectionFinding:update`

#### Scenario: A member dismisses after the owner left the plan

- **GIVEN** an inspection Topic whose owner left the Enterprise plan
- **WHEN** a member of the Topic's owning Team dismisses an Inspection Finding
- **THEN** the gate allows `inspectionFinding:update`

#### Scenario: A restore asks the same capability

- **WHEN** the Topic's owner restores a dismissed Inspection Finding
- **THEN** the gate is asked `inspectionFinding:update` and allows it

### Requirement: Every inspection action asks the gate again

Each of the four capabilities `inspection:create`, `inspection:start`, `fixPrompt:read`, and `inspectionFinding:update`
SHALL have its own case in the gate's decision, and no route or tool SHALL decide one with a role or plan check of its
own. Every click, every read, and every MCP tool call SHALL load the Topic that it acts on and ask the gate again, with
nothing kept from an earlier request. An admin SHALL pass all four.

#### Scenario: A removed member's next read is rejected

- **GIVEN** a member who read a Fix Prompt and was then removed from the Topic's owning Team
- **WHEN** they open the Fix Prompt of another Inspection Finding
- **THEN** the gate rejects `fixPrompt:read`, and no Fix Prompt is returned

#### Scenario: An MCP tool asks the same gate as the web route

- **WHEN** an AI Agent calls `create_inspection`, `read_fix_prompt`, `mark_inspection_finding_fixed`, or
  `dismiss_inspection_finding`
- **THEN** the tool asks the capability that its web route asks, on every call: `inspection:create`, `fixPrompt:read`,
  or `inspectionFinding:update`

#### Scenario: A hidden inspection Topic does not exist

- **WHEN** a user who may not view a private inspection Topic asks to start an Inspection on it, to read a Fix Prompt
  for one of its Inspection Findings, or to update one
- **THEN** the response is 404, identical to a Topic id that matches nothing

### Requirement: Inspection access follows the account role and plan

Every signed-in user SHALL be able to open the inspection dialog, connect GitHub, preview an authorized repository and configure an inspection. Creation and execution SHALL require Enterprise or admin access. Each repository SHALL require its existing read authorization.

#### Scenario: Admin on a personal plan

- **WHEN** an admin selects an authorized repository
- **THEN** allow preview and creation without a plan upgrade

#### Scenario: Personal plan

- **WHEN** a non-admin on a personal plan previews an authorized repository
- **THEN** show the estimate and allow the user to edit the title, tags, visibility, schedule, sharing and workspace selection
- **WHEN** the user selects **Start inspection**
- **THEN** open Plans with an upgrade notice and create no Topic, invitation, reservation or inspection
- **AND** preserve access to existing reports and keep the MCP creation tool’s existing plan check

### Requirement: Only an admin who owns the Topic may hand it over

`isAllowed` SHALL grant `topic:transfer` only to an admin who owns the Topic, and only for a kind of Topic whose
definition allows it. It SHALL be decided by its own rule, before the general rights of an admin. Making an offer,
reading it in the modal and withdrawing it SHALL each check it. The recipient of the offer SHALL read its page and
accept it without this right.

#### Scenario: Admin without ownership

- **WHEN** an admin asks for `topic:transfer` on a Topic of another user
- **THEN** it is refused

#### Scenario: Owner without the role

- **WHEN** an owner who is no admin asks for it
- **THEN** it is refused

#### Scenario: The person who accepts

- **WHEN** a recipient without the admin role accepts
- **THEN** the gate asks for no role

### Requirement: The admin role opens no Inspection

The admin role by itself SHALL NOT open an Inspection that isn't public. `isAllowed` SHALL decide `topic:view` of an
Inspection as for any other user, and SHALL refuse `topic:invite` and `topicPost:publish` on it to everybody who may not
view it. An admin who reads another person's pages SHALL get nothing of such an Inspection but its name, dates,
visibility and costs in a table. The right to edit or delete any Topic stays.

#### Scenario: An admin without access

- **WHEN** an admin who has no role, follow or accepted invite on a Security Inspection reads its page, its findings,
  its podcast episode, the search or any tool
- **THEN** each of them answers as for a person who isn't signed in

#### Scenario: An admin whom the owner invited

- **WHEN** the owner invites that admin and the admin accepts
- **THEN** the admin reads the Inspection as any invited person does

#### Scenario: Writing on it

- **WHEN** an admin without access sends an invite, a follow, a Topic Post, a note, a setting or a finding's new state
- **THEN** each of them is refused and no row changes, because these routes ask for the right to view it before the
  right to edit it
