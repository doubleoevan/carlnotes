# admin-console Specification

## Purpose
TBD - created by archiving change add-authz-plans-billing. Update Purpose after archive.

## Requirements

### Requirement: The admin console is an admin-only route
An admin console route SHALL render a users table and a totals summary, authorized through `isAllowed(user, "admin:console")`. A non-admin SHALL be rejected the route and its data.

#### Scenario: An admin opens the console
- **WHEN** an admin navigates to the console route
- **THEN** the users table and totals summary render

#### Scenario: A non-admin is rejected
- **WHEN** a non-admin requests the console route or its api
- **THEN** the request is rejected through the gate

### Requirement: The users table shows each user's standing and cost against budget
Each row SHALL show email, role, current plan, signup date, topic count, attributed storage, and month-to-date variable cost shown against that user's effective budget, so an outlier is visible at a glance.

#### Scenario: A row renders the columns
- **WHEN** the console loads
- **THEN** each user row shows email, role, current plan, signup date, topic count, attributed storage, and month-to-date variable cost

#### Scenario: Cost shows against the effective budget
- **WHEN** a user's month-to-date variable cost is rendered
- **THEN** it is shown against their effective budget (the override when set, else the plan backstop)

### Requirement: A user's topic count opens their topics

The topic count in each row SHALL open that user's owned Topics beneath it, in the same table the Activity page renders
for a user's own Topics, so the console answers "what is this person actually running" without a second screen to build
or maintain. The count SHALL carry a marker showing whether the row is open, and a user with no Topics SHALL not be
openable.

The Topics SHALL be read when the row is first opened rather than with the console, since a console listing every user
would otherwise load every user's Topics to show none of them.

They SHALL be read through the same loader the owner's own Activity page uses, so an admin sees what that user sees and
there is no second query to drift from the first. The one difference SHALL be an Inspection that the admin can't open:
its row SHALL leave out the latest podcast episode.

The email preference SHALL render read-only. It is the owner's to receive, and an admin turning it off for them is not
an admin's call.

A Topic that is not public SHALL warn before it is opened, naming the visibility its owner chose. The link SHALL still
work — an admin may open any Topic that runs Scans — but a private Topic should say so rather than read like any other
row. The admin role SHALL open no Inspection.

#### Scenario: A count opens the user's topics

- **WHEN** an admin activates a user's topic count
- **THEN** that user's Topics render beneath the row with their brews, followers, dates, visibility, and cost, and the
  marker shows the row is open

#### Scenario: A user with no topics cannot be opened

- **WHEN** a user's topic count is zero
- **THEN** the count is not activatable

#### Scenario: The email preference is read-only

- **WHEN** an admin views another user's Topics in the console
- **THEN** each Topic's email preference is visible and cannot be changed

#### Scenario: A private topic warns before it opens

- **WHEN** an admin points at a Topic whose visibility is private or invite
- **THEN** the link says so, and it still opens

#### Scenario: Topics load on demand

- **WHEN** the console first renders
- **THEN** no user's Topics have been read, and the first read happens when a count is opened

#### Scenario: The row of a closed Inspection

- **WHEN** an admin opens the Topics or the Activity of a person who owns an Inspection that the admin can't open
- **THEN** its row shows the name, dates, visibility and cost, and no podcast episode

### Requirement: Attributed storage is a labelled attribution, not a chargeback
Attributed storage SHALL sum the bytes the user's Topics hold — resource content byte counts plus attachment byte counts plus embedding width times row count — and SHALL be labelled "Storage", never storage cost, because Resources are global and deduplicated across users, so the figure is an attribution for spotting heavy accounts, not a chargeback.

#### Scenario: Attributed storage sums the three byte sources
- **WHEN** a user's attributed storage is computed
- **THEN** it equals resource content bytes plus attachment bytes plus embedding width times embedded-row count across the user's Topics

#### Scenario: It is labelled Storage
- **WHEN** the figure renders
- **THEN** it is labelled "Storage", never "storage cost"

### Requirement: Month-to-date variable cost is observed from the Scan budget
Month-to-date variable cost SHALL be observed, never estimated. A user row's cost SHALL be the live spend of the user's
key at the LiteLLM proxy, read in one request a page, and SHALL be unknown if that read fails or lists no such key. The
cost sort and the cost total SHALL use the month's recorded spend. The cost SHALL be described as covering only what
flows through the budget (models, Firecrawl, and, once ingestion tracking lands, Exa and the paid sources), and SHALL be
labelled "Cost this month", never presented as the user's full cost to serve.

#### Scenario: Cost matches the budget spend
- **WHEN** a user's month-to-date variable cost is rendered
- **THEN** it equals the live spend of the user's key at the proxy, labelled "Cost this month"

#### Scenario: The proxy cannot be read
- **WHEN** the proxy does not answer a page's spend read
- **THEN** each row of the page shows its cost as unknown, and the rows still sort by the month's recorded spend

### Requirement: The totals summary reports storage, cost, revenue, and contribution
The totals summary SHALL show total attributed storage, total month-to-date variable cost, total net revenue pulled from Stripe (the reporting / balance figure that already nets refunds, proration, and fees, not a naive sum of subscription prices), and a contribution figure computed on the page as net revenue minus total tracked variable cost. Contribution SHALL be labelled contribution, not profit, because the tracked cost omits fixed infrastructure and Stripe fees; an optional flat monthly fixed-cost constant MAY be subtracted to bring it closer to the true bottom line.

#### Scenario: Contribution is net revenue minus tracked variable cost
- **WHEN** the totals summary renders
- **THEN** contribution equals Stripe net revenue minus total tracked variable cost, less the optional fixed-cost constant when configured

#### Scenario: Contribution is labelled, not profit
- **WHEN** the contribution figure renders
- **THEN** it is labelled "contribution", never "profit", and net revenue is the Stripe reporting figure rather than a sum of list prices

### Requirement: Admins change role and set budget overrides through the gate
An admin SHALL change a user's role and set a per-user budget override inline, and both writes SHALL go through `isAllowed`. A budget override SHALL take precedence over the plan's monthly backstop in both directions — raising it for a trusted user or lowering it for an abusive one — and a null override SHALL mean the plan value applies. Setting or clearing an override SHALL resize that user's LiteLLM key budget to the resulting effective budget.

#### Scenario: An override raises a trusted user's budget
- **WHEN** an admin sets a budget override above the user's plan backstop
- **THEN** the override becomes the effective budget and the user's key budget is resized up

#### Scenario: An override lowers an abusive user's budget
- **WHEN** an admin sets a budget override below the user's plan backstop
- **THEN** the override becomes the effective budget and the user's key budget is resized down

#### Scenario: A null override falls back to the plan value
- **WHEN** an admin clears a user's budget override
- **THEN** the plan's monthly backstop becomes the effective budget again

### Requirement: An admin cannot remove their own admin role
The system SHALL refuse to remove an admin's own admin role, so the platform can never be locked out of its last admin. Other role changes SHALL be permitted through the gate.

#### Scenario: An admin cannot demote themselves
- **WHEN** an admin attempts to change their own role away from admin
- **THEN** the change is rejected and their role stays admin

#### Scenario: An admin can change another user's role
- **WHEN** an admin changes a different user's role
- **THEN** the change is applied through the gate

### Requirement: The users table closes an account

Each row of the users table SHALL offer a control that closes that account, gated by `admin:deleteUser` and confirming first. The confirmation SHALL name the account and say what closing it takes with it, including that its Stripe subscription is cancelled and that it cannot be undone.

The control SHALL be absent from the signed-in admin's own row, since an admin closes their own account from the account page. The console SHALL reload after a close, so the closed account's row goes with it.

A close that fails SHALL say so and leave the table as it was.

#### Scenario: An admin closes an account from the table

- **WHEN** an admin confirms the close on another user's row
- **THEN** the account is closed and the console reloads without that row

#### Scenario: An admin's own row offers no close

- **WHEN** an admin views the users table
- **THEN** their own row carries no close control

#### Scenario: A failed close is reported

- **WHEN** closing an account fails
- **THEN** the admin is told it failed and the table is unchanged

### Requirement: A user row links into that user's own pages

In the admin users table, the username and avatar SHALL open that user's profile, the email SHALL open their Activity page, tooltip `<username>'s activity`, and the cost against the budget SHALL open their Account page, tooltip `<username>'s account`. The plan cell is the admin plan change select, not a link.

The api SHALL serve another user's activity and billing state to an admin who names them by id, behind the same gate as the console, answering forbidden to anyone else and not-found for an id matching nobody.

The budget override input SHALL be four digits wide, since an override is a small whole-dollar figure.

#### Scenario: The username opens the user's activity

- **WHEN** an admin clicks a row's email
- **THEN** that user's Activity page opens, read-only, with their identity row under the heading

#### Scenario: The email and plan open the user's account

- **WHEN** an admin clicks a row's cost against the budget
- **THEN** that user's Account page opens, read-only and without the settings

#### Scenario: A non-admin cannot read another user's activity

- **WHEN** a signed-in non-admin requests activity or billing state naming another user
- **THEN** the api answers forbidden

### Requirement: A topic's follower count opens its followers

In the console's topics subtable, a Topic's follower count SHALL open that Topic's followers beneath its row. Each
follower's row SHALL show, in the users table's order, their avatar and username linking to their profile, their email
linking to their activity page and their plan linking to their account page as the users table links them, their signup
date, and last login, then when they followed, whether the Topic's emails reach them, how many of the Topic's emails
they received, and when it last emailed them. The followers SHALL be the people the count counts: active subscriptions,
never the owner's own. They SHALL be read when the count is opened, through a route only an admin may call. The table
SHALL sort by any of its columns in either direction, newest follow first by default, and SHALL jump to any page, which
the route reads by page number, at most 100 followers a page. The route SHALL count the emails of the page's followers
alone, unless the sort is by Emailed or Last email, which reads them for every follower. The totals across every
follower SHALL come from one aggregate read with the default order's first page, once when the table opens. A Topic row
SHALL show one subtable at a time, its scan costs or its followers. The owner's own topics table SHALL keep a plain
follower count.

#### Scenario: A follower count opens the followers

- **WHEN** an admin activates a Topic's follower count in the console
- **THEN** a table of that Topic's followers renders beneath the row, and the count's marker shows it is open

#### Scenario: A follower's row counts the emails they received

- **GIVEN** a follower the Topic has emailed three times
- **WHEN** an admin opens the Topic's followers
- **THEN** that follower's row reads 3 under Emailed, and the date of the third under Last email

#### Scenario: The list matches the count

- **GIVEN** a Topic whose owner follows it, with two active followers and one who unfollowed
- **WHEN** an admin opens its followers
- **THEN** the count reads 2 and the table lists those two followers

#### Scenario: Followers load on demand

- **WHEN** the console opens a topics subtable
- **THEN** no follower has been read, and the first read happens when a follower count is opened

#### Scenario: A topic with no followers cannot be opened

- **WHEN** a Topic's follower count is zero
- **THEN** the count button is disabled

#### Scenario: Only an admin reads followers

- **WHEN** a signed-out visitor or a user who is not an admin calls the subscribers route
- **THEN** the visitor gets 401, the user gets 403, and no subscriber is read

#### Scenario: The owner's own table keeps a plain count

- **WHEN** a user views their own topics on their profile
- **THEN** the follower count is plain text that opens nothing

#### Scenario: The pages return every follower once, newest first

- **GIVEN** a Topic with 23 followers, four of them followed at the same moment across a page boundary
- **WHEN** an admin reads the five pages of five by page number, in any order
- **THEN** the pages hold every follower once, newest first, and only the first page holds the totals

#### Scenario: A sort by a column other than the emails reads no follower's emails

- **WHEN** an admin sorts a Topic's followers by username
- **THEN** the page read leaves the emails out, the emails are counted for the page's followers alone, and no totals
  are read again

#### Scenario: A sort by the emails reads every follower's emails

- **WHEN** an admin sorts a Topic's followers by Emailed
- **THEN** the page read orders every follower by the emails the Topic sent them

### Requirement: The console shows the free-plan spend against the daily spend cutoffs

The console SHALL show today's free-plan spend, titled the free plan budget, on a meter with a circle at each daily
spend cutoff as typed, which follows its field and slider before a save and fades once passed. Under it a list SHALL
show what each cutoff stops in the order of their defaults, each with its field, and strike a passed cutoff's line
through. It SHALL read the settings fresh and not through the cache.

#### Scenario: A passed cutoff is marked

- **GIVEN** a free-plan spend of 72 dollars and the default cutoffs
- **WHEN** an admin opens the console
- **THEN** it shows 72 dollars, the podcast episodes cutoff of 65 dollars as passed, and the scheduled scans cutoff of
  100 dollars as not passed

#### Scenario: A non-admin cannot read the cutoffs

- **WHEN** a non-admin requests the console's api
- **THEN** the request is rejected through the gate, and no spend or setting is returned

### Requirement: The console counts down to the daily cutoffs' reset

The spend controls SHALL sit in a collapsible Limits section with the count of its cutoffs, limit, alert, and
permission. A clock at its top center SHALL show the time left until the daily spend cutoffs reset at midnight UTC, on a
ring whose arc is the share of the day left.

#### Scenario: The clock counts down to midnight UTC

- **GIVEN** the time is 12:00 UTC
- **WHEN** an admin opens the console
- **THEN** the Limits section's clock shows 12 hours until the cutoffs reset with half its ring left

### Requirement: The console estimates the month's free-plan spend

Titled "Estimated monthly spend if free users use their whole budget", a table SHALL show for 10, 100, 1000, and 10000
signups a day and the past days' daily signup average the worst case in whole dollars of every free user who is not an
admin and each signup before the next UTC month spending their whole monthly budget, with the spend per day over the
days left. Each SHALL be limited to the highest cutoff as typed for each day left, with the month without cutoffs
beside it.

#### Scenario: The estimated monthly spend in November

- **GIVEN** 12 free users with 45 dollars of monthly budgets, 60 signups in the past 30 days, and the time is 12:00 UTC
  on November 11
- **WHEN** an admin opens the console
- **THEN** the estimated monthly spend's table marks 2 signups a day over the past 30 days at 123 dollars and 6 dollars
  per day, and shows 435 dollars and 22 dollars per day at 10 signups a day

#### Scenario: The highest cutoff limits the monthly spend

- **GIVEN** 12 free users with 45 dollars of monthly budgets, the default cutoffs, and the time is 12:00 UTC on November
  11
- **WHEN** an admin opens the console
- **THEN** the estimated monthly spend's row of 1000 signups a day shows 2925 dollars and 150 dollars per day with 39045
  dollars without cutoffs, and the most this month is 2925 dollars at 150 dollars a day

### Requirement: The estimate reads a chosen number of past days

The estimate's past days row SHALL show the daily signup average to one decimal, marked with how many past days it
reads. A slider under the table SHALL pick from 1 to 30 past days, 30 at first, and the table SHALL follow it from the
signups of each of the past 30 days read once with the console. Above the slider the most this month SHALL show the
highest cutoff for each day left, noting that first scans and a Topic's first podcast episode can still add to it.

#### Scenario: The slider reads fewer past days

- **GIVEN** 4 signups today and none in the 29 days before
- **WHEN** an admin moves the past days slider to 2
- **THEN** the estimated monthly spend's table marks 2 signups a day over the past 2 days, and the console sends no
  request

### Requirement: The console shows how long after midnight UTC each cutoff is passed

A table titled "Time from midnight UTC to each cutoff" SHALL show for the same rates how long after midnight UTC, as in
"4h 55m", an even day of each rate's spend per day passes each cutoff as typed, or Not reached. Its columns SHALL be
"Podcast episodes after first skipped", "Scheduled scans stop", and "Chat stops". Under it the sliders "Skip podcast
episodes after first at", "Stop scheduled scans at", and "Stop chat at" SHALL set each cutoff in whole dollars and
follow its field.

#### Scenario: The table shows when each cutoff is passed

- **GIVEN** 12 free users with 45 dollars of monthly budgets, the default cutoffs, and the time is 12:00 UTC on November
  11
- **WHEN** an admin opens the console
- **THEN** the cutoff table's row of 1000 signups a day shows the podcast episodes cutoff passed after 46m, the
  scheduled scans cutoff after 1h 11m, and the chat cutoff after 1h 47m, its row of 10 signups a day shows Not reached
  for each, and each cutoff's slider ends at 2003 dollars

#### Scenario: A cutoff slider moves the table before a save

- **GIVEN** 12 free users with 45 dollars of monthly budgets, the default cutoffs, and the time is 12:00 UTC on November
  11
- **WHEN** an admin moves the "Skip podcast episodes after first at" slider to 1500 dollars
- **THEN** the podcast episodes cutoff's field shows 1500, the cutoff table's row of 1000 signups a day shows that
  cutoff passed after 17h 58m, and the console sends no request

### Requirement: The console shows the first scan limit, the signup alert, and the permission

Each in its own row the console SHALL show the Waiting Scans on a ring against the first Scan dispatch limit, titled
the first scan limit, and the past hour's signups on a ring against the signup alert threshold, titled the hourly
signup alert, each ring at the left with its title and field beside it. A switch SHALL show the permission that allows
unverified email sign-ups to scan. A divider SHALL separate the cutoffs, each limit, and the permission.

#### Scenario: The waiting count matches the Waiting Scans

- **GIVEN** 9 Waiting Scans and a first Scan dispatch limit of 5
- **WHEN** an admin opens the console
- **THEN** it shows a limit of 5 and 9 Scans waiting

#### Scenario: The signups meter shows the past hour

- **GIVEN** 64 accounts created in the past hour and the default signup alert threshold
- **WHEN** an admin opens the console
- **THEN** it shows 64 signups against a threshold of 50

#### Scenario: Turning the permission off holds unverified sign-ups

- **GIVEN** the unverified accounts switch is off
- **WHEN** an admin turns off the permission that allows unverified email sign-ups to scan
- **THEN** the unverified accounts switch is saved as on

### Requirement: Admins save and clear the spend control overrides through the gate

An admin SHALL save an override for each cutoff, the first Scan dispatch limit, and the signup alert threshold, and turn
the unverified accounts switch on or off, through `isAllowed(user, "admin:console")`. Each field SHALL show an override
as its value and the default as its placeholder, and an empty value SHALL clear that override. Saving SHALL drop the
cached settings and cutoff state, and record who saved it and when.

#### Scenario: An admin overrides a cutoff

- **WHEN** an admin types a podcast episodes cutoff of 40 dollars and presses Save daily cutoffs
- **THEN** the cutoff's field shows 40 dollars as its value, and the next read of the cutoff state uses 40 dollars

#### Scenario: An admin clears an override

- **GIVEN** an overridden signup alert threshold of 200
- **WHEN** the admin empties the field and leaves it
- **THEN** the field is empty and shows the default threshold as its placeholder

#### Scenario: An invalid value is rejected

- **WHEN** an admin saves a cutoff of zero or less, a negative dispatch limit, or a signup alert threshold below one
- **THEN** the save is rejected with a validation error, and the stored overrides are unchanged

#### Scenario: A non-admin cannot save an override

- **WHEN** a non-admin posts an override
- **THEN** the request is rejected through the gate, and nothing is saved

### Requirement: The daily cutoffs save together

The cutoffs SHALL save together from a Save daily cutoffs button, which stays off until a cutoff changes. A Reset
button SHALL put back their saved values, and a Defaults button after it, off while every cutoff reads its default,
SHALL empty every cutoff's field, each without a request. Each other setting SHALL save when its field loses focus, and
the switch when it is flipped, each with the saved cutoffs and never a typed one.

#### Scenario: Reset puts back the saved cutoffs

- **GIVEN** a typed podcast episodes cutoff of 40 dollars that is not saved
- **WHEN** the admin presses Reset
- **THEN** the cutoff's field shows its saved value, Save daily cutoffs is off, and the console sends no request

#### Scenario: Defaults empties the cutoffs

- **GIVEN** a saved scheduled scans cutoff of 80 dollars
- **WHEN** the admin presses Defaults and then Save daily cutoffs
- **THEN** every cutoff's field shows its default as its placeholder, Defaults is off, and the save sends each cutoff as
  null

#### Scenario: A setting saved on its own keeps the saved cutoffs

- **GIVEN** a typed podcast episodes cutoff of 40 dollars that is not saved
- **WHEN** the admin types a first scan limit of 3 and leaves its field
- **THEN** the first scan limit is saved as 3 and the podcast episodes cutoff keeps its saved value

### Requirement: The Limits section holds the pauses, the featured-only home, and the image limit

The Limits section SHALL show a switch that pauses new podcast episodes, a switch that pauses new films, a switch
that limits the home to its featured items, and a field for the generated chapter image limit with its default as its
placeholder. An admin SHALL save each through `isAllowed(user, "admin:console")`, a switch as it is flipped and the
field as it loses focus, and a save SHALL drop the cached settings. Each switch SHALL show off, and the field empty,
until an admin changes it.

#### Scenario: An admin pauses new films

- **WHEN** an admin flips the switch that pauses new films
- **THEN** the pause is saved as on with who saved it and when, and the cached settings are dropped

#### Scenario: An admin overrides the image limit

- **GIVEN** a default generated chapter image limit of 40
- **WHEN** an admin types 10 in the field and leaves it
- **THEN** the field shows 10 as its value, and emptying it later shows 40 as its placeholder

#### Scenario: An invalid image limit is rejected

- **WHEN** an admin saves a generated chapter image limit below zero
- **THEN** the save is rejected with a validation error, and the stored settings are unchanged

#### Scenario: A non-admin cannot flip a switch

- **WHEN** a non-admin posts a pause
- **THEN** the request is rejected through the gate, and nothing is saved

### Requirement: Admins set a user's plan from the users table

The users table's plan cell SHALL be a select of free, plus, premium, and enterprise, each option shown by its plan
name, like the role's. Picking a plan SHALL set it through the gate at once, with no dialog, and SHALL show a toast
naming the user's new plan.

#### Scenario: An admin sets a plan

- **WHEN** an admin picks premium for a user
- **THEN** the row shows premium and a toast says the user is now on premium

#### Scenario: A billed user shows an error

- **WHEN** an admin picks a plan for a user with an active Stripe subscription
- **THEN** the api responds 409, an error toast shows its reason, and the plan is unchanged

#### Scenario: An admin sets the Enterprise plan

- **GIVEN** a user on the free plan with no active Stripe subscription
- **WHEN** an admin picks Enterprise for the user
- **THEN** the user's plan is `enterprise`, the row shows Enterprise, and a toast says the user is now on the Enterprise
  plan

#### Scenario: The select lists the four plans by name

- **WHEN** an admin opens a user's plan select
- **THEN** its options read Free, Plus, Premium, and Enterprise in that order, and none shows the key `enterprise`

### Requirement: Each saved row change shows a toast

A role change and a budget override in the admin users table SHALL each show a toast once they save, and an error
toast if they fail.

#### Scenario: A role change shows a toast

- **WHEN** an admin makes a user an admin from the role select
- **THEN** a toast says the user is now an admin

#### Scenario: A budget override shows a toast

- **WHEN** an admin saves a budget override
- **THEN** a toast says the user's budget is saved

### Requirement: Inspection cost counts in the cost this month

The total month-to-date variable cost of the totals summary SHALL include the cost of each Inspection recorded this
UTC month. Each SHALL count once, in the cost this month of the user it bills, who is the Topic's owner as
`repository-inspections` rules, whoever started it. A Fix Prompt costs nothing and SHALL add nothing. The cost of an
Inspection whose Topic was deleted SHALL stay in that total and in the owner's cost.

#### Scenario: An Inspection counts in the owner's cost

- **GIVEN** a user on the Enterprise plan whose only spend this UTC month is one Inspection of 2300 cents that a member
  of the Topic's owning Team started, and whose members read four Fix Prompts
- **WHEN** an admin opens the console
- **THEN** the owner's row shows 23 dollars of cost this month and the member's row shows none of it
- **AND** the total month-to-date variable cost and the contribution each count the 2300 cents once

#### Scenario: A deleted Topic's Inspection keeps its cost

- **GIVEN** a user whose inspection Topic had one Inspection of 2300 cents this UTC month and who then deleted the
  Topic
- **WHEN** an admin opens the console
- **THEN** the user's row and the total month-to-date variable cost still count the 2300 cents

### Requirement: The console has an Inspections section with a row for each inspection kind and UTC week

The console SHALL show an Inspections section with a table of one row for each inspection kind and UTC week, for the
latest 12 UTC weeks, the current week included. A UTC week SHALL start on Monday at 00:00 UTC. Each row SHALL show its
week, its inspection kind, the Inspections started, their cost, the false positive share, and the confirmed fixed
share. Each row SHALL also expose the means and sample counts of its stage and source measurements in the existing weekly details. The section's read SHALL go through `isAllowed(user, "admin:console")`.

#### Scenario: One inspection kind shows twelve rows

- **GIVEN** the inspection kinds are `performance` alone and the time is 12:00 UTC on Thursday 2026-12-03
- **WHEN** an admin opens the Inspections section
- **THEN** the table holds 12 rows for `performance`, from the week of 2026-11-30 back to the week of 2026-09-14

#### Scenario: A week with no Inspection still has its row

- **GIVEN** no Inspection started in the week of 2026-11-09
- **WHEN** an admin opens the Inspections section
- **THEN** that week's row shows 0 Inspections started, a cost of 0 dollars, and no share in either share column

#### Scenario: A non-admin cannot read the section

- **WHEN** a visitor or a user who is not an admin requests the Inspections section's data
- **THEN** the visitor gets 401, the user gets 403, and no Inspection, cost, or Inspection Finding Event is read

### Requirement: A week's row counts the Inspections started and their cost

A row's Inspections started SHALL count the Inspections of its inspection kind that started in its UTC week, whatever
started them and whatever their status. A row's cost SHALL be the cost of those Inspections, shown in dollars. A
scheduled check that wrote no Inspection row SHALL count nowhere. An Inspection whose Topic was deleted SHALL still
count. A Fix Prompt SHALL add nothing, because it costs nothing.

#### Scenario: Two Inspections in one week

- **GIVEN** two `performance` Inspections that started in the week of 2026-11-30 and cost 2100 and 2300 cents
- **WHEN** an admin opens the Inspections section
- **THEN** the row for `performance` and the week of 2026-11-30 shows 2 Inspections started and a cost of 44 dollars

#### Scenario: A failed Inspection counts as started

- **GIVEN** an Inspection that started in a week and failed after it recorded 900 cents
- **WHEN** an admin opens the Inspections section
- **THEN** that week's row counts it among the Inspections started and its 900 cents in the cost

#### Scenario: An Inspection that failed at its pin counts as started with no cost

- **GIVEN** an Inspection whose pin found the repository archived, so it ended `failed` with nothing spent
- **WHEN** an admin opens the Inspections section
- **THEN** its week's row counts it among the Inspections started and adds nothing to the cost

#### Scenario: A scheduled check that started nothing is not counted

- **GIVEN** a scheduled inspection Topic whose default branch commit has not changed, so the sweep wrote no
  Inspection row
- **WHEN** an admin opens the Inspections section
- **THEN** no row counts an Inspection or a cost for that check

#### Scenario: A Fix Prompt adds no cost

- **GIVEN** a week in which members read twelve Fix Prompts and no Inspection started
- **WHEN** an admin opens the Inspections section
- **THEN** that week's row shows a cost of 0 dollars

#### Scenario: A deleted Topic's Inspection stays in its week

- **GIVEN** an Inspection of 2300 cents that started in the week of 2026-11-16, and its Topic deleted a week later
- **WHEN** an admin opens the Inspections section
- **THEN** the row for the week of 2026-11-16 still counts the Inspection and its 2300 cents

#### Scenario: The podcast episode's cost is not in the row

- **GIVEN** an Inspection that cost 2100 cents, whose podcast episode and topic video cost 240 cents on their own
  rows
- **WHEN** an admin opens the Inspections section
- **THEN** the Inspection adds 21 dollars to its week's cost, and the 240 cents count as Podcast Episode cost

### Requirement: The false positive share counts by the week an Inspection Finding was first reported

A row's false positive share SHALL be, of the Inspection Findings of its inspection kind first reported in its UTC
week, the share whose current status is `dismissed` with the dismissal reason `falsePositive`, whatever week the
dismissal fell in. It SHALL be a number from 0 to 1, shown as a whole percent. The week SHALL be read from the
finding's first `reported` Inspection Finding Event. A finding restored after its dismissal SHALL not count as
dismissed.

#### Scenario: Two of ten findings were false positives

- **GIVEN** ten Inspection Findings first reported in the week of 2026-11-16, of which two were later dismissed as
  `falsePositive` and one as `wontFix`
- **WHEN** an admin opens the Inspections section
- **THEN** the row for the week of 2026-11-16 shows a false positive share of 20%

#### Scenario: A later dismissal counts in the week of the first report

- **GIVEN** an Inspection Finding first reported in the week of 2026-11-16 and dismissed as `falsePositive` in the
  week of 2026-11-30
- **WHEN** an admin opens the Inspections section
- **THEN** the dismissal raises the share of the week of 2026-11-16 and changes nothing in the week of 2026-11-30

#### Scenario: A reopened finding is not reported again

- **GIVEN** an Inspection Finding first reported in the week of 2026-10-19 and reopened by an Inspection in the week
  of 2026-11-23
- **WHEN** an admin opens the Inspections section
- **THEN** the finding counts among the findings of the week of 2026-10-19 alone

#### Scenario: A restored finding is not a false positive

- **GIVEN** an Inspection Finding dismissed as `falsePositive` and then restored to `open`
- **WHEN** an admin opens the Inspections section
- **THEN** the finding counts among its week's findings and not among its false positives

#### Scenario: A finding dismissed again as won't fix is not a false positive

- **GIVEN** an Inspection Finding dismissed as `falsePositive`, restored, and then dismissed as `wontFix`
- **WHEN** an admin opens the Inspections section
- **THEN** the finding counts among its week's findings and not among its false positives

#### Scenario: A week with no findings shows no share

- **GIVEN** a week in which no Inspection Finding of the inspection kind was first reported
- **WHEN** an admin opens the Inspections section
- **THEN** that row's false positive share is empty and does not read 0%

### Requirement: The confirmed fixed share counts by the week an Inspection Finding was first reported

A row's confirmed fixed share SHALL be, of the Inspection Findings of its inspection kind first reported in its UTC
week, the share whose current status is `fixed`, which only an Inspection sets. It SHALL be a number from 0 to 1, shown
as a whole percent. The week SHALL be read from the finding's first `reported` Inspection Finding Event, as for the
false positive share.

#### Scenario: One of four findings is confirmed fixed

- **GIVEN** four Inspection Findings first reported in the week of 2026-10-26, one of which a later Inspection set to
  `fixed`
- **WHEN** an admin opens the Inspections section
- **THEN** the row for the week of 2026-10-26 shows a confirmed fixed share of 25%

#### Scenario: A finding marked fixed is not confirmed

- **GIVEN** an Inspection Finding that a member marked fixed, so its status is `fixedUnverified`
- **WHEN** an admin opens the Inspections section
- **THEN** the finding counts among its week's findings and not among the confirmed fixed ones

#### Scenario: A finding reopened after it was confirmed fixed does not count

- **GIVEN** an Inspection Finding that one Inspection set to `fixed` and a later Inspection set to `reopened`
- **WHEN** an admin opens the Inspections section
- **THEN** the finding counts among its week's findings and not among the confirmed fixed ones

#### Scenario: A fix confirmed in a later week counts in the week of the first report

- **GIVEN** an Inspection Finding first reported in the week of 2026-10-26 and set to `fixed` by an Inspection in the
  week of 2026-11-09
- **WHEN** an admin opens the Inspections section
- **THEN** the finding raises the share of the week of 2026-10-26 and changes nothing in the week of 2026-11-09

#### Scenario: A week with no findings shows no confirmed fixed share

- **GIVEN** a week in which no Inspection Finding of the inspection kind was first reported
- **WHEN** an admin opens the Inspections section
- **THEN** that row's confirmed fixed share is empty and does not read 0%

### Requirement: The Inspection Recommendations section lists the Fix Prompt Model Recommendations

The table SHALL show each recommendation’s kind, case, Fix size, position, coding agent, model, Reasoning effort,
note, last editor and save time. Rows for a kind, case and size SHALL follow position order. A row with no editor
SHALL show no name. An empty table SHALL still offer the control to add a row.

#### Scenario: The seeded rows are listed

- **GIVEN** the seven default rows, which `domain-schema` lists, and no admin save
- **WHEN** an admin opens Inspection Recommendations
- **THEN** the card lists two small, two medium and three large recommendations in position order, each
  with its fix effort, its coding agent, its model name, its effort name, and its note
- **AND** each row shows no one as its saver

#### Scenario: A saved row shows who saved it and when

- **GIVEN** an admin saved the Codex row yesterday
- **WHEN** another admin opens the Inspections section
- **THEN** the Codex row shows the first admin's username and yesterday's time

### Requirement: Admins add and edit a Fix Prompt Model Recommendation through the gate

An admin SHALL add a row and edit any field of a row through `isAllowed(user, "admin:console")`. A save SHALL record
the admin as `updated_by_user_id` and the time as `updated_at`, and SHALL show a toast, or an error toast if it fails.
A new coding agent SHALL need one added row and no deploy.

#### Scenario: An admin edits a model name

- **WHEN** an admin changes the Codex row's model name to another label and saves
- **THEN** the row shows the new label, the admin's username, and the time of the save, and a toast says it is saved

#### Scenario: An admin adds a coding agent

- **GIVEN** the seven seeded rows
- **WHEN** an admin adds a row with `performance`, `default`, `large`, position 3, the coding agent Cursor, a model
  name, and an effort name
- **THEN** the card lists the Cursor row after the three `large` rows, and no code or deploy was needed

#### Scenario: A non-admin cannot save a row

- **WHEN** a visitor or a user who is not an admin posts a Fix Prompt Model Recommendation
- **THEN** the visitor gets 401, the user gets 403, and nothing is saved

### Requirement: A Fix Prompt Model Recommendation is validated before it is saved

A save SHALL validate the inspection kind, its case and fix effort against `domain-schema`, `inspectionKinds` and `inspectionFixEfforts`. Position must be a nonnegative integer unique to that kind, case and effort. Require a coding agent, model name and effort name. The note is optional. A new execution selection also requires the exact tested identity and a supported effort. Reject invalid saves with a validation error and leave stored rows unchanged.

#### Scenario: A second row for the same position is rejected

- **WHEN** an admin adds a row with `performance`, `default`, `large`, position 0, and the coding agent Codex while a
  stored row holds that inspection kind, case, fix effort, and position
- **THEN** the save is rejected with a validation error and the stored rows are unchanged

#### Scenario: An invalid row is rejected

- **WHEN** an admin saves a row with an inspection kind outside `inspectionKinds`, a case other than `default` for
  `performance`, a fix effort outside `inspectionFixEfforts`, a position of -1 or 1.5, or an empty coding agent,
  model name, or effort name
- **THEN** the save is rejected with a validation error and the stored rows are unchanged

#### Scenario: One coding agent has two rows

- **WHEN** an admin saves a row at position 4 for Claude Code while positions 0 and 2 already name Claude Code
- **THEN** the row is saved, because a coding agent may be on more than one position

#### Scenario: A note is optional

- **WHEN** an admin saves a row with an empty note
- **THEN** the row is saved with no note

### Requirement: Admins delete a Fix Prompt Model Recommendation through the gate

An admin SHALL delete a row through `isAllowed(user, "admin:console")`. The delete SHALL confirm first and SHALL show a
toast once it is done, or an error toast if it fails. Deleting the position 0 row SHALL be allowed, and so SHALL
deleting every row.

#### Scenario: An admin deletes the fallback row

- **WHEN** an admin confirms the delete of the Claude Code row at position 2
- **THEN** the card does not list it, and a toast says it is deleted

#### Scenario: An admin deletes the position 0 row

- **GIVEN** rows at positions 0, 1, and 2 for `performance`, `default`, and `large`
- **WHEN** an admin confirms the delete of the position 0 row
- **THEN** the card lists the rows at positions 1 and 2, and no row is moved to position 0

#### Scenario: A delete that is not confirmed changes nothing

- **WHEN** an admin opens the delete confirmation and closes it
- **THEN** the row is still listed and no request is sent

#### Scenario: A non-admin cannot delete a row

- **WHEN** a user who is not an admin sends the delete of a row
- **THEN** the api returns 403 and the row is still stored

### Requirement: A saved Fix Prompt Model Recommendation shows on the next read with no deploy

A save or a delete SHALL drop the one minute Redis copy of the table. The Fix Prompt dialog and a `read_fix_prompt`
result each read the table when they are built, as `fix-prompts` rules. So the next one built after a save or a delete
SHALL show the stored rows with no deploy and no restart.

#### Scenario: The dialog shows an edit on its next read

- **GIVEN** a Fix Prompt a member opened last week
- **WHEN** an admin changes the Claude Code row at position 0 to another model name, and the member then opens that
  Fix Prompt again
- **THEN** the dialog's model table shows the new model name

#### Scenario: An MCP result shows an edit on its next call

- **WHEN** an admin saves a row and a client then calls `read_fix_prompt`
- **THEN** the result's model lines hold the saved row

#### Scenario: The position 0 row is deleted

- **GIVEN** an admin deleted the position 0 row, and rows are left at positions 1 and 2
- **WHEN** a member opens a Fix Prompt
- **THEN** the dialog's model table lists the two rows left, in alphabetical order

#### Scenario: Every row is deleted

- **GIVEN** an admin deleted every row
- **WHEN** a member opens a Fix Prompt
- **THEN** the dialog shows the Fix Prompt with no model table

### Requirement: Admins can reconcile every inspection call

Inspections SHALL show one record per actual model attempt, including failures, retries, auxiliary roles and batch items. Show identity, role, payer, duration, input, cache-read, cache-write and output tokens, cache lifetime, spend, tool names and result sizes. Never store payloads in these records.

#### Scenario: Complete fixture

- **WHEN** a fixture makes multiple tool calls, retries once and replays a checkpoint
- **THEN** match every provider receipt and tool result to the right attempt exactly once and reconcile totals

#### Scenario: Missing usage

- **WHEN** the provider times out without a final receipt
- **THEN** show unresolved cost separately and reconcile later without recording a false zero

### Requirement: Admin controls share provider discovery

Every model and reasoning effort select SHALL use the platform credential inventory and verified capabilities. Cache by provider, region and credential context. Refresh daily and via Refresh. Persist missing selections as flagged history. Preserve manual fix size independently.

#### Scenario: Inventory changes

- **WHEN** a refresh no longer lists a saved model
- **THEN** flag that row without deleting it or silently selecting another

#### Scenario: Provider omits effort

- **WHEN** model metadata lacks thinking settings
- **THEN** use only tested support and block conflicting or unverified settings

### Requirement: Recommendation rows carry tested identity

The existing recommendations editor SHALL support a provider-specific tested model, supported efforts, scope, evaluation result and version. Only passing current rows enable customer execution. Labels alone SHALL confer no execution rights. Platform aliases stay configuration-owned.

#### Scenario: New tested model

- **WHEN** an admin saves one verified recommendation with current passing evidence
- **THEN** offer it to reachable customer accounts for that kind without a deploy

#### Scenario: Label edit

- **WHEN** an admin changes only display text
- **THEN** preserve the execution identity, fixed platform aliases and free Fix Prompt reads

### Requirement: Every admin route turns a request away the same way

Every admin route SHALL check its capability through one gate that asks `isAllowed` for the route's capability. A
signed-out request SHALL get 401 with `{ "error": "unauthorized" }`, and a user without the capability SHALL get 403
with `{ "error": "forbidden" }`. A report's resolution SHALL ask for the capability it needs. The console's routes SHALL
send `Cache-Control: private, no-store` on every response, a rejection included.

#### Scenario: A signed-out request is unauthorized

- **WHEN** a signed-out visitor calls an admin route
- **THEN** the api answers 401 with `{ "error": "unauthorized" }` and reads nothing the route returns

#### Scenario: A user without the capability is forbidden

- **WHEN** a signed-in user who is not an admin calls an admin route
- **THEN** the api answers 403 with `{ "error": "forbidden" }`

#### Scenario: Blocking a report's author asks for the admin block

- **WHEN** an admin resolves a report as blocked
- **THEN** the gate is asked for `admin:setAdminBlock`, and for a removed or cleared report it is asked for
  `admin:console`

#### Scenario: A console rejection is never cached

- **WHEN** the role picker's accounts route turns a request away
- **THEN** the response has `Cache-Control: private, no-store`

### Requirement: The role picker reads its users a page at a time

The Manage admins dialog SHALL read the admins, and the users its add menu offers, a page at a time in id order, at
most 100 users a page, with the cursor of the next page, null after the last. A request MAY ask for one role and a
search of email and username, and a cursor or role that is not well formed SHALL get 400. A user
SHALL include their avatar version, never the avatar's storage key or source. Each list SHALL show more while another
page follows.

#### Scenario: The first page is limited

- **GIVEN** 250 users
- **WHEN** an admin reads the role picker's accounts
- **THEN** the response holds the first 100 users in id order and the cursor of the next page

#### Scenario: The cursors return every user once

- **GIVEN** 250 users
- **WHEN** an admin follows each page's cursor until it is null
- **THEN** the pages hold 100, 100, and 50 users, and together every user once in id order

#### Scenario: A malformed page request is rejected

- **WHEN** an admin asks for the accounts with an empty cursor, a cursor past 128 characters, or an unknown role
- **THEN** the api answers 400

### Requirement: A team's topic count counts each topic once, and its spend counts the topics it owns

The teams table's topic count SHALL count each Topic once: the Topics the team owns and the Topics shared into it,
where a Topic the team owns and also shares into itself counts once. The team's spend this month SHALL count the scans
and chat of the Topics it owns and the chat of its own team room, never a Topic shared into it, whose spend stays with
the team or user that owns it.

#### Scenario: An owned topic also shared in counts once

- **GIVEN** a team that owns Topics A and B, with B also shared into it, and Topic C shared in from another team
- **WHEN** an admin opens the teams table
- **THEN** the team's topic count reads 3

#### Scenario: A shared-in topic's spend stays with its owner

- **GIVEN** that team, with this month's scans and chat on all three Topics and one turn in its team room
- **WHEN** an admin opens the teams table
- **THEN** the team's spend counts the scans and chat of A and B and its team room's turn, and none of C's

### Requirement: Each weekly mean has its own measured count

For each inspection kind and Monday UTC start week the console SHALL average each measured stage duration and numeric source reading field over the Inspections that recorded it. Include measured zeros and available measurements from failed, stopped and deleted-Topic Inspections. Missing data SHALL contribute no sample. Keep partial observations distinguishable. Never weight an Inspection by retries, model calls or finding count.

#### Scenario: Three Inspections have different measurements

- **WHEN** three Inspections of one kind in one week report parsed counts of 0, 10 and missing, and durations of 10, 20 and 30 milliseconds
- **THEN** the parsed mean is 5 from two samples and the duration mean is 20 milliseconds from three
- **AND** an Inspection in another week or of another kind affects neither mean

#### Scenario: A partial read is the only observation

- **WHEN** a killed child has elapsed time but returns no map or memory measurement
- **THEN** the elapsed mean includes its sample and the missing measures show a dash with zero samples
- **AND** the weekly details identify the failed read without exposing repository or file data

#### Scenario: The console receives historical rows

- **WHEN** every Inspection in a week predates the numeric fields or no Inspection started
- **THEN** counts, costs and shares retain their existing definitions and the new means show no measurements

### Requirement: Inspection weeks retain their layout and access rules

The existing admin-only Inspection weeks SHALL display each mean, unit and sample count with the current table, detail
buttons, aligned columns, symmetric gaps and insets. A week SHALL list its Inspections 100 a page, newest first, with
"Show more inspections" while more remain. The new numbers SHALL remain absent from public and non-admin responses.

#### Scenario: An admin expands a week

- **WHEN** an admin opens details by keyboard or pointer at narrow or wide widths
- **THEN** stage and source means have readable units, aligned counts and equal spacing with no clipped controls
- **AND** the week, cost, shares and existing details remain accessible

#### Scenario: An admin opens a single Inspection

- **WHEN** the admin activates the Inspection name by pointer or keyboard
- **THEN** a modal dialog shows the selected run's Repository, Modules and Commit as labeled values when available
- **AND** Model Calls shows a paginated list of expandable attempts or “None recorded” for an empty history
- **AND** expanding a call highlights its row and displays labeled model, timing, usage, cache and tool details without
  horizontal scrolling
- **AND** hovering or focusing the name alone requests neither the repository nor the model calls
- **AND** closing the dialog returns focus to the name and keeps the week open with its current sort order

#### Scenario: A non-admin asks for weekly measurements

- **WHEN** an unauthenticated or unauthorized caller requests weekly details
- **THEN** the permission check rejects the request before reading any weekly measurements

### Requirement: Admins can diagnose and retire entries

Only admins SHALL see failed entries, waiting publication work with its reasons, and entries available for retirement in the admin console's existing tables and rows. Provide a pull request link when one exists. Show only safe diagnostics. Never offer a package assignment, replacement or clear control here. Only admins may retire an entry.

#### Scenario: A correction fails
- **WHEN** a check rejects a proposed revision
- **THEN** show the failed entry, version and expected and observed difference separately from the still-valid published entry

#### Scenario: A proposal is waiting
- **WHEN** GitHub refuses auto-merge, credentials or protections are missing, or a check could not run
- **THEN** show the reason and any existing pull request link without exposing private input, secrets or a spurious failed entry

#### Scenario: An admin retires an entry
- **WHEN** an admin uses the retirement action on the current entry
- **THEN** suppress it immediately, prevent later regeneration and propose removal if needed without changing the Topic's package

#### Scenario: A non-admin submits a direct request
- **WHEN** a signed-in non-admin requests these rows or attempts retirement
- **THEN** refuse access and leave entries unchanged
