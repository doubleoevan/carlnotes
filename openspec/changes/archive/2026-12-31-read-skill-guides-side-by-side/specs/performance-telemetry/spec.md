## MODIFIED Requirements

### Requirement: Each long-running process logs its gauges once a minute

The api, the web service, and the worker SHALL each write one JSON log line a minute with the process's name, the
instance it runs as, which is its host's name, the process's own resident memory in megabytes, the pool's `totalCount`,
`idleCount`, and `waitingCount`, and the event loop delay's p99 and largest value over the minute, after which the delay
histogram SHALL reset. The instance tells one replica's lines from another's. The web service's line SHALL name the
process `web`, and a worker started in a queue group SHALL name that queue group in its line, so a film replica's lines
are told apart from a main worker's and an inspection replica's. The worker's line SHALL also include the scan queue's
poller count, backlog depth, and the oldest pending task's age, and the same three numbers for the scheduled scan queue
`topic-scans-scheduled`, the scheduled chapter queue `episode-scheduled-chapters`, the encode queue `episode-encodes`,
the topic memory queue `topic-memories`, the Skill job queue `skill-extractions`, the film queue `episode-videos`, the
queue of the films' short writes, `episode-video-writes`, and the inspection queue `inspections`. A worker in a queue
group SHALL include only the queues that its queue group's work waits on: a main worker the scan, scheduled scan,
scheduled chapter, encode, topic memory, and Skill job queues, a film replica the film queue and the short writes'
queue, which a main worker polls, and an inspection replica the inspection queue. A worker that renders films SHALL also
include how many films are left to render. The api's and the web service's lines SHALL also include whether the Redis
client is connected and the minute's cache hits, cache misses, and Redis errors, after which those counts reset, the
page renders the minute started and the renders it shed, after which those counts reset too, and how many podcast cover
draws wait in the process's cover chain. The minute timer SHALL NOT keep a process alive, and the scheduled sweep SHALL
NOT start one. The log line SHALL be written whether or not any telemetry key is set.

#### Scenario: The worker reports the queue every minute

- **WHEN** the worker has run for five minutes
- **THEN** its log has five gauge lines, each with the instance, the pool counts, the event loop delay, and the scan
  queue's pollers, depth, and oldest age

#### Scenario: A one-shot sweep exits on its own

- **WHEN** the scheduled sweep runs once as a cron and finishes
- **THEN** the process exits without waiting on a minute timer

#### Scenario: Two api replicas are told apart

- **WHEN** two api replicas each write their minute line
- **THEN** the two lines name different instances, and each has its own pool counts and Redis counts

#### Scenario: The web service names itself

- **WHEN** the web service writes its minute line
- **THEN** the line's process name is `web`, apart from the api's, with its own pool counts, Redis counts, render and
  shed counts, and cover chain length

#### Scenario: A film replica reports the film queue

- **WHEN** a worker in the `films` queue group writes its minute line
- **THEN** the line names the queue group and has the pollers, depth, and oldest age of the film queue and of the short
  writes' queue, the films left to render, and no scan queue's numbers

#### Scenario: A main worker reports its queues

- **WHEN** a worker in the `main` queue group writes its minute line
- **THEN** the line names the queue group and has the pollers, depth, and oldest age of the scan queue, the scheduled
  scan queue, the scheduled chapter queue, the topic memory queue, and the Skill job queue, and no inspection queue's
  numbers

#### Scenario: Waiting cover draws show in the line

- **WHEN** podcast cover draws queue up on one replica
- **THEN** that replica's next minute line reports how many wait in its cover chain

#### Scenario: An inspection replica reports the inspection queue

- **WHEN** a worker in the `inspections` queue group writes its minute line
- **THEN** the line names the queue group and has the pollers, depth, and oldest age of `inspections` as
  `inspectionQueue`, and no scan or film queue's numbers

### Requirement: The scan queue's backlog is read beside its pollers

Describing the scan queue SHALL return its poller count, its activity backlog depth, and the age of its oldest pending
activity task, from Temporal's queue stats. The scheduled scan queue, the scheduled chapter queue, the topic memory
queue, the Skill job queue, the film queue, the films' short writes' queue, and the inspection queue SHALL be described
the same way. When the server returns no stats, the depth SHALL fall back to the queue status's backlog count hint and
the age SHALL be reported as unknown, and neither case SHALL fail the caller. The describe call SHALL keep its existing
time limit. A describe call that fails SHALL NOT fail the caller either: the sweep SHALL report the failed read, at most
once an hour across runs as the monitoring-analytics capability states for a report from the sweep, and SHALL go on to
its next stage. The scheduled sweep SHALL keep reporting a queue with no poller, and SHALL also report a backlog whose
oldest task has waited longer than the backlog age limit. The sweep SHALL report a film queue that no Worker polls too,
unless films are off, and an inspection queue that no Worker polls.

#### Scenario: A backed-up queue is reported by the sweep

- **WHEN** the sweep runs while the oldest pending scan task has waited 20 minutes
- **THEN** the sweep reports the backlog with its depth and age, and still dispatches its Scans

#### Scenario: A film queue with no film replica is reported

- **GIVEN** films are on and no film replica runs
- **WHEN** the sweep runs
- **THEN** the sweep reports that no Worker polls the film queue, in the film stage

#### Scenario: An older server still gives a depth

- **WHEN** the Temporal server responds to the describe call without stats
- **THEN** the depth comes from the backlog count hint, the age reads as unknown, and the sweep continues

#### Scenario: A server the sweep cannot read is reported

- **WHEN** the describe call fails on every sweep for an hour because the Temporal server is unreachable
- **THEN** one report of the failed read is sent in that hour, and each sweep still runs its later stages

#### Scenario: An inspection queue with no inspection replica is reported

- **GIVEN** no inspection replica runs and no worker without a queue group runs
- **WHEN** the sweep runs
- **THEN** the sweep reports that no Worker polls the inspection queue, in the inspection stage, and runs its later
  stages
