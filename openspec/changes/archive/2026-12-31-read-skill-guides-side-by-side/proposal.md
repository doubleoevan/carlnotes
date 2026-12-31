## Why

An admin made nine Skills between 1:20 and 1:50 AM. At 2:05 AM none of the six TypeScript Skills had an entry, and the
Go Skills had two at most. The sweep gives all Skills together one turn every 15 minutes, and one turn sends two or
three requests. The guide of `hono` has 15 sections and needs 57 requests, so nine such guides take about two days.

## What Changes

- Each unfinished Skill job runs in its own workflow until its guide is read, its allowance is used up, or its Skill is
  paused or withdrawn.
- A new Skill's guide starts right after its save. The sweep starts the jobs that no workflow runs.
- The jobs run on a queue of their own with three slots on each worker replica, so the Journal never waits behind a
  guide.
- A failed start, a worker restart, and a deploy lose no paid reply and pay for none twice. A request that the provider
  refuses for its rate limit takes nothing from the job's allowance.
- A job's guides are collected in a process of their own, which ends after three minutes. A page that takes minutes to
  search can no longer stall the other work of the worker.
- A job stays open while GitHub refuses a request for its guide, for one day at most. A guide that cannot be read is
  tried once more before its job ends.

## Capabilities

### New Capabilities

### Modified Capabilities

- `package-skills` reads the guides of several Skills at the same time and finishes each one without waiting for the
  sweep.
- `performance-telemetry` includes the Skill job queue in a main worker's minute line.

## Impact

The sweep, the Journal worker's workflow for a Skill job, the save of a Skill Topic, and the worker's queues change. The
writer, its prompt, its checks, its allowances, and the publishing job stay the same, so no guide is read again. The
change needs no migration.
