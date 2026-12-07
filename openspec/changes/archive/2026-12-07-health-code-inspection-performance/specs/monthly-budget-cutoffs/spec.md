# Spec Delta

## ADDED Requirements

### Requirement: Inspection cost counts toward every cutoff

Every cutoff check SHALL read the monthly spend sum that `subscription-billing` rules, which holds each Inspection's
cost in the month of the user it bills. That user is the Topic's owner, as `repository-inspections` rules. So an
Inspection's cost SHALL move its Topic owner's cutoffs, and never those of the member who started it.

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
- **THEN** the create is refused with a 402 as paused, and no Topic, Topic Repository, or `inspections` row is written

### Requirement: A manual start meets the spent budget check, then the cutoff, then the start gate

A manual or `creation` start SHALL be checked for a spent budget first, then the manual Inspections cutoff, then the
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

An inspection Topic's estimate SHALL be its kind's default for its measured size, times the mean of what each of up to
its last three succeeded Inspections cost, with its podcast episode and topic video, against the default for the size
that Inspection read, never under 500 cents. With no succeeded Inspection it SHALL be the default. A failed
Inspection's cost SHALL never count. The scheduled reserve, the start gate, and both dialogs SHALL read it.

#### Scenario: The last three succeeded Inspections set the estimate

- **GIVEN** an inspection Topic with four succeeded Inspections that each read the size it has now, whose latest three
  cost $22.10, $23.40, and $25.00 with their podcast episodes and topic videos, and whose oldest cost $30.00
- **WHEN** its inspection estimate is read
- **THEN** it is $23.50

#### Scenario: One succeeded Inspection sets the estimate

- **GIVEN** an inspection Topic whose one succeeded Inspection read the size it has now and cost $19.00 with its
  podcast episode and topic video
- **WHEN** its inspection estimate is read
- **THEN** it is $19.00

#### Scenario: A smaller pick scales the estimate down

- **GIVEN** an inspection Topic whose one succeeded Inspection read 6,000,000 bytes, a $76.00 default, and cost $38.00
- **WHEN** its pick drops to 3,000,000 bytes, a $40.00 default
- **THEN** its inspection estimate is $20.00, half the new default as the last one cost half of its own

#### Scenario: A low mean is held at 500 cents

- **GIVEN** an inspection Topic whose last three succeeded Inspections read the size it has now and cost $3.00, $4.00,
  and $5.00 with their podcast episodes and topic videos
- **WHEN** its inspection estimate is read
- **THEN** it is 500 cents, not the $4.00 mean

#### Scenario: A failed Inspection is left out

- **GIVEN** an inspection Topic whose latest Inspection failed after $9 of model calls
- **WHEN** its inspection estimate is read
- **THEN** the $9 is not in the mean

### Requirement: A Topic with no succeeded Inspection is estimated from its measured size

An inspection kind's default estimate SHALL come from the size last measured, the Topic Repository's
`inspectable_bytes`: for `performance`, 400 cents and 1,200 cents a megabyte of 1,000,000 bytes, rounded up to a cent
and never under 500 cents. A preview SHALL compute the same default from the size it measured of what is picked.

#### Scenario: A new Topic's estimate comes from its size

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection, whose Topic Repository's `inspectable_bytes`
  is 2,900,000
- **WHEN** its inspection estimate is read
- **THEN** it is 3880 cents

#### Scenario: CarlNotes's first estimate

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection, whose Topic Repository's `inspectable_bytes`
  is 14,800,000
- **WHEN** its inspection estimate is read
- **THEN** it is 18,160 cents

#### Scenario: A small repository's estimate is held at 500 cents

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection, whose Topic Repository's `inspectable_bytes`
  is 50,000
- **WHEN** its inspection estimate is read
- **THEN** it is 500 cents, not 460

#### Scenario: A small pick's estimate follows its size

- **GIVEN** a `performance` inspection Topic with no succeeded Inspection
- **WHEN** its pick grows from 100,000 bytes to 200,000
- **THEN** its inspection estimate grows from 520 cents to 640

### Requirement: Scheduled Inspections reserve their cost from manual Inspections

The manual Inspections share SHALL be the lower of the plan's fixed share and one minus the scheduled Inspection cents
left over the monthly budget, never below zero. Those cents SHALL be the sum, over the
user's inspection Topics whose Topic Repository is not paused, of each Topic's inspection estimate times the count of
scheduled Inspections its schedule still holds before the UTC month ends. Every cutoff read SHALL
return the lowered share.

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

#### Scenario: A paused Topic Repository reserves nothing

- **GIVEN** a user on the Enterprise plan whose one Topic Repository is paused with the reason `archived`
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

### Requirement: A Topic of a monthly inspection kind is in the reserve for one scheduled Inspection a UTC month

For an inspection kind whose `frequencyDays` is 28 or more, which `performance` is, the reserve's count for a Topic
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

## MODIFIED Requirements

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
