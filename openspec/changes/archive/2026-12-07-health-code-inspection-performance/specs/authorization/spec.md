# Spec Delta

## ADDED Requirements

### Requirement: Creating an inspection Topic needs a plan that has a repository limit above 0

`isAllowed(user, "inspection:create")` SHALL pass for a signed-in user whose plan's `repositoryLimit` is above 0, and
for an admin whatever their plan. The gate SHALL decide it from the plan alone and SHALL count no repository, because
it is first asked before the new inspection dialog opens, with no repository known. The repository limit is a refusal
of its own at the preview and the create, as `repository-inspections` states. The create SHALL also pass
`topic:create`.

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

- **WHEN** a non-admin user on a plan whose `repositoryLimit` is 0 asks `inspection:create`
- **THEN** the gate rejects it, and no Topic is created

#### Scenario: A visitor is rejected

- **WHEN** a visitor asks to create an inspection Topic
- **THEN** the gate rejects `inspection:create`

#### Scenario: A user at the topic limit is rejected

- **GIVEN** a user on the Enterprise plan whose Topics fill their plan's topic limit
- **WHEN** they ask to create an inspection Topic
- **THEN** the gate rejects `topic:create`, and no Topic is created

#### Scenario: An admin creates one on any plan

- **WHEN** an admin on the free plan asks to create an inspection Topic
- **THEN** the gate allows `inspection:create`

### Requirement: Starting a manual Inspection needs the Topic's edit authority and the owner's plan

`isAllowed(user, "inspection:start", topic)` SHALL pass for a user who passes `topic:edit` on the inspection Topic,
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

## MODIFIED Requirements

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
