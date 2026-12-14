## RENAMED Requirements

- FROM: `### Requirement: The worker runs as a main queue group and a films queue group`
- TO: `### Requirement: The worker runs as a main, a films, and an inspections queue group`

## MODIFIED Requirements

### Requirement: The release deploys the web service after the app service and the film service beside the worker

The `release-main` workflow SHALL deploy every service from the one build it made. It SHALL deploy the `web` service
right after the `app` service and before the edge purge. After the purge it SHALL run the inspection service's release
step, which deploys `temporal-inspections` or skips it, then deploy the film service and the worker, and then run the
docs sync.

#### Scenario: A release runs its steps in order

- **WHEN** a release runs
- **THEN** it builds the image, runs the migration, deploys `app`, deploys `web`, purges the edge, deploys or skips
  `temporal-inspections`, deploys the film service and the worker, and embeds the docs, each from the same build

#### Scenario: The purge follows the web service

- **WHEN** the release reaches the edge purge
- **THEN** the new `web` replicas have passed readiness, so the edge refills from the new build's pages

### Requirement: The worker runs as a main, a films, and an inspections queue group

The worker SHALL read the setting `WORKER_QUEUE_GROUP`. With `films` it SHALL host the Workers that render, rebuild, and
backfill films, and no other. With `inspections` it SHALL host the Worker of the `inspections` task queue, and no other.
With `main` it SHALL host every other Worker, the Workers of the films' short writes and of `inspection-writes` among
them. With no queue group it SHALL host every Worker, as it does in development. Any other value SHALL stop the worker
before it polls. Production SHALL run the `films` queue group as a film service of its own, so a film encode never
shares a process with a Scan, and the `inspections` queue group as an inspection service of its own, so a finding pass
never shares a process with a Scan.

#### Scenario: A film replica renders films alone

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `films`
- **THEN** it polls the film queues and no scan, recording, email, or inspection queue

#### Scenario: A main worker renders no film

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `main`
- **THEN** it hosts no film Worker, so no film renders or rebuilds in its process, and it writes each queued film's row
  and each failed film's mark

#### Scenario: No queue group hosts every Worker

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` unset
- **THEN** it hosts every Worker, the `inspections` Worker among them, so development runs as before

#### Scenario: A film replica that runs out of memory ends films alone

- **WHEN** the platform kills a film replica while it encodes
- **THEN** no Scan, recording, email, or Inspection activity is interrupted

#### Scenario: An inspection replica runs Inspections alone

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `inspections`
- **THEN** it polls `inspections` and no scan, recording, email, film, or `inspection-writes` queue

#### Scenario: A misspelled queue group polls nothing

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `inspection`
- **THEN** the worker stops at startup with an error that names the setting, and no queue gains a poller

### Requirement: An inspection podcast episode records in the main queue group and its topic video renders in films

`recordInspectionPodcastEpisodeWorkflow` runs as a child workflow on `inspections`, so its workflow code SHALL run in
the `inspections` queue group. The `main` queue group SHALL host every queue its activities use, as the
`inspection-podcast-episodes` capability names them: `episode-recordings`, `episode-scheduled-chapters`, and
`episode-encodes`. An inspection podcast episode's topic video SHALL render in the `films` queue group, as a Scan's
does. No main worker SHALL render that topic video, and no worker of the `films` or the `inspections` queue group SHALL
record or encode an inspection podcast episode.

#### Scenario: An inspection podcast episode records on a main worker

- **WHEN** a manual Inspection reaches the stage `recording`
- **THEN** its recording workflow is polled from `inspections` by an inspection replica, and its script, chapters, and
  publish are polled from `episode-recordings` by a worker of the `main` queue group

#### Scenario: A scheduled Inspection's chapters record on a main worker

- **WHEN** a scheduled Inspection reaches the stage `recording`
- **THEN** its chapters are polled from `episode-scheduled-chapters` by a worker of the `main` queue group, and no
  worker of the `films` or the `inspections` queue group polls that queue

#### Scenario: An inspection podcast episode encodes on the encode queue

- **WHEN** the chapters of an inspection podcast episode are recorded
- **THEN** its encode is polled from `episode-encodes` by a worker of the `main` queue group, and no encode is polled
  from `episode-recordings`

#### Scenario: An inspection's topic video renders in the films queue group

- **WHEN** an Inspection's podcast episode publishes
- **THEN** its topic video renders on a worker of the `films` queue group, and no main worker renders it

## REMOVED Requirements

### Requirement: The main queue group hosts the two inspection queues

**Reason**: The `inspections` task queue moves to the `inspections` queue group on the `temporal-inspections`
service, so a finding pass no longer shares a replica, its slots, or its restarts with the Scans. The `main` queue
group keeps `inspection-writes` alone.

**Migration**: The requirement "The inspections queue group hosts the Inspection workflow and its long steps" replaces
it. Create `temporal-inspections` and the `inspections-release` job and apply the new `release-main` before the push
that ships this change, as `apps/docs/deployment.md` says.

## ADDED Requirements

### Requirement: The inspections queue group hosts the Inspection workflow and its long steps

The `inspections` queue group SHALL host the Worker of `inspections`: an Inspection's workflow, its pin, snapshot,
context, finding pass, and rechecks, and its recording's child workflow. A replica SHALL give that Worker
`INSPECTION_CONCURRENCY` activity slots, 2 if unset. The short writes on `inspection-writes` SHALL stay in the `main`
queue group, so none waits for an inspection replica.

#### Scenario: A main worker keeps the short writes

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `main`
- **THEN** it polls `inspection-writes` and does not poll `inspections`

#### Scenario: The rechecks and the comparison run in their own groups

- **WHEN** an Inspection reaches its `comparing` stage
- **THEN** its recheck activity is polled from `inspections` by an inspection replica, and its comparison is polled
  from `inspection-writes` by a main worker

#### Scenario: Two passes run at once by default

- **GIVEN** an inspection replica started with no `INSPECTION_CONCURRENCY`
- **WHEN** three Inspections reach their finding pass
- **THEN** two passes run on the replica and the third waits in `inspections`

#### Scenario: The setting raises the slots

- **GIVEN** an inspection replica started with `INSPECTION_CONCURRENCY=3`
- **WHEN** three Inspections reach their finding pass
- **THEN** all three run on the replica

### Requirement: The inspection service runs one to four replicas on its demand gauge

The `temporal-inspections` service SHALL run the `inspections` queue group on 4 vCPU and 8 GB, with one replica always
running. It SHALL scale from one to four replicas on the inspection demand gauge at a target of 2, one replica's slots,
or on cpu at 70 percent if the platform's plan has no custom metric autoscaling. It SHALL scale in after the longest
scale-in delay the platform allows. Its disk SHALL hold every slot's child process files at the archive limits.

#### Scenario: An inspection backlog adds inspection replicas

- **WHEN** more Inspections wait in `inspections` than the running inspection replicas have slots for
- **THEN** the inspection service scales out, up to four replicas, and no other service changes

#### Scenario: An idle inspection service runs one replica

- **WHEN** no Inspection runs and `inspections` is empty
- **THEN** the inspection service runs one replica, so a new Inspection never waits for a replica to start

#### Scenario: A scale-in waits out the scale-in window

- **GIVEN** three inspection replicas whose demand falls to what one replica serves
- **WHEN** the platform checks the gauge
- **THEN** the service keeps three replicas until every check in Northflank's fixed five-minute window allows fewer,
  because Northflank offers no longer scale-in delay

#### Scenario: A plan without custom metrics scales the inspection service on cpu

- **WHEN** the platform's plan cannot scale on a custom metric
- **THEN** the inspection service scales on cpu at 70 percent from one to four replicas

### Requirement: An inspection replica holds one pool share and stops inside its grace

An inspection replica SHALL size its database pool to one pool share. The default pool count SHALL count one
inspection replica, and production's count SHALL count four. The service's termination grace SHALL be longer than the
worker's two minute shutdown grace. A finding pass cut by a stop SHALL be scheduled again from its checkpoint without
counting an attempt.

#### Scenario: An inspection replica takes one pool share

- **WHEN** an inspection replica starts against a database
- **THEN** its startup line reads that the pool was sized to 1 pool share of the pool count

#### Scenario: A stop resumes the pass elsewhere

- **GIVEN** a finding pass running on an inspection replica
- **WHEN** the platform stops the replica for a release or a scale-in
- **THEN** the replica exits inside its 150 second grace, and the pass runs again from its checkpoint on a replica that
  polls `inspections`, with its attempts unchanged

### Requirement: The release deploys the inspection service before the worker

The release's inspection step SHALL run after the edge purge and before the film service's and the worker's deploys.
If it deploys, it SHALL deploy the release's build to `temporal-inspections` and wait up to ten minutes for the new
replicas to run. A deploy that never runs SHALL fail the release before the worker's deploy, so `inspections` always
has a poller.

#### Scenario: The inspection service runs the new build before the worker stops polling

- **GIVEN** a release whose inspection step deploys
- **WHEN** the release reaches the worker's deploy
- **THEN** `temporal-inspections` already runs the release's build and polls `inspections`

#### Scenario: A deployment that never runs stops the release before the worker

- **GIVEN** an inspection deploy whose replicas do not run within ten minutes
- **WHEN** the step's wait ends
- **THEN** the release fails, and the film service and the worker keep their running build

#### Scenario: The first release after the cutover keeps a poller

- **GIVEN** `temporal-inspections` created and the new `release-main` applied before the push that ships the
  `inspections` queue group
- **WHEN** that push's release runs
- **THEN** the old main workers poll `inspections` until the new inspection replicas run, and the new main workers
  deploy after them

### Requirement: The release skips the inspection service when its code and the migrations are unchanged

The step SHALL skip the deploy only if the release build's inspection worker hash equals the one the running inspection
replicas serve and their last deployment completed, and SHALL deploy if either cannot be read. The hash SHALL cover
every file that the `inspections` queue group's worker reaches by a static import or a `new URL` of a literal path, the
lockfile, the image's build inputs, the migrations journal, and the ids of the keys in `ENCRYPTION_KEYS`, never the
keys.

#### Scenario: A push outside the inspection closure leaves running passes alone

- **GIVEN** a push that changes only web components and docs
- **WHEN** its release reaches the inspection step
- **THEN** the step skips the deploy, and every running finding pass keeps running

#### Scenario: A change to inspection code deploys the inspection service

- **GIVEN** a push that changes a module the finding pass imports
- **WHEN** its release reaches the inspection step
- **THEN** the step deploys the build to `temporal-inspections`

#### Scenario: A new migration deploys the inspection service

- **GIVEN** a push that adds a migration and changes no file the inspection worker imports
- **WHEN** its release reaches the inspection step
- **THEN** the step deploys the build to `temporal-inspections`

#### Scenario: A dependency change deploys the inspection service

- **GIVEN** a push that changes `bun.lock` alone
- **WHEN** its release reaches the inspection step
- **THEN** the step deploys the build to `temporal-inspections`

#### Scenario: A new import enters the closure with no list to edit

- **GIVEN** a push that adds a module and imports it from the finding pass
- **WHEN** a later push changes only that module
- **THEN** the later push's release deploys `temporal-inspections`

#### Scenario: A hash that cannot be read deploys

- **GIVEN** no inspection replica answers the step's request for its hash within its time limit
- **WHEN** the release reaches the inspection step
- **THEN** the step deploys the build to `temporal-inspections`

#### Scenario: A deployment that did not complete deploys again

- **GIVEN** a replica that serves the build's hash after a deployment that Northflank reports as failed
- **WHEN** the release reaches the inspection step
- **THEN** the step deploys the build to `temporal-inspections` again

#### Scenario: An encryption key rotation deploys the inspection service

- **GIVEN** a push that changes no file in the inspection closure, released after a new key was put first in
  `ENCRYPTION_KEYS`
- **WHEN** the release reaches the inspection step
- **THEN** the build's hash differs from the running one, and the step deploys the build to `temporal-inspections`
