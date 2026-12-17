# monthly-budget-cutoffs Specification

## Purpose
TBD - created by archiving change talk-from-the-podcast-player. Update Purpose after archive.

## Requirements

### Requirement: Each plan stops kinds of spend at shares of the monthly budget
Each plan SHALL set a monthly budget cutoff for each kind of spend it stops before the budget runs out, as a share of
the user's monthly budget, so the daily Scans the plan allows are paid for last:

| Cutoff | Free | Plus | Premium | Enterprise |
| --- | --- | --- | --- | --- |
| Spoken questions | 15% | 40% | 50% | 50% |
| Full Podcast Episodes, which turn short | none | 60% | 70% | 70% |
| Podcast Episodes | 20% | 75% | 85% | 85% |
| Daily Scans, which turn weekly | moves | moves | moves | moves |
| Manual Inspections |  |  |  | 80% |
| Manual Scans | 90% | 90% | 90% | 90% |

The cutoff kinds SHALL be `spokenQuestions`, `fullPodcastEpisodes`, `podcastEpisodes`, `dailyScans`,
`manualInspections`, and `manualScans`, in that order. The `enterprise` plan SHALL set the shares 0.5, 0.7, 0.85, 0.8,
and 0.9 for the five kinds that have a fixed share. The `free`, `plus`, and `premium` plans SHALL set null for
`manualInspections`, whose cells in the table are blank, and a plan with a null share SHALL have no cutoff of that
kind. The `enterprise` plan's 80% is its fixed share, which the scheduled Inspection cents left may lower.

A cutoff SHALL be passed once the month's spend is at or past its share of the budget. Every check SHALL read the same
monthly spend sum that the spend meter and every other budget check read. That sum SHALL include the user's own rows in
the `spends` table, and SHALL never include a row with no user, which is the platform's. An admin with no budget
override SHALL have no cutoffs. An admin with an override SHALL have the cutoffs of their plan, because the override is
a deliberate limit.

The owner's Podcast Episode spend SHALL include each new film charge once in the UTC month it was incurred. Film costs
accumulated before release SHALL count once in the film's creation month.

#### Scenario: A plus user's spoken questions pause at 40 percent
- **GIVEN** a plus user with no daily Topics whose spend this month is $5.99 of a $15 budget
- **WHEN** their spend reaches $6.00
- **THEN** the spoken questions cutoff is passed, and no other cutoff is

#### Scenario: An admin with no budget override has no cutoffs
- **GIVEN** an admin with no budget override whose spend this month is $950
- **WHEN** any cutoff is checked
- **THEN** none is passed

#### Scenario: The platform's film cost passes no cutoff
- **GIVEN** a plus user whose films the backfill re-rendered this month on the platform's bill
- **WHEN** any cutoff is checked
- **THEN** the re-renders' cost is not in the user's spend

#### Scenario: A November rebuild of an October film

- **GIVEN** an October film cost its owner $4 before release and November starts with no spend
- **WHEN** the owner pays $1 to rebuild it on November 12 UTC
- **THEN** the November cutoff sum includes $1 of Podcast Episode spend, and the film displays $5

#### Scenario: A film made earlier in the release month counts once

- **GIVEN** a November 2 film cost its owner $4 before the November 10 release
- **WHEN** the owner pays $1 for a chapter image on November 12 UTC
- **THEN** the November cutoff sum includes $5 of Podcast Episode spend for the film
- **AND** an untouched $3 film from November 3 still contributes $3 without a historical spend row

#### Scenario: Manual Inspections on the Enterprise plan pause at 80 percent

- **GIVEN** a user on the Enterprise plan with no scheduled Inspection left to start this month, whose spend this
  month is $199.99 of a $250 budget
- **WHEN** their spend reaches $200.00
- **THEN** the manual Inspections cutoff is passed, and the manual Scans cutoff is not

#### Scenario: A premium user has no inspection cutoffs

- **GIVEN** a premium user whose spend this month is $34 of a $35 budget
- **WHEN** their cutoffs are listed
- **THEN** the list holds no manual Inspections cutoff

### Requirement: Spoken questions pause at the spoken questions cutoff
Past the spoken questions cutoff, the transcription route SHALL reject a recording with a 402 and the error `spoken
questions paused` before it transcodes or transcribes anything. A signed-in user SHALL be able to read the status of
their spoken questions at `GET /api/chat/spoken-questions`: `budget` once the monthly budget is spent, checked first
since a spent budget is always past the cutoff, `paused` past the spoken questions cutoff, and `allowed` otherwise.
Every mic, in Coffee Talk, a team's chat room, and the podcast player, SHALL read it when tapped, before it asks for the
microphone, while the recorder loads beside the read. A mic that listen mode reopens after Carl's spoken answer SHALL
start recording at once and read the status beside the recording, and on `budget` or `paused` it SHALL cancel the
recording before anything is sent. A read that fails counts as allowed, and the transcription's own check still applies.
A mic SHALL send nothing on `budget` or `paused`. On `budget` it SHALL show the chat's spent budget rejection, and a
podcast mic whose own check already toasted the spent budget SHALL show nothing more. On `paused`, a mic SHALL act as
follows. If the user can buy a higher plan where they are, it SHALL open the plans page, which toasts "Upgrade to speak
with Carl" for a chat mic and "Upgrade to speak with Carl and Vienna" for the podcast player's mic. If the user can buy
none, it SHALL toast "Speak with Carl again on the 1st." or "Speak with Carl and Vienna again on the 1st." and stay on
the page. Whether the user can buy a higher plan SHALL be read from the shared rule that every upgrade offer reads,
never from a comparison of the plan with premium. So a premium user on the web whose plan Stripe bills SHALL open the
plans page, and a user on the Enterprise plan, which has no plan above it, SHALL keep the toast. A transcription
rejected by the cutoff SHALL do the same. Typed questions and the play button on an answer SHALL keep working until the
budget is spent.

#### Scenario: A paused chat mic opens the plans page
- **GIVEN** a plus user on the web whose spend is past 40 percent of their budget
- **WHEN** they tap the Coffee Talk mic
- **THEN** no microphone is asked for, and the plans page opens with the toast "Upgrade to speak with Carl"

#### Scenario: A premium user's paused podcast mic stays on the page
- **GIVEN** a premium user in the app, where no plan above premium is sold, whose spend is past 50 percent of their
  budget
- **WHEN** they tap the podcast player's mic
- **THEN** no microphone is asked for, and the toast "Speak with Carl and Vienna again on the 1st." shows

#### Scenario: A reopened mic past the cutoff cancels its recording
- **GIVEN** a plus user on the web in listen mode whose spend passes 40 percent of their budget during Carl's spoken
  answer
- **WHEN** listen mode reopens the mic after the answer
- **THEN** the recording is cancelled, nothing is transcribed, and the plans page opens with the toast "Upgrade to
  speak with Carl"

#### Scenario: A typed question past the spoken questions cutoff is answered
- **GIVEN** a plus user whose spend is past 40 percent of their budget and under 100 percent
- **WHEN** they type a question in Coffee Talk
- **THEN** Carl answers it

#### Scenario: A premium user who can buy a higher plan opens the plans page

- **GIVEN** a premium user on the web whose plan Stripe bills and whose spend is past 50 percent of their budget
- **WHEN** they tap a chat mic
- **THEN** no microphone is asked for, and the plans page opens with the toast "Upgrade to speak with Carl"

#### Scenario: A user on the Enterprise plan keeps the toast

- **GIVEN** a user on the Enterprise plan on the web whose spend is past 50 percent of their budget
- **WHEN** they tap a chat mic
- **THEN** no microphone is asked for, the plans page does not open, and the toast "Speak with Carl again on the 1st."
  shows

### Requirement: Podcast Episodes go short, then pause, at their cutoffs
Past the full Podcast Episodes cutoff, a Topic on a paid plan SHALL record short Podcast Episodes, which replace the
Topic's earlier short ones and never its full ones. Past the Podcast Episodes cutoff, no Podcast Episode of a Scan
SHALL be recorded for the billed user until the next month. Scans SHALL keep running. A recorded Podcast Episode SHALL
get its whole film, whatever its owner's monthly spend.

Both cutoffs SHALL apply to a Scan's Podcast Episode alone. The recording of an inspection podcast episode and the
render of its topic video SHALL read neither cutoff. Neither SHALL be cut short or left out for the owner's monthly
spend, because the Inspection's `inspection` reservation holds their cost from its start, as `spend-reservations`
rules.

#### Scenario: Past 60 percent on plus, the Podcast Episode is short
- **GIVEN** a plus user whose spend this month is $9.00 of a $15 budget
- **WHEN** their Topic's Scan succeeds with Findings to narrate
- **THEN** its Podcast Episode is recorded short

#### Scenario: Past 75 percent on plus, the Scan runs and the Podcast Episode does not
- **GIVEN** a plus user whose spend this month is $11.25 of a $15 budget
- **WHEN** their Topic's scheduled Scan succeeds
- **THEN** the Scan is saved and emailed as usual, and no Podcast Episode is recorded

#### Scenario: Past 20 percent on the free plan, the Podcast Episode is not recorded
- **GIVEN** a free user whose spend this month is $0.40 of a $2 budget
- **WHEN** their Topic's Scan succeeds
- **THEN** the Scan is saved as usual, and no Podcast Episode is recorded

#### Scenario: Past 85 percent on Enterprise, an inspection podcast episode is recorded in full

- **GIVEN** a user on the Enterprise plan whose spend was $170 of a $250 budget when their Inspection started and is
  $220 once its Inspection Findings are compared
- **WHEN** the Inspection records its podcast episode
- **THEN** the podcast episode is recorded in full, never short, and its whole topic video is rendered

#### Scenario: Past 85 percent on Enterprise, a Scan's Podcast Episode still pauses

- **GIVEN** a user on the Enterprise plan whose spend this month is $220 of a $250 budget
- **WHEN** their Topic's scheduled Scan succeeds
- **THEN** the Scan is saved and emailed as usual, and no Podcast Episode is recorded for it

### Requirement: Daily Topics scan weekly past the daily Scans cutoff
The daily Scans cutoff SHALL sit where the rest of the budget only covers the daily Scans left this month: one minus
the cost of those Scans over the budget, never below zero. That cost SHALL be the user's daily Topics within their daily
topic limit, at the mean cost of the user's latest 20 succeeded Scans that were not started by hand or at the average
Scan cost without any, each daily Topic for each day until the next month starts and each weekdays Topic for each
weekday. A user with no daily Topics SHALL have no such
cutoff. Past it, the scheduled sweep SHALL skip a daily or weekdays Topic that has a Scan that succeeded in the past
seven days, and count it as skipped past the daily Scans cutoff. The sweep MAY act on an owner's cutoff result read up
to an hour earlier in the same UTC month. An owner whose cutoff cannot be read SHALL be reported, and their Topics SHALL
scan daily, still stopped by the spent budget check that the sweep runs for every owner.

#### Scenario: Past the cutoff, a daily Topic that scanned this week waits
- **GIVEN** a daily Topic that scanned three days ago, whose owner's spend is past the daily Scans cutoff
- **WHEN** the scheduled sweep runs
- **THEN** the Topic starts no Scan

#### Scenario: Past the cutoff, a daily Topic that has not scanned this week scans
- **GIVEN** a daily Topic whose last Scan that succeeded was eight days ago, whose owner's spend is past the cutoff
- **WHEN** the scheduled sweep runs
- **THEN** the Topic's Scan starts

#### Scenario: A weekdays Topic reserves only weekdays
- **GIVEN** a plus user with one weekdays Topic at a mean of 8 cents a Scan
- **WHEN** the cutoff is read on Tuesday October 20, with nine weekdays left
- **THEN** the daily Scans left cost 72 cents, and a manual Scan's cost never joins the mean

#### Scenario: The cutoff climbs through the month
- **GIVEN** a plus user with three daily Topics at a mean of 8 cents a Scan
- **WHEN** the cutoff is read on October 20, with twelve days left
- **THEN** it sits at about 81 percent of the budget, and later in the month it sits higher

### Requirement: Manual Scans pause at the manual Scans cutoff
Past the manual Scans cutoff and short of the whole budget, a manual Scan SHALL be rejected with a 402 and the label
"Manual brews are paused until the 1st. Scheduled brews keep running." before the key is read, a Scan row is written,
or overage is reported, and scheduled Scans SHALL keep running. At or past the whole budget, a manual Scan SHALL
instead be rejected with the spent budget label, "Carl hit this month's coffee budget.", checked before the cutoff,
because a spent budget stops scheduled Scans too. The topic payload's `isManualScanPaused` SHALL say the spend is past
the cutoff and `isSpendExhausted` that the budget is spent. In place of a Scan, the brew button SHALL show "You are
out of budget this month." for a spent budget and the paused label otherwise, each with a "See account" action. A
Topic's first Scan, started when the Topic is created, SHALL count as manual: past the cutoff it SHALL fail without
starting, with a stored reason that reads as the paused label and a "See account" link, and at a spent budget it SHALL
fail with the spent budget reason.

#### Scenario: A manual Scan past 90 percent is rejected
- **GIVEN** a plus user whose spend this month is $13.50 of a $15 budget
- **WHEN** they press Brew on their Topic
- **THEN** no Scan starts, nothing is billed, and the brew button says manual brews are paused until the 1st

#### Scenario: A manual Scan at a spent budget is not called paused
- **GIVEN** a plus user whose spend this month is $15 of a $15 budget
- **WHEN** they press Brew on their Topic
- **THEN** no Scan starts, nothing is billed, the rejection carries the spent budget label, and the brew button says
  they are out of budget this month

#### Scenario: A new Topic's first Scan past 90 percent does not start
- **GIVEN** a plus user whose spend this month is $13.50 of a $15 budget
- **WHEN** they create a Topic
- **THEN** the Topic is saved, its first Scan fails without billing anything, and the Topic page shows the paused label
  with a "See account" link

### Requirement: The plans page shows each plan's cutoffs
The plans page SHALL show a "Feature windows" table in a card of its own, on its own row under the plan cards, with
every row on one page. It SHALL have a row for each cutoff kind in the kinds' order and a last row for the spent fund
at 100 percent, and a column for each plan, headed by the plan's name: Free, Plus, Premium, and Enterprise. Each cell
SHALL read the plan's share from the plan config, "Always short" for full Podcast Episodes on the free plan, and "Moves
each day" for daily Scans. A cell of any other kind the plan has no share for SHALL be blank. The docs page on plans
and limits SHALL keep the same table in its markdown, so the docs search reads its numbers, and a test SHALL fail if
the two tables differ in any cell.

The manual Inspections row SHALL read "Manual inspections pause (scheduled ones keep running)" and sit between the daily
Scans row and the manual Scans row. The Enterprise column SHALL read 80% in the manual Inspections row, the plan's fixed
share, and the Premium column's cell in every other row. The Free, Plus, and Premium cells SHALL be blank in that row,
with no "None", and wherever else a table of the plans' cutoffs is drawn for a customer those cells SHALL be blank too.
The last row SHALL read "Every brew and inspection pauses until the 1st".

#### Scenario: A changed share fails the docs check
- **GIVEN** a plan's Podcast Episodes share changed in the plan config
- **WHEN** the tests run before the docs table is updated
- **THEN** the docs table test fails and names the cell that differs

#### Scenario: The table needs no pagination
- **WHEN** a visitor opens the plans page on a phone
- **THEN** every row of the feature windows table shows, and the plan columns scroll beside the frozen first column

#### Scenario: The Enterprise column reads its shares

- **WHEN** the plans page renders the feature windows table
- **THEN** the Enterprise column reads 50%, 70%, 85%, "Moves each day", 80%, 90%, and 100% from its first row to its
  last

#### Scenario: The other plans' cells are blank in the inspection row

- **WHEN** the plans page renders the feature windows table
- **THEN** the Free, Plus, and Premium cells are blank, with no "None", in the row "Manual inspections pause (scheduled
  ones keep running)"

#### Scenario: A docs table with None in a blank cell fails the docs check

- **GIVEN** the docs page's table reads "None" in the Premium cell of the manual Inspections row
- **WHEN** the tests run
- **THEN** the docs table test fails and names that cell

#### Scenario: The last row names inspections

- **WHEN** the plans page renders the feature windows table
- **THEN** its last row reads "Every brew and inspection pauses until the 1st" with 100% in all four columns

#### Scenario: A docs table without the Enterprise column fails the docs check

- **GIVEN** the docs page's table still has three plan columns and no inspection rows
- **WHEN** the tests run
- **THEN** the docs table test fails

### Requirement: An empty dollar setting reads as unset

A dollar setting, `SCAN_BUDGET_USD` or `GLOBAL_DAILY_SPEND_ALERT_USD`, SHALL read as its default if it is unset or set
to an empty string, and as the number of dollars it holds otherwise. A value that is not a number of zero or more
dollars SHALL throw an error naming the setting and the value, so an empty value is never read as zero dollars.

#### Scenario: An empty setting keeps its default

- **GIVEN** `SCAN_BUDGET_USD` set to an empty string
- **WHEN** the per-Scan budget is read
- **THEN** it is the default of 50 cents, not zero

#### Scenario: A word is an error

- **GIVEN** `GLOBAL_DAILY_SPEND_ALERT_USD` set to `ten`
- **WHEN** the setting is read
- **THEN** an error names the setting and the value it got

### Requirement: A LiteLLM key replacement stores the new key only over the key it read

When the monthly budget reset or a plan or budget change replaces a user's LiteLLM key, the new key SHALL be stored
only if the user's row still holds the key the replacement read: the update matches the user and the old key. If no
row matches, because another replacement stored its key first or the row is gone, the replacement SHALL delete its own
new key from the proxy, keep the key the row holds, and SHALL NOT report the lost race as a failed replacement. Once the
new key is stored, the old key SHALL be deleted from the proxy, and a delete the proxy refuses is reported and does not
fail the replacement.

#### Scenario: Two replacements race

- **GIVEN** two replacements for one user that both read the same old key
- **WHEN** the second one's update runs after the first stored its key
- **THEN** the second's update matches no row, its new key is deleted from the proxy, and the user keeps the first's key

#### Scenario: An uncontested replacement stores and retires

- **WHEN** a replacement's update finds the row still holding the old key
- **THEN** the new key is stored and the old key is deleted from the proxy

### Requirement: The account page groups its budget and settings into sections

On the web and in the mobile app the account page SHALL show its budget in an expandable Budget section with a circle
dollar sign icon, and its settings in an expandable Settings section with a gear icon, both open at first. The Budget
section SHALL hold a coffee fund card and a brews card, each with its title at its top left and its rings centered at
its top, each ring's caption centered under it.

#### Scenario: Both sections start open

- **WHEN** a user opens the account page
- **THEN** the Budget section shows the coffee fund card and the brews card, and the Settings section shows the settings

### Requirement: The coffee fund card counts down to the monthly budget reset

The coffee fund card's ring SHALL show the days until the monthly budget resets on the first of the UTC month, captioned
"until Coffee fund reset", with the month's spend against the monthly budget at its top right on every width. The ring's
arc SHALL be the share of the month left. Under a day left it SHALL show hours and minutes. The ring SHALL re-read the
time each minute.

#### Scenario: Noon on the 11th of a 30-day month

- **GIVEN** the time is 12:00 UTC on November 11
- **WHEN** a user opens the account page
- **THEN** the coffee fund card's ring shows 19 days until Coffee fund reset and the brews card's ring shows 12h 0m
  until Brew limit reset

#### Scenario: The last hours of the month

- **GIVEN** the time is 23:00 UTC on December 31
- **WHEN** a user opens the account page
- **THEN** the coffee fund card's ring shows 1h 0m until Coffee fund reset

### Requirement: The brews card counts down to the daily Scan limit reset

The brews card SHALL show the day's Scans used against the daily Scan limit on a ring, captioned with the daily limit's
note once the limit is reached, to the left of a ring of the hours and minutes until the daily Scan limit resets at
midnight UTC, captioned "until Brew limit reset", with a gap between them. The reset ring's arc SHALL be the share of
the day left, and it SHALL re-read the time each minute.

#### Scenario: A free user past the daily limit

- **GIVEN** a free user with 14 Scans today on a daily Scan limit of 5
- **WHEN** the user opens the account page
- **THEN** the brews card's first ring shows 14 of 5 used with its arc closed, captioned "You have reached your daily
  limit."

### Requirement: The free plan's monthly budget is $2

The free plan's monthly budget SHALL be $2, with the same cutoff shares. The plans page, the account page's spend
meter, the admin console's estimated monthly spend and cutoff table, and the Plans and limits docs page SHALL read the
catalog's budget.

#### Scenario: The free card shows a $2 coffee fund

- **WHEN** the plans page renders the free card
- **THEN** it reads "$2 coffee fund a month" and "About 20 Brews a month"

### Requirement: An existing free key keeps its budget until it is replaced

A free user's key SHALL take the $2 budget the next time it is replaced: at the monthly reset, a plan change, or a
budget override. Until then, the key's own budget SHALL limit scheduled scans, while chat, manual scans, and the spend
meter read the $2 budget.

#### Scenario: An existing free key takes the $2 budget at the monthly reset

- **GIVEN** a free user whose key was created before the change with a $3 budget
- **WHEN** the monthly reset replaces their key
- **THEN** the new key's budget is $2

### Requirement: The account page's header shows the plan

The account page's header row SHALL show the current plan at its right, its billing interval after a middle dot on a
paid plan, and the plan button right after it, once for the page. The budget cards SHALL not repeat the plan. While
the plan loads, a placeholder SHALL hold the header row at the plan button's height. An admin's read-only view of
another user's account SHALL show the plan with no plan button.

#### Scenario: The plan sits at the right of the header

- **GIVEN** a user on the Plus plan billed yearly
- **WHEN** the user opens the account page
- **THEN** the header row ends with "Plan Plus · billed yearly" and the plan button after it, and neither budget card
  shows the plan

#### Scenario: An admin's view shows the plan with no button

- **WHEN** an admin opens another user's account page
- **THEN** the header row shows that user's plan with no plan button

### Requirement: A paid call with no row of its own is recorded in the spends table

Each paid call without its own cost row SHALL have a `spends` row with kind, cost, time incurred and nullable user, Topic and Podcast Episode. A user row SHALL bill its user for URL attachment fetches, URL Source screen fetches and source suggestion searches. Each owner-billed film charge SHALL have a row naming its owner and Podcast Episode and count once as Podcast Episode spend. A null user SHALL identify platform costs for films, topic memory backfill and text moderation.

#### Scenario: A url attachment's fetch is the user's spend

- **WHEN** a user adds a url attachment and its page is fetched
- **THEN** a `spends` row holds the fetch's cost, the user, and the Topic

#### Scenario: Text moderation is the platform's spend

- **WHEN** a Comment's text is classified
- **THEN** a `spends` row with no user holds the call's cost, and the day's total spend includes it

#### Scenario: A user's spend row cannot be written

- **WHEN** a user's paid call with no cost row of its own runs and its `spends` row cannot be written
- **THEN** the failed write is reported, and the call's result still reaches the caller

### Requirement: A url fetch and a source suggestion search check the budget first

Before a url attachment's fetch, a url Source's screen fetch, and a source suggestion's search, the app SHALL check
the user's monthly budget, as a chat turn does, and SHALL NOT make the call if the budget is spent. A url attachment
SHALL then be rejected as a spent budget, a url Source SHALL be failed with that reason, and a suggestion SHALL be
made from the Topic's words alone. A call that runs SHALL count in that user's monthly spend.

#### Scenario: A spent budget rejects a url attachment

- **GIVEN** a user whose monthly budget is spent
- **WHEN** they add a url attachment
- **THEN** the request is rejected as a spent budget, and no page is fetched

#### Scenario: A spent budget fails a url Source's check

- **GIVEN** a Topic owner whose monthly budget is spent
- **WHEN** they save a url Source
- **THEN** its page is not fetched, and the Source is failed with the reason that the budget is spent

### Requirement: The routes that start a paid fetch or search share the tool caller limit

The route that adds a url attachment, the routes that save a Topic and its url Sources, and the route that suggests
sources SHALL each count against the tool caller limit, so a burst from one account is rejected before a page is
fetched or a search runs.

#### Scenario: A burst of url attachments is limited

- **WHEN** one user adds more url attachments in a minute than the tool caller limit allows
- **THEN** the calls past the limit are rejected, and no page is fetched for them

#### Scenario: A source suggestion's search counts in the month

- **GIVEN** a plus user with budget left
- **WHEN** they ask for source suggestions and the search runs
- **THEN** their monthly spend rises by the search's cost

### Requirement: Reel speech bills the account that presses Play

Each paid reel speech call SHALL have one dated spend row for its actual cost. A signed-in user’s call SHALL count once as that user’s Podcast Episode spend and use their monthly podcast episodes cutoff. A public visitor’s shared recording SHALL count as platform spend. The row SHALL carry no Topic or Podcast Episode charge. Reading the news, replaying recordings and playing existing clips SHALL incur no reel speech cost.

#### Scenario: A member watches another person’s profile

- **WHEN** a signed-in member presses Play and the two bookends need recording
- **THEN** each paid call bills that member, the Topic and profile owners incur no charge, and the existing films’ display costs stay accurate

#### Scenario: Speech would exceed the user’s budget

- **WHEN** the user has reached the monthly podcast episodes cutoff or lacks the budget for a new recording
- **THEN** an authorized cached pair plays if available, otherwise the clips play by themselves

#### Scenario: A visitor watches a public profile

- **WHEN** two signed-out visitors open the same public profile or the same public Team, window and ordered clip list
- **THEN** the platform pays for one pair, the visitors share that public pair, and the charge is excluded from user monthly spend and free-plan daily spend

### Requirement: The owner’s share of paid inspection cost counts toward monthly cutoffs

Each cutoff SHALL use the monthly spend from `subscription-billing`. Count only the platform-funded share of paid inspections against the Topic owner’s budget for that month, even when another member starts the inspection. Reads and media under the free public repository allowance use daily funding. Exclude them from personal monthly spend, admission checks and scheduled reserves.

#### Scenario: An Inspection's cost passes the spoken questions cutoff

- **GIVEN** a user on the Enterprise plan whose spend this month is $110 of a $250 budget
- **WHEN** their Inspection ends at a cost of $21
- **THEN** their spend is $131, and the spoken questions cutoff at $125 is passed

#### Scenario: A member's Inspection counts in the owner's month

- **GIVEN** an inspection Topic whose owning Team has a member who starts a manual Inspection that costs $21
- **WHEN** the cutoffs are read
- **THEN** the owner's monthly spend is $21 higher, and the member's is unchanged

#### Scenario: A deleted Topic's Inspection still counts

- **GIVEN** an owner whose Inspection cost $21 on December 2, and who deletes that inspection Topic on December 5
- **WHEN** the owner's cutoffs are read on December 6
- **THEN** the owner's monthly spend still includes the $21

### Requirement: Manual Inspections pause at the manual Inspections cutoff

Past the manual Inspections cutoff and short of the whole budget, a manual Inspection SHALL be refused with a 402 as
paused before an `inspections` row is written or anything is reserved, and scheduled Inspections SHALL still start.
An Inspection with the trigger `creation` SHALL count as manual. The cutoff SHALL read the monthly spend of the
Topic's owner, whoever asks.

#### Scenario: A manual Inspection past 80 percent is refused

- **GIVEN** a user on the Enterprise plan whose spend this month is $205 of a $250 budget, whose Topic's inspection
  estimate is $18, and whose Topic is not scheduled again before the month ends
- **WHEN** they start a manual Inspection
- **THEN** it is refused with a 402 as paused, no `inspections` row is written, and nothing is reserved or billed

#### Scenario: A scheduled Inspection past the cutoff still starts

- **GIVEN** a user on the Enterprise plan whose spend this month is $205 of a $250 budget, and a scheduled inspection
  Topic that passes its start gate
- **WHEN** the sweep starts scheduled Inspections
- **THEN** the Topic's Inspection starts, because the cutoff holds back manual Inspections alone

#### Scenario: A member's manual Inspection reads the owner's spend

- **GIVEN** a team Topic whose owner's spend this month is $205 of a $250 budget, and a member who may edit the Topic
  and has spent nothing this month
- **WHEN** the member starts a manual Inspection
- **THEN** it is refused as paused

#### Scenario: A new inspection Topic's first Inspection past the cutoff is refused

- **GIVEN** a user on the Enterprise plan with a $200 budget override, no inspection Topic, and $165 spent this month
- **WHEN** they create an inspection Topic
- **THEN** the create is refused with a 402 as paused, and no Topic, Inspection Repository, or `inspections` row is written

### Requirement: Paid starts check the monthly budget before the manual cutoff and start gate

A paid manual or `creation` start SHALL be checked for a spent budget first, then the manual Inspections cutoff, then the
start gate that `repository-inspections` rules. At or past the whole budget it SHALL be refused as a spent budget and
not as paused. Each check SHALL read the monthly spend of the Topic's owner.

#### Scenario: A manual Inspection at a spent budget is not called paused

- **GIVEN** a user on the Enterprise plan whose spend this month is $250 of a $250 budget
- **WHEN** they start a manual Inspection
- **THEN** it is refused as a spent budget and not as paused, and no `inspections` row is written

#### Scenario: A start under the cutoff meets the start gate

- **GIVEN** a user on the Enterprise plan with 5350 cents left of a 25000 cent budget, whose Topic's scheduled
  Inspection of the month has succeeded, whose Topic's inspection estimate is 5400 cents, and whose default branch
  has moved since
- **WHEN** they start a manual Inspection
- **THEN** the spent budget check and the 80 percent cutoff both pass, and the start gate refuses the Inspection with
  a 402 as 50 cents short

### Requirement: No cutoff and no spent budget refuses a Fix Prompt

A Fix Prompt SHALL be read at any monthly spend, because code builds it from the stored Inspection Finding at no cost,
as `fix-prompts` rules. No plan SHALL have a cutoff kind for Fix Prompts, and neither a passed cutoff nor a spent
budget SHALL refuse the read.

#### Scenario: A spent budget still reads a Fix Prompt

- **GIVEN** a user on the Enterprise plan whose spend this month is $250 of a $250 budget
- **WHEN** a member opens an Inspection Finding's Fix Prompt
- **THEN** the Fix Prompt is returned, and nothing is reserved or billed

#### Scenario: The MCP tool reads a Fix Prompt past a cutoff

- **GIVEN** an owner whose spend is past the manual Inspections cutoff
- **WHEN** `read_fix_prompt` is called for one of the Topic's Inspection Findings
- **THEN** the tool returns the Fix Prompt with the status `ready`, and nothing is billed

### Requirement: A Topic's inspection estimate scales its size's default by its last three succeeded Inspections

Use up to three recent comparable complete successes for the same Topic, kind, mode and payer. The quote SHALL apply observed-to-expected finder cost ratios at compatible rates to current overlapping subject work. Price added subjects from measured defaults and include remaining report and media costs once. Exclude failed, partial or incomparable costs. Use the same rounded estimate with a 500-cent floor for scheduled reserves, start gates and dialogs.

#### Scenario: The last three succeeded Inspections set the estimate

- **GIVEN** an inspection Topic with four comparable complete Inspections with identical scopes, size and finishing costs, whose latest three
  cost $22.10, $23.40, and $25.00 with their podcast episodes and topic videos, and whose oldest cost $30.00
- **WHEN** its inspection estimate is read
- **THEN** it is $23.50

#### Scenario: One succeeded Inspection sets the estimate

- **GIVEN** an inspection Topic whose one comparable complete Inspection read the same scopes at the same rates and cost $19.00 with its
  podcast episode and topic video
- **WHEN** its inspection estimate is read
- **THEN** it is $19.00

#### Scenario: A smaller pick scales the estimate down

- **GIVEN** an inspection Topic whose one succeeded Inspection read 6,000,000 bytes, a $76.00 finder prediction, and spent $38.00 finding issues
- **WHEN** the new scopes predict $40.00 of finder work on 3,000,000 bytes and $8.00 of report work
- **THEN** its estimate is $28.00 including $20.00 of finder work and $8.00 to finish

#### Scenario: A low mean is held at 500 cents

- **GIVEN** an inspection Topic whose last three succeeded Inspections read the size it has now and cost $3.00, $4.00,
  and $5.00 with their podcast episodes and topic videos
- **WHEN** its inspection estimate is read
- **THEN** it is 500 cents, not the $4.00 mean

#### Scenario: A failed Inspection is left out

- **GIVEN** an inspection Topic whose latest Inspection published partial results after $9 of model calls or failed without usable work
- **WHEN** its inspection estimate is read
- **THEN** neither incomplete result affects the mean

#### Scenario: Five subjects become seven

- **GIVEN** a legacy five-subject finder spent its predicted $100
- **WHEN** the overlapping scoped work now predicts $72, the two new subjects $8 and finishing $10
- **THEN** quote $90 using the new mix and count finishing once

#### Scenario: Scopes change but the number of subjects stays constant

- **WHEN** a known historical subject drops from the full selection to a few operations
- **THEN** price the current evidence for that subject at its calibrated rate and keep the other subjects independent

#### Scenario: History lacks a usable breakdown

- **WHEN** historical totals cannot be separated from recording or matched to an earlier policy
- **THEN** fall back to measured defaults without treating unknown work as free or charging a historical recording twice

### Requirement: A Topic with no succeeded Inspection is estimated from its measured size

The system SHALL calibrate fixed cents and cents per decimal megabyte for each kind from measured completed runs. Use current planned subject work where known and the measured mix for the selected size otherwise. Price the actual reader and script writer separately and retain the 500-cent minimum. Use identical inputs in preview and admission. The following size projections use the calibrated rates when no exact plan is available.

#### Scenario: A new Topic's estimate comes from its size

- **GIVEN** a Fable `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's
  `inspectable_bytes` is 2,900,000
- **WHEN** its inspection estimate is read
- **THEN** it is 2,014 cents

#### Scenario: CarlNotes's first estimate

- **GIVEN** a Fable `performance` inspection Topic with no succeeded Inspection, whose Inspection Repository's
  `inspectable_bytes` is 14,800,000
- **WHEN** its inspection estimate is read
- **THEN** it is 5,905 cents

#### Scenario: A small repository's estimate is held at 500 cents

- **GIVEN** a small repository whose price under the applicable rates works out to 490 cents
- **WHEN** the minimum is applied
- **THEN** the estimate is 500 cents

#### Scenario: A small repository still pays for the fixed work

- **GIVEN** a `security` inspection Topic on Claude Opus 5.5 with no succeeded Inspection, whose Inspection
  Repository's `inspectable_bytes` is 50,000
- **WHEN** its inspection estimate is read
- **THEN** it is 632 cents including the script at the Opus price

#### Scenario: A small pick's estimate follows its size

- **GIVEN** a Fable `performance` inspection Topic with no succeeded Inspection
- **WHEN** its pick grows from 100,000 bytes to 200,000
- **THEN** its inspection estimate grows from 1,098 cents to 1,131

#### Scenario: A current first read

- **WHEN** a Topic has no complete history and a preview has a pinned scope plan
- **THEN** derive its estimate from the current kind’s measured fixed work, active subjects and selected model, rounding up once
- **AND** substitute measured size and scope mix only when exact coverage is unavailable

#### Scenario: Historical estimates track measured reads

- **WHEN** a held-out selection has only history from before a subject was added or rescoped
- **THEN** verify historical scaling against complete fixture receipts and available complete history
- **AND** measure the 15% large-repository target on the owner’s first full CarlNotes Performance inspection after deployment

### Requirement: Scheduled paid Inspections reserve their cost from manual Inspections

Every cutoff read SHALL return the lower of the plan’s manual Inspection share and one minus remaining scheduled cost divided by the monthly budget, with a floor of zero. For each unpaused paid Inspection Repository, multiply the Topic’s platform-funded estimate by its remaining scheduled Inspections before the UTC month ends. Sum those amounts and exclude customer-funded charges.

#### Scenario: One repository on a $250 budget pauses manual Inspections at 79 percent

- **GIVEN** a user on the Enterprise plan with a 25000 cent budget and one inspection Topic at the 5250 cent
  estimate, which will be scheduled on Monday December 7, 2026
- **WHEN** their cutoffs are read on December 3
- **THEN** the scheduled Inspection cents left are 5250, and the manual Inspections cutoff sits at 79 percent of the
  budget

#### Scenario: Once the scheduled Inspection is under way, the fixed share applies

- **GIVEN** that Topic's scheduled Inspection started on December 10 and is under way, with its `inspection`
  reservation open
- **WHEN** the user's cutoffs are read
- **THEN** the manual Inspections cutoff sits at 80 percent

#### Scenario: A manual Inspection pauses before the scheduled Inspection is skipped

- **GIVEN** a user on the Enterprise plan whose spend on December 3 is $197.50 of a $250 budget, with one inspection
  Topic at the 5250 cent estimate, which will be scheduled on December 10
- **WHEN** they start a manual Inspection
- **THEN** it is refused as paused, and the $52.50 left pays for the scheduled Inspection on December 10

#### Scenario: A paused Inspection Repository reserves nothing

- **GIVEN** a user on the Enterprise plan whose one Inspection Repository is paused with the reason `archived`
- **WHEN** their cutoffs are read
- **THEN** the scheduled Inspection cents left are zero, and the manual Inspections cutoff sits at 80 percent

#### Scenario: The spend meter reads the lowered share

- **GIVEN** a user on the Enterprise plan whose manual Inspections cutoff the reserve has lowered to 79 percent
- **WHEN** the spend meter reads the user's cutoffs
- **THEN** the cutoff is returned at 79 percent

#### Scenario: A share never goes below zero

- **GIVEN** a user on the Enterprise plan with a $20 budget override and one inspection Topic at the 2400 cent
  estimate that is in the reserve
- **WHEN** their cutoffs are read
- **THEN** the manual Inspections cutoff sits at 0 percent, and it is not negative

### Requirement: A paid monthly inspection Topic reserves one scheduled Inspection per UTC month

For a paid inspection Topic whose plan and inspection kind specify monthly frequency, the reserve's count for a Topic
SHALL be 1 if no scheduled Inspection of it that started this UTC month has succeeded or is under way and it will be
scheduled before the month ends, and 0 otherwise. So a Topic SHALL leave the reserve once its scheduled Inspection of
the month is under way or succeeded, and a failed one SHALL put it back. A Topic whose commit has not moved SHALL
stay in the reserve.

#### Scenario: A Topic whose commit has not moved stays in the reserve

- **GIVEN** a scheduled inspection Topic at the 2400 cent estimate, whose default branch is still at its last
  succeeded Inspection's commit SHA, so the sweep has started nothing for it this month
- **WHEN** its owner's cutoffs are read
- **THEN** the scheduled Inspection cents left are 2400, because the commit may move before the month ends

#### Scenario: A Topic reserves for one scheduled Inspection a month

- **GIVEN** a `performance` inspection Topic scheduled on the first Monday whose scheduled Inspection started on Monday
  December 7, 2026 and succeeded
- **WHEN** its owner's cutoffs are read on December 15
- **THEN** the scheduled Inspection cents left are zero, because a Topic of a monthly inspection kind is never
  scheduled a second time in one UTC month

#### Scenario: A scheduled Inspection under way is out of the reserve

- **GIVEN** an inspection Topic at the 2400 cent estimate whose scheduled Inspection started an hour ago and is under
  way
- **WHEN** its owner's cutoffs are read
- **THEN** the scheduled Inspection cents left are zero, and the Inspection's `inspection` reservation holds what it
  may still spend

#### Scenario: A failed scheduled Inspection puts its Topic back in the reserve

- **GIVEN** an inspection Topic at the 2400 cent estimate whose scheduled Inspection started and failed on Monday
  December 7, 2026, so the Topic is scheduled again on December 8
- **WHEN** its owner's cutoffs are read after the failure
- **THEN** the scheduled Inspection cents left are 2400, and they are zero once the retry is under way or has
  succeeded

#### Scenario: A retry that fails too takes the Topic out of the month's reserve

- **GIVEN** a `performance` inspection Topic scheduled on the first Monday whose scheduled Inspection failed on Monday
  December 7, 2026 and whose retry failed on December 8, so the Topic is next scheduled on Monday January 4, 2027
- **WHEN** its owner's cutoffs are read on December 9
- **THEN** the scheduled Inspection cents left are zero, because the Topic will not be scheduled before the month ends

#### Scenario: A manual Inspection moves the Topic out of the month's reserve

- **GIVEN** an inspection Topic whose December 7 moment started nothing because its commit had not moved, and a manual
  Inspection of it that started on December 20, so the Topic is next scheduled on Monday January 4, 2027
- **WHEN** its owner's cutoffs are read on December 21
- **THEN** the scheduled Inspection cents left are zero

### Requirement: The reserve for scheduled Inspections never holds back Scans

The scheduled Inspection cents left SHALL lower the manual Inspections cutoff alone. The spoken questions, Podcast
Episode, daily Scans, and manual Scans cutoffs SHALL read as they would with no inspection Topic, and no Scan SHALL be
refused or skipped to keep budget for a scheduled Inspection. If a user's Scans spend what a scheduled Inspection needs,
that Inspection SHALL be skipped by its start gate, as `repository-inspections` rules.

#### Scenario: A manual Scan inside the reserve starts

- **GIVEN** a user on the Enterprise plan whose spend this month is $205 of a $250 budget, with an inspection Topic at
  a $52.50 estimate that is still in the reserve
- **WHEN** they start a manual Scan
- **THEN** the Scan starts, because the manual Scans cutoff still sits at 90 percent

#### Scenario: The daily Scans cutoff ignores inspections

- **GIVEN** a user on the Enterprise plan with three daily Topics and one inspection Topic that will be scheduled
  before the month ends
- **WHEN** the daily Scans cutoff is read
- **THEN** it is one minus the cost of the daily Scans left over the budget, as it is with no inspection Topic

#### Scenario: Scans that spend the reserve cost the scheduled Inspection

- **GIVEN** a user on the Enterprise plan who has spent $210 of a $250 budget on Scans, with a scheduled inspection
  Topic at a $52.50 estimate whose default branch has moved
- **WHEN** the sweep starts scheduled Inspections
- **THEN** no Inspection starts, by the start gate that `repository-inspections` rules, and no Scan of the month was
  refused or skipped for the reserve

### Requirement: Estimates compare similar reads

Estimates SHALL account for full or incremental work, its reason, estimated provider cost, platform costs and payer. Include cached and uncached reads, accuracy, rechecks, fix guidance, scripts and media. Use up to three comparable successful observations by mode and selection size with measured defaults for missing data.

#### Scenario: Confirm a manual inspection

- **WHEN** an owner compares inspection options
- **THEN** show one estimated cost per available option and identify model costs paid with a connected key
- **AND** check reservations at start and explain any shortfall then

#### Scenario: First incremental read

- **WHEN** only full-read costs exist
- **THEN** use the measured incremental schedule for changed evidence, dependency allowance and outstanding issues

#### Scenario: Forced full read

- **WHEN** three recent incremental successes precede a Full re-read
- **THEN** use a comparable full-read estimate and show its separate cost before confirmation

### Requirement: Forecasts reflect active inspection frequency

For scheduled work the system SHALL protect only platform costs from manual platform spend. Count remaining active slots in the UTC month by plan and kind. Track customer model limits separately. Exclude paused repositories and avoid counting an active reservation twice.

#### Scenario: Weekly instead of monthly

- **WHEN** a plan change leaves three weekly slots this month
- **THEN** forecast three starts at their expected read modes

#### Scenario: Push schedule

- **WHEN** several deliveries merge into one eligible head
- **THEN** reserve once for the pending head and respect the owner’s monthly limit
