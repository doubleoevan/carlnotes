## MODIFIED Requirements

### Requirement: The sweep reports the day's spend

Each sweep SHALL read the spend the app recorded since midnight UTC across every user and the platform, and the day's
signups, and log them as a `daily-spend` gauge line. The spend SHALL sum every table that records a cost: Scans, chat
turns, Podcast Episodes, Topic Post Discussions, films, Personal sources summaries, topic image renders, and the
`spends` table, whose rows with no user are logged as the platform's spend. The report SHALL count each owner-billed
film charge once under Podcast Episodes on the UTC day incurred. Costs accumulated before release SHALL count once
on the film's creation day. The read SHALL go through a cache of at most
five minutes that never outlives its UTC day, and a failed read SHALL NOT be cached. If `GLOBAL_DAILY_SPEND_ALERT_USD`
is set above zero and the day's total reaches it, the sweep SHALL cross the `daily-spend` threshold. A failed read SHALL
be reported and SHALL NOT stop the sweep.

#### Scenario: A day's spend is logged

- **WHEN** a sweep runs
- **THEN** its log has the day's spend by kind, the platform's spend among the kinds, the total, and the signups

#### Scenario: The platform's film cost is in the day's total

- **GIVEN** a backfill that re-rendered films today on the platform's bill
- **WHEN** a sweep logs the day's spend
- **THEN** the total includes the platform's spend, and the alert threshold reads that total

#### Scenario: Two sweeps a minute apart sum the spend once

- **WHEN** two sweeps run a minute apart
- **THEN** the second logs the day's spend from the cache, with no new sum

#### Scenario: One film has owner and platform charges on the same day

- **GIVEN** today's only spend is a $2 owner-billed rebuild, a $1 platform-billed animation for that film, and a $0.25 user-billed url fetch
- **WHEN** the sweep reads the day's spend
- **THEN** it reports $2 for Podcast Episodes, $1 for the platform, $0.25 for other user spend, and $3.25 total
