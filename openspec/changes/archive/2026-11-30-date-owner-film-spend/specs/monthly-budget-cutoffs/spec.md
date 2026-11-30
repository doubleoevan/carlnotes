## MODIFIED Requirements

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
