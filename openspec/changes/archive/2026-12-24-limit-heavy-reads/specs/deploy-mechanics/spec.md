## MODIFIED Requirements

### Requirement: The Dockerfile builds one image for each kind of service

The Dockerfile SHALL have a `web` target with the api, the built web app, the component browser, the docs site and the
source reader's binary, and no worker. It SHALL have a `worker` target with the api, the worker and the source reader's
binary, which builds neither the web app, Storybook nor the docs site. Its default target, `all-services`, SHALL hold
both.

#### Scenario: A worker build compiles no web app

- **WHEN** the `build` service builds the `worker` target
- **THEN** the build runs neither the web app's build, the docs site's build, nor Storybook's build

#### Scenario: A build service with no target runs every service

- **WHEN** a build service with no target set builds the Dockerfile
- **THEN** the image holds the web app, the docs site, the worker and the binary, and any service runs from it

#### Scenario: The api estimates a small Inspection read in the web image

- **WHEN** a person asks the `app` service for an estimate of a selection of up to 50 MB
- **THEN** an inspection replica runs the source reader's binary from the worker image, and the `app` service runs none

### Requirement: The worker runs as a main, a films, and an inspections queue group

The worker SHALL read the setting `WORKER_QUEUE_GROUP`. With `films` it SHALL host the Workers that render, rebuild, and
backfill films, and no other. With `inspections` it SHALL host the Workers of the `inspections` and
`inspection-previews` task queues, and no other. With `main` it SHALL host every other Worker, the Workers of the films'
short writes and of `inspection-writes` among them. With no queue group it SHALL host every Worker, as it does in
development. Any other value SHALL stop the worker before it polls. Production SHALL run the `films` queue group as a
film service of its own, so a film encode never shares a process with a Scan, and the `inspections` queue group as an
inspection service of its own, so a finding pass never shares a process with a Scan.

#### Scenario: A film replica renders films alone

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `films`
- **THEN** it polls the film queues and no scan, recording, email, or inspection queue

#### Scenario: A main worker renders no film

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `main`
- **THEN** it hosts no film Worker, so no film renders or rebuilds in its process, and it writes each queued film's row
  and each failed film's mark

#### Scenario: No queue group hosts every Worker

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` unset
- **THEN** it hosts every Worker, the `inspections` and `inspection-previews` Workers among them, so development runs as
  before

#### Scenario: A film replica that runs out of memory ends films alone

- **WHEN** the platform kills a film replica while it encodes
- **THEN** no Scan, recording, email, or Inspection activity is interrupted

#### Scenario: An inspection replica runs Inspections alone

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `inspections`
- **THEN** it polls `inspections` and `inspection-previews` and no scan, recording, email, film, or `inspection-writes`
  queue

#### Scenario: A misspelled queue group polls nothing

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `inspection`
- **THEN** the worker stops at startup with an error that names the setting, and no queue gains a poller

### Requirement: The inspections queue group hosts the Inspection workflow and its long steps

The `inspections` queue group SHALL host the Worker of `inspections`: an Inspection's workflow, its pin, snapshot,
context, finding pass, and rechecks, and its recording's child workflow. A replica SHALL give that Worker
`INSPECTION_CONCURRENCY` activity slots, 2 if unset. It SHALL also host the Worker of `inspection-previews`, with 2
activity slots of its own a replica, so an estimate that a person waits for never waits for a finding pass. The short
writes on `inspection-writes` SHALL stay in the `main` queue group, so none waits for an inspection replica.

#### Scenario: A main worker keeps the short writes

- **WHEN** a worker starts with `WORKER_QUEUE_GROUP` set to `main`
- **THEN** it polls `inspection-writes` and does not poll `inspections`

#### Scenario: The rechecks and the comparison run in their own groups

- **WHEN** an Inspection reaches its `comparing` stage
- **THEN** its recheck activity is polled from `inspections` by an inspection replica, and its comparison is polled from
  `inspection-writes` by a main worker

#### Scenario: Two passes run at once by default

- **GIVEN** an inspection replica started with no `INSPECTION_CONCURRENCY`
- **WHEN** three Inspections reach their finding pass
- **THEN** two passes run on the replica and the third waits in `inspections`

#### Scenario: The setting raises the slots

- **GIVEN** an inspection replica started with `INSPECTION_CONCURRENCY=3`
- **WHEN** three Inspections reach their finding pass
- **THEN** all three run on the replica

#### Scenario: An estimate runs beside two finding passes

- **GIVEN** an inspection replica whose two `inspections` slots hold finding passes
- **WHEN** a person asks for an estimate of a small selection
- **THEN** the estimate starts at once in an `inspection-previews` slot
