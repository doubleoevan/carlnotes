# monthly-budget-cutoffs Specification

## Purpose
TBD - created by archiving change talk-from-the-podcast-player. Update Purpose after archive.

## Requirements

### Requirement: Each plan stops kinds of spend at shares of the monthly budget
Each plan SHALL set a monthly budget cutoff for each kind of spend it stops before the budget runs out, as a share of
the user's monthly budget, so the daily Scans the plan allows are paid for last:

| Cutoff | Free | Plus | Premium |
| --- | --- | --- | --- |
| Spoken questions | 15% | 40% | 50% |
| Full Podcast Episodes, which turn short | none | 60% | 70% |
| Podcast Episodes | 20% | 75% | 85% |
| Daily Scans, which turn weekly | moves | moves | moves |
| Manual Scans | 90% | 90% | 90% |

A cutoff SHALL be passed once the month's spend is at or past its share of the budget. Every check SHALL read the same
monthly spend sum that the spend meter and every other budget check read. That sum SHALL include the user's own rows in
the `spends` table, and SHALL never include a row with no user, which is the platform's. An admin with no budget
override SHALL have no cutoffs. An admin with an override SHALL have the cutoffs of their plan, since the override is a
deliberate limit.

The owner's Podcast Episode spend SHALL include each new film charge once in the UTC month it was incurred. Film costs accumulated before release SHALL count once in the film's creation month.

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

### Requirement: Spoken questions pause at the spoken questions cutoff
Past the spoken questions cutoff, the transcription route SHALL reject a recording with a 402 and the error `spoken
questions paused` before it transcodes or transcribes anything. A signed-in user SHALL be able to read the status of
their spoken questions at `GET /api/chat/spoken-questions`: `budget` once the monthly budget is spent, checked first
since a spent budget is always past the cutoff, `paused` past the spoken questions cutoff, and `allowed` otherwise.
Every mic, in Coffee Talk, a team's chat room, and the podcast player, SHALL read it when tapped, before it asks for
the microphone, while the recorder loads beside the read. A mic that listen mode reopens after Carl's spoken answer
SHALL start recording at once and read the status beside the recording, and on `budget` or `paused` it SHALL cancel
the recording before anything is sent. A read that fails counts as allowed, and the transcription's own check still
applies. A mic SHALL send nothing on `budget` or `paused`.
On `budget` it SHALL show the chat's spent budget rejection, and a podcast mic whose own check already toasted the spent
budget SHALL show nothing more. On `paused`, a mic SHALL act as follows. On the free and plus plans it SHALL open the
plans page, which toasts "Upgrade to speak with Carl" for a chat mic and "Upgrade to speak with Carl and Vienna" for the
podcast player's mic. On premium, which has no plan above it, it SHALL toast "Speak with Carl again on the 1st." or
"Speak with Carl and Vienna again on the 1st." and stay on the page. A transcription rejected by the cutoff SHALL do the
same. Typed questions and the play button on an answer SHALL keep working until the budget is spent.

#### Scenario: A paused chat mic opens the plans page
- **GIVEN** a plus user whose spend is past 40 percent of their budget
- **WHEN** they tap the Coffee Talk mic
- **THEN** no microphone is asked for, and the plans page opens with the toast "Upgrade to speak with Carl"

#### Scenario: A premium user's paused podcast mic stays on the page
- **GIVEN** a premium user whose spend is past 50 percent of their budget
- **WHEN** they tap the podcast player's mic
- **THEN** no microphone is asked for, and the toast "Speak with Carl and Vienna again on the 1st." shows

#### Scenario: A reopened mic past the cutoff cancels its recording
- **GIVEN** a plus user in listen mode whose spend passes 40 percent of their budget during Carl's spoken answer
- **WHEN** listen mode reopens the mic after the answer
- **THEN** the recording is cancelled, nothing is transcribed, and the plans page opens with the toast "Upgrade to
  speak with Carl"

#### Scenario: A typed question past the spoken questions cutoff is answered
- **GIVEN** a plus user whose spend is past 40 percent of their budget and under 100 percent
- **WHEN** they type a question in Coffee Talk
- **THEN** Carl answers it

### Requirement: Podcast Episodes go short, then pause, at their cutoffs
Past the full Podcast Episodes cutoff, a Topic on a paid plan SHALL record short Podcast Episodes, which replace the
Topic's earlier short ones and never its full ones. Past the Podcast Episodes cutoff, no Podcast Episode SHALL be
recorded for the billed user until the next month. Scans SHALL keep running. A recorded Podcast Episode SHALL get its
whole film, whatever its owner's monthly spend.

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
every row on one page. It SHALL have a row for each cutoff in the order the plans stop them and a last row for the spent
fund at 100 percent, and a column for each plan. Each cell SHALL read the plan's share from the plan config, "Always
short" for full Podcast Episodes on the free plan, and "Moves each day" for daily Scans. The docs page on plans and
limits SHALL keep the same table in its markdown, so the docs search reads its numbers, and a test SHALL fail if the
two tables differ in any cell.

#### Scenario: A changed share fails the docs check
- **GIVEN** a plan's Podcast Episodes share changed in the plan config
- **WHEN** the tests run before the docs table is updated
- **THEN** the docs table test fails and names the cell that differs

#### Scenario: The table needs no pagination
- **WHEN** a visitor opens the plans page on a phone
- **THEN** every row of the feature windows table shows, and the plan columns scroll beside the frozen first column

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
