## MODIFIED Requirements

### Requirement: The sweep starts no Scan for an owner whose key budget is spent
Before it starts the Scans of a page of scheduled Topics, the sweep SHALL read the key budget of each owner on that page
from the LiteLLM proxy once: the key's recorded spend and its maximum budget, which are the numbers that the proxy
compares when it rejects a call. A read SHALL go through a cache of at most one minute, so sweeps a minute apart do not
each call the proxy for the same owner. One proxy request SHALL read the budgets of all of the page's owners that the
cache does not hold, under the five-second timeout on proxy admin calls. If that request fails or times out, the failure
SHALL be reported once and none of those owners' budgets SHALL count as spent. For an owner whose key's spend has
reached its maximum budget, the sweep SHALL start no Scan for that owner's scheduled Topics, and no Source of those
Topics SHALL run. Each of that owner's scheduled Topics SHALL instead get a Scan row with status `failed`, no dispatch,
a cost of zero, and a reason that the budget failure check recognizes, so the Topic page shows the existing budget copy.
A Topic whose Scan is still running SHALL get no row. The budget check SHALL come after the daily scan limit and the
daily topic limit, so a Topic skipped for either of those gets no row. A Scan row that was opened earlier and never
dispatched SHALL take the same check before the sweep starts it, with its own read of the owner's budget: if the key
budget of the row's owner is spent, the sweep SHALL mark the row `failed` with the budget reason and SHALL start no
workflow for it. A row that a user started by hand SHALL still be started, since the manual scan route checked the
budget when it opened the row. The scheduled Topics of an owner with no key yet, or of an owner whose budget could not
be read, SHALL be scanned as before. The ingest spend on Exa, the X API, and Firecrawl SHALL stay on the operator's
account and SHALL NOT count toward the user's budget.

#### Scenario: An owner over budget gets no Scan
- **WHEN** a sweep runs and an owner's key has spent its whole budget
- **THEN** none of that owner's scheduled Topics start a Scan, none of their Sources run, and each Topic gets a failed
  Scan that the Topic page labels "Carl hit this month's coffee budget."

#### Scenario: The skip is recorded once per frequency window
- **WHEN** a sweep saved a failed Scan for a Topic because of the budget, and the next sweep runs inside that Topic's
  frequency window
- **THEN** the Topic is not selected, since the failed Scan counts as its last completed Scan

#### Scenario: A Topic with a running Scan gets no failed Scan row
- **WHEN** a sweep runs, an owner's key has spent its whole budget, and one of their scheduled Topics has a Scan still
  running
- **THEN** that Topic gets no failed Scan row and no second Scan starts

#### Scenario: An unreadable budget fails open
- **WHEN** the proxy does not answer a page's budget read in time, or an owner has no key yet
- **THEN** the scheduled Topics of each owner whose budget is not known start their Scans as before

#### Scenario: Each owner's budget is read once a sweep
- **WHEN** one owner has several scheduled Topics in a sweep
- **THEN** the sweep reads that owner's budget at most once, and a sweep inside the same minute reads it from the cache

#### Scenario: An undispatched Scan row whose owner's key budget is spent is marked failed
- **WHEN** a sweep finds a Scan row that was opened and never dispatched, no user started that Scan by hand, and its
  owner's key has spent its whole budget
- **THEN** the sweep marks the row failed with the budget reason and starts no workflow for it

#### Scenario: An undispatched manual Scan row still starts
- **WHEN** a sweep finds a manual Scan row that was opened and never dispatched
- **THEN** the sweep starts the row's workflow as before

### Requirement: The sweep starts scheduled Inspections under its job lease

The sweep SHALL have one stage, `startScheduledInspections`, that starts the scheduled Inspections of inspection Topics.
The stage SHALL run under the job lease the sweep already takes, with no lease and no cron of its own, and SHALL check
the lease's abort signal before each Topic. It SHALL inspect at most 50 due Topics a sweep, longest waiting first, four
at a time. A sweep that loses its lease SHALL start no Topic it has not begun. Which Topic is scheduled and whether its
Inspection starts SHALL follow the repository-inspections capability alone. A Topic whose check or start throws SHALL be
reported, and the stage SHALL go on to the next Topic.

#### Scenario: A concurrent sweep starts no Inspection

- **WHEN** a second sweep starts while a first still holds the lease
- **THEN** the second reads no inspection Topic, reads no commit, and starts no Inspection

#### Scenario: One Topic's failure does not stop the stage

- **GIVEN** two scheduled inspection Topics
- **WHEN** the read of the first Topic's commit throws
- **THEN** the error is reported, and the stage goes on to the second Topic

#### Scenario: A sweep that loses its lease starts no further Inspection

- **GIVEN** six scheduled inspection Topics
- **WHEN** the sweep loses its lease while it checks the first four
- **THEN** no Inspection starts for the last two Topics in that sweep

#### Scenario: The stage is safe to repeat

- **WHEN** a second sweep comes right after a first that started a Topic's scheduled Inspection
- **THEN** the Topic is no longer scheduled, and no second Inspection row is written for it

#### Scenario: A commit read that pauses an Inspection Repository does not stop the stage

- **GIVEN** two scheduled inspection Topics, the first with a repository archived after its last Inspection
- **WHEN** the stage's commit read pauses the first Inspection Repository, as the repository-inspections capability
  rules
- **THEN** the stage starts nothing for the first Topic and goes on to the second Topic

#### Scenario: A backlog larger than one sweep

- **GIVEN** 60 inspection Topics that are due
- **WHEN** a sweep runs
- **THEN** it checks the 50 that have waited longest, and the next sweep checks the other ten
