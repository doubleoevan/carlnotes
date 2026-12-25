## MODIFIED Requirements

### Requirement: A Source whose screen never started is picked back up

A Source row is written before its screening workflow starts, so a failure in that gap can leave a Source pending with
nothing behind it. Such a Source SHALL be left pending and picked up again by the existing scheduled sweep, instead of
by a recovery path of its own. Because the workflow is keyed on the Source, a restart for a Source whose screen is
genuinely running SHALL be rejected instead of duplicating the work.

One sweep SHALL start at most 100 pending Sources across every Topic, eight at a time, least recently started first:
Sources never started come first, then the Source whose screen started longest ago, then by Source id. It SHALL leave
out a Source whose screen started within the last six minutes. The sweep SHALL record the time of each start it
attempts, whether the start succeeds or fails for a reason of its own. A start that cannot reach the workflow engine
SHALL end the sweep once the starts already under way have finished, and SHALL record nothing for that Source or the
ones it has not begun. A Topic's own screen SHALL start every pending Source of that Topic, with no limit, and SHALL
record its starts the same way. Repeated sweeps SHALL therefore reach every pending Source, however many wait.

A start that fails SHALL NOT mark the Source failed. A start fails because the workflow engine is unreachable, which
says nothing about the Source, and only a pending Source is ever retried — so failing one here would strand it
permanently on a transient outage. The failed status SHALL be reserved for a screen that reached a verdict.

#### Scenario: The screening workflow never starts

- **GIVEN** a Source row written by a process that died before starting its screen
- **WHEN** the next sweep runs
- **THEN** its screening workflow is started, because a Source never started comes before every Source started before

#### Scenario: A restart meets a screen already running

- **GIVEN** a Source whose screening workflow is running
- **WHEN** the Topic's own screen or a later sweep tries to start it again
- **THEN** the start is rejected and the running screen is left alone

#### Scenario: The start itself fails

- **WHEN** starting a Source's screening workflow throws at save time because the workflow engine is unreachable
- **THEN** the failure is reported, the Source stays pending and therefore stays not ready, and the next sweep starts it

#### Scenario: A backlog larger than one sweep

- **GIVEN** 250 pending Sources whose screens keep them pending
- **WHEN** three sweeps run
- **THEN** the first two sweeps start 100 each and the third starts the last 50 before any Source started before, so
  every one of the 250 has been started

#### Scenario: The workflow engine is unreachable during a sweep

- **WHEN** a start in the sweep fails because the workflow engine cannot be reached
- **THEN** the sweep stops, and that Source and the ones it has not begun keep their place at the front of the next
  sweep

#### Scenario: A screen that started a minute ago is left alone

- **GIVEN** a pending Source whose screen started one minute ago
- **WHEN** a sweep runs
- **THEN** the sweep does not start it
