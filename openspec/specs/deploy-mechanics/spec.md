# deploy-mechanics Specification

## Purpose
Define how CarlNotes verifies migrations, builds and deploys each service, and checks that a release is healthy.

## Requirements

### Requirement: The app service exposes a liveness route

The app service and the web service SHALL each answer `GET /api/health` on their own port with 200 and a JSON body
reporting that the process is up and naming the process that answered, `api` or `web`, so a request on the public domain
shows which service a path route reached. The route SHALL NOT query the database, and SHALL NOT require or resolve a
session, so that an unreachable database never presents as a dead instance. Northflank's health check reaches each
service by its port, so the web service answers the route on its own port whatever path routing sends `/api` to on the
public domain.

#### Scenario: A healthy process answers

- **WHEN** the platform requests `/api/health`
- **THEN** the app answers 200 with a JSON status body

#### Scenario: An unreachable database does not fail the check

- **WHEN** the process is running but no database connection can be made
- **THEN** `/api/health` still answers 200, so the platform leaves the instance alone rather than restarting it

#### Scenario: The web service answers its own check

- **WHEN** the platform requests `/api/health` on the web service's port
- **THEN** the web service answers 200 itself, with no request to the app service

#### Scenario: The body names the service that answered

- **WHEN** an operator requests `/api/health` on the public domain after the path routes are added
- **THEN** the body names the process `api`, because the `/api` prefix routes to the app service

### Requirement: Schema migrations are applied by a one-shot job

Pending migrations SHALL be applied by a script that runs once and exits, executed as a deploy job against the deployed
image before the new service rolls out. The container start command SHALL NOT apply migrations, so that instances
starting concurrently cannot race on the same migration.

The script SHALL apply only migrations the database has not already recorded, SHALL resolve the migration folder
relative to its own location instead of the working directory, and SHALL close its database connection so the job exits
on its own. After migrating, the script SHALL set the app role's `statement_timeout` to 30 seconds in the app's
database, as the request-capacity capability states, and a failure to set it, such as for a role without the privilege,
SHALL be logged without failing the job.

#### Scenario: A pending migration is applied once

- **WHEN** the job runs against a database missing the newest migration
- **THEN** that migration is applied, recorded, and the process exits

#### Scenario: An already-migrated database is untouched

- **WHEN** the job runs against a database that already records every migration in the journal
- **THEN** nothing is applied and the process exits successfully

#### Scenario: Starting the server does not migrate

- **WHEN** a container starts
- **THEN** it serves requests without applying any migration

#### Scenario: The job bounds the role's statements

- **WHEN** the job finishes migrating
- **THEN** the role's statements in the app's database are cancelled after 30 seconds

### Requirement: One migration mechanism serves local and production

Migrations SHALL be applied through the same script locally and in production, and that script SHALL depend only on packages present in the production image. It SHALL NOT depend on the `drizzle-kit` CLI, which is a dev dependency the production install prunes, or on a config file the image does not carry.

#### Scenario: The local command runs the deploy script

- **WHEN** a developer runs `bun run db:migrate`
- **THEN** it runs the same script the deploy job runs, against the database their environment points at

#### Scenario: The job runs from the production image

- **WHEN** the job runs on an image built with production dependencies only
- **THEN** it resolves its migrator and database driver without a missing-package failure

### Requirement: A deep health check proves the database responds

The app service and the web service SHALL each respond to `GET /api/health/deep` by running one trivial query with a
two-second limit. When the query succeeds, it SHALL respond 200 with a JSON body of the status, the query's latency in
milliseconds, and the connection pool's `totalCount`, `idleCount`, and `waitingCount`. When the query fails or runs
past the limit, it SHALL respond 503 with the status and the pool counts. The route SHALL NOT require or resolve a
session, SHALL be sent with `Cache-Control: no-store`, and SHALL NOT be traced. The liveness route `/api/health` SHALL
stay query-free, since the platform restarts the container on it, and a database outage SHALL NOT change its response.

#### Scenario: A healthy database passes the deep check

- **WHEN** a monitor requests `/api/health/deep` while the database is reachable
- **THEN** the response is 200 with the query's latency and the pool's three counts

#### Scenario: An unreachable database fails only the deep check

- **WHEN** the database stops answering
- **THEN** `/api/health/deep` responds 503 within about two seconds, and `/api/health` still responds 200, so the
  platform does not restart a healthy process

#### Scenario: The deep check reads no session

- **WHEN** a request to `/api/health/deep` brings a session cookie
- **THEN** no session is looked up, and the only query the request sends is the trivial one

### Requirement: The app listens on the configured port

The app service SHALL listen on the port the `PORT` environment variable names, and on 3000 if it is unset, so two api processes can run side by side on one machine and the platform can place a replica on the port it chooses. The server's export SHALL omit a fixed port and let Bun read the variable, and the Dockerfile SHALL keep exposing 3000 as the default.

#### Scenario: Two api processes on one machine

- **WHEN** a developer starts the api twice with `PORT=3000` and `PORT=3001`
- **THEN** both serve, each on its own port, against the same database and Redis

#### Scenario: The default is unchanged

- **WHEN** the api starts with `PORT` unset
- **THEN** it listens on 3000, as the Dockerfile and the Vite proxy expect

### Requirement: The api and the worker run as replicas within the pool rule

The app service, the web service, the temporal-worker service, and the film service SHALL each run as one or more
replicas, set in the platform, and the count SHALL respect the pool rule the request-capacity capability states: each
process sizes its own pool from the database's `max_connections`, the pool count, and its own pool shares, so a
replica count change SHALL set `DATABASE_POOL_COUNT` to the new sum of the pool shares of the processes that can hold
a pool at once, counting every service at its autoscaling maximum, and nothing else. The worker needs no coordination
beyond Temporal's own: each activity is handed to one worker, so a second worker replica is safe as it is. The api and
the web service hold no per-process limit or cache: every limit counts in Redis, the section order and the other
short-lived caches read through Redis, and the memory a process keeps is a fallback for a Redis outage alone.

#### Scenario: A second worker scans

- **WHEN** the worker runs as two replicas and the sweep dispatches twenty Scans
- **THEN** each Scan runs on exactly one replica, and the two replicas run up to the sum of their concurrency at once

#### Scenario: A second api serves

- **WHEN** the api runs as two replicas behind the platform's load balancer
- **THEN** a user's requests may reach either, and every limit, count, and session reads the same on both

#### Scenario: A third api replica sets the pool count

- **WHEN** the api's replica count goes from two to three, with every other count at the default
- **THEN** `DATABASE_POOL_COUNT` goes from 14 to 15, and every process's next start sizes its pool from that

#### Scenario: The web service counts in the pool

- **WHEN** the web service runs as two replicas beside two api replicas
- **THEN** the pool count holds one pool share for each of the four, beside the workers, their rolling overlap, the
  sweep, and the reset

#### Scenario: A third main worker replica adds two pool shares

- **WHEN** the main worker's replica count goes from two to three, with every other count at the default
- **THEN** `DATABASE_POOL_COUNT` goes from 14 to 16, because a main worker takes two pool shares

### Requirement: The budget reset runs as its own scheduled job

The monthly budget reset SHALL run as its own script, `bun run reset:monthly-budgets`, on a platform cron once a day
shortly after midnight UTC, under its own database lease, the same kind the sweep uses, so an overlapping reset exits
without doing the work. It SHALL NOT run inside the scheduled sweep. The README's process table SHALL name the job
beside the scheduler. Every other process Northflank starts, the Temporal worker, the sweep, the migrate, edge purge,
and docs embed jobs, SHALL likewise start through a root script, as the workspace-structure capability states.

#### Scenario: The reset runs apart from the sweep

- **WHEN** the reset job and a sweep run in the same minute
- **THEN** the sweep dispatches its Scans without waiting for a single key to be replaced, and the reset replaces keys
  without a sweep in its process

#### Scenario: A second reset exits

- **WHEN** a reset starts while another reset holds the lease
- **THEN** the second exits at once having replaced nothing

### Requirement: The runtime image includes ffmpeg

The root Dockerfile's runtime stage, which the app service, the web service, the worker, and the film service share,
SHALL install ffmpeg, so the worker can join and encode a Podcast Episode's audio, and the app can draw a cover,
transcode a chat recording, and encode a spoken reply to MP3 with the `libmp3lame` encoder. The build SHALL fail if
ffmpeg cannot be installed.

#### Scenario: The worker finds ffmpeg

- **WHEN** the worker's encode step runs in the deployed image
- **THEN** `ffmpeg` is on the path and encodes the Podcast Episode

#### Scenario: The app finds ffmpeg

- **WHEN** the app transcodes a recording or encodes a spoken answer
- **THEN** ffmpeg runs from the same image, and the reply encodes to MP3

### Requirement: The LiteLLM service alone holds the Gemini key

`GEMINI_API_KEY` SHALL be passed to the LiteLLM service: in `docker-compose.yml` beside `FIREWORKS_API_KEY` for local
development, and in the LiteLLM service's own settings in production. It SHALL be listed in `.env.example`. The app and
the worker SHALL NOT read it, and they SHALL reach Gemini only through the LiteLLM proxy.

#### Scenario: The local proxy has the key

- **WHEN** `bun run carl-up` starts the local services
- **THEN** the LiteLLM container has `GEMINI_API_KEY` in its environment

#### Scenario: The app runs without the key

- **WHEN** the app and the worker start with no `GEMINI_API_KEY` in their environment
- **THEN** they start normally, and a speech request through the proxy still succeeds

### Requirement: The app service exposes a readiness route that renders a page

The app service and the web service SHALL each respond to `GET /api/health/ready` by rendering the privacy page
in-process through the web server build, with no session lookup, database query, Redis command, or outgoing request.
It SHALL respond 200 with a JSON status body only if that render responds 200 within five seconds and is not marked as
rendered without a read it needs. Otherwise it SHALL respond 503 with a reason. A process that is draining after
SIGTERM SHALL respond 503 without rendering, as the drain requirement states. The response SHALL be sent with
`Cache-Control: no-store`.

#### Scenario: A server that renders is ready

- **WHEN** the platform requests `/api/health/ready` from a process whose web server build loaded
- **THEN** the privacy page renders, and the route responds 200 with a JSON status body

#### Scenario: A server that cannot render is not ready

- **WHEN** the web server build failed to import, or the privacy page renders with a status other than 200 or without
  a read it needs
- **THEN** the route responds 503 with a reason that names no internal path or error message, while `/api/health`
  still responds 200

#### Scenario: Readiness reads nothing outside the process

- **WHEN** `/api/health/ready` is requested with a session cookie while the database and Redis are unreachable
- **THEN** no session is looked up, no query or command is sent, and the route still responds 200

#### Scenario: The web service is ready while the app service is down

- **WHEN** the platform requests `/api/health/ready` on the web service's port while no `app` replica is running
- **THEN** the web service responds 200, because the privacy page reads nothing from any api

#### Scenario: A draining replica is not ready

- **WHEN** the platform requests `/api/health/ready` from a replica that has received SIGTERM
- **THEN** the route responds 503, and the platform sends the replica no new request

### Requirement: Readiness requests share one render

Requests to `/api/health/ready` within five seconds of a readiness render's start SHALL receive that render's result,
so the request rate never sets the render rate. A draining process is the exception: it SHALL respond 503 at once, as
the readiness route's requirement states.

#### Scenario: A flood of readiness requests renders once

- **WHEN** many requests reach `/api/health/ready` within five seconds
- **THEN** the privacy page renders once, and every request receives that render's result

### Requirement: A production api exits if its web server build cannot load

With `NODE_ENV` set to `production`, the api SHALL exit with a non-zero code before it listens, if the web server
build is missing or fails to import, whether it starts as the `app` service or as the `web` service. It SHALL first
log the error, report it to Sentry, and wait up to two seconds for the report to send. Outside production, the api
SHALL keep serving as the static-serving capability states.

#### Scenario: An undeclared package stops the boot

- **WHEN** the production image starts and the web server build imports a package the install did not link
- **THEN** the process logs the import error, reports it, and exits non-zero without listening on its port

#### Scenario: Development serves without a build

- **WHEN** `bun run dev:api` starts with no `apps/web/dist`
- **THEN** the api listens, and the api routes work

#### Scenario: The web service stops the same way

- **WHEN** the production image starts with `bun run web` and the web server build fails to import
- **THEN** the process logs the import error, reports it, and exits non-zero without listening on its port

### Requirement: A worker reports a startup failure before it exits

The Temporal worker SHALL report an error that stops it, including one raised before its polling loop starts, to
Sentry and wait up to two seconds for the report to send before it exits with a non-zero code.

#### Scenario: A worker that cannot connect is reported

- **WHEN** the worker starts and cannot connect to Temporal
- **THEN** the error is logged and reported to Sentry, and the process exits non-zero

### Requirement: The platform routes traffic to the app service by readiness

The `app` service's and the `web` service's Northflank health checks SHALL be the one set kept in
`infra/northflank/app-health-checks.json`: a startup check on `/api/health` with a grace period of at least three
times the measured boot time, a readiness check on `/api/health/ready`, and a liveness check on `/api/health`. A
replica of either service that has not passed readiness SHALL receive no traffic, so the previous replicas keep
serving.

#### Scenario: A broken rollout never serves

- **WHEN** a release starts replicas whose readiness check responds 503
- **THEN** the platform sends them no traffic, and the previous replicas keep serving every request

#### Scenario: A database outage restarts nothing

- **WHEN** the database stops responding while the replicas run
- **THEN** readiness and liveness both keep responding 200, so no replica is restarted or removed from traffic

#### Scenario: The web service runs the same checks

- **WHEN** the `web` service is created in Northflank
- **THEN** its startup, readiness, and liveness checks are the ones in `infra/northflank/app-health-checks.json`

### Requirement: CI runs the production image before a release

CI SHALL build the `web` and `worker` Docker targets on every pull request and every push into main. It SHALL run the
source reader in the worker image, then start the web image with settings that need no repository secret, against a
local Postgres the web image's own migrate script prepares, and request `/`, `/plans`, `/api/health`, and
`/api/health/ready`. The job SHALL fail if the source reader does not run, if the container exits, or if any of the
four responds with a status other than 200.

#### Scenario: A broken web build fails CI

- **WHEN** a pull request's web server build imports a package that `apps/web` does not declare
- **THEN** the image smoke job fails, naming the failed build step or the container's exit and its log

#### Scenario: A healthy build passes

- **WHEN** both images build and the web image starts
- **THEN** the source reader runs in the worker image, the home page, the plans page, liveness, and readiness each
  respond 200, and the job passes

### Requirement: The release waits for readiness before its next step

The `release-main` deploy steps for `app` and for `web` SHALL each complete only after the new replicas pass
readiness. A rollout whose replicas never become ready SHALL fail the run before every later step: the `web` deploy
for an `app` rollout, then the edge purge, the worker deploy, the film service deploy, and the docs sync.

#### Scenario: An unready rollout stops the run

- **WHEN** the new `app` replicas never pass readiness
- **THEN** the run fails at the deploy step, and the edge is not purged

#### Scenario: An unready web rollout stops the run

- **WHEN** the new `web` replicas never pass readiness
- **THEN** the run fails at the `web` deploy step, the edge is not purged, and neither the worker nor the film service
  is deployed

### Requirement: A migration that drops or renames says the previous release no longer reads it

A test SHALL fail a migration added from this change on that holds `DROP COLUMN`, `DROP TABLE`, or `RENAME` unless its
first comment says the previous release no longer reads what it removes, so a service rolled back one release still
runs against the schema. A column or a table SHALL be added in one release and removed in a later one.

#### Scenario: A rename with no comment fails the test

- **WHEN** a new migration renames a column and its first comment says nothing about the previous release
- **THEN** the test fails naming the migration

#### Scenario: A commented drop passes

- **WHEN** a new migration drops a column and its first comment says the previous release no longer reads it
- **THEN** the test passes

#### Scenario: The repository's migrations pass

- **WHEN** the test runs over the repository at this change
- **THEN** it passes

### Requirement: The public domain reaches the web service and the app service by path

The public domain SHALL reach the two services through Northflank path routing. The base path SHALL route to the `web`
service. The prefixes `/api`, `/mcp`, and the two oauth well-known paths SHALL route to the `app` service. Routes of a
higher priority SHALL send the public file paths after `/api` to the `web` service: the preview images, the podcast
covers, the favicons, the avatars, and the stored images. No path changes, so every Cloudflare cache rule SHALL keep
its meaning.

#### Scenario: A page comes from the web service and a browser's api read from the app service

- **WHEN** a signed-in user's browser loads a topic page and then reads `/api/topics/<id>`
- **THEN** the `web` service serves the page and its client files, and the `app` service answers the `/api` read

#### Scenario: Documents, feeds, and the docs reach the web service

- **WHEN** a request arrives for the sitemap, a feed, an llms file, a blog or release page, a path after `/docs/`, or
  a path after `/nightshift/`
- **THEN** the base path route sends it to the `web` service

#### Scenario: Preview images, covers, favicons, and avatars reach the web service

- **WHEN** a request arrives for a `preview.png` of a Topic, a profile, a Team, an invite, a Podcast Episode, or a
  Topic Post, or for a path after `/api/podcast-covers`, `/api/favicons`, `/api/avatars`, or `/api/team-avatars`
- **THEN** a higher-priority route sends it to the `web` service

#### Scenario: Stored images reach the web service

- **WHEN** a request arrives for a path after `/api/topic-images`, `/api/podcast-episode-images`,
  `/api/topic-podcast-episode-video-images`, `/api/topic-post-images`, or `/api/topic-post-body-images`
- **THEN** a higher-priority route sends it to the `web` service, so no image streams through the process that holds
  the chat streams

#### Scenario: The MCP server and every stream stay on the app service

- **WHEN** a client connects to `/mcp`, reads `/.well-known/oauth-authorization-server` or
  `/.well-known/oauth-protected-resource`, or opens a chat stream or a room stream
- **THEN** the `app` service answers

#### Scenario: A counted hop stays on the app service

- **WHEN** a podcast app requests a file after `/api/podcast-feeds`, or a browser posts a view or requests the audio
  or the film of a Podcast Episode
- **THEN** the `app` service answers and counts the play or the view with its place, as it does today

### Requirement: The public readiness check watches the service that renders pages

An exact route SHALL send `/api/health/ready` on the public domain to the `web` service, so the external monitor
watches the service that renders pages. The platform's own probes SHALL keep reaching each service by its port,
whatever the public routes say.

#### Scenario: The external monitor reaches the web service

- **WHEN** the external monitor requests `/api/health/ready` on the public domain
- **THEN** the `web` service answers with its own readiness render, although the `/api` prefix routes to `app`

#### Scenario: The platform still probes the app service

- **WHEN** the platform requests `/api/health/ready` on the `app` service's port
- **THEN** the `app` service answers with its own readiness render

### Requirement: Rolling back the web service is a routing change

The `app` service SHALL keep serving every path the `web` service serves. Rolling back SHALL be pointing the base path
back at the `app` service and removing the other routes, with no deploy.

#### Scenario: Rolling back is a routing change

- **WHEN** the base path is pointed back at the `app` service and the other routes are removed
- **THEN** every path responds from the `app` service as it did before the routes existed, with no deploy

#### Scenario: A path routed to the other service still gets its response

- **WHEN** a path the routes meant for one service reaches the other
- **THEN** it gets the response the first would have sent

### Requirement: The web service starts with no api origin set

The `web` service SHALL start with `API_ORIGIN` unset, so its page renders read the api of their own process, as the
ui-routing capability states. A value for `API_ORIGIN` SHALL be set only in the `web` service's own Northflank
variables and never in Doppler, where the `app` service would read it too and call itself over the network.

#### Scenario: A render does not wait on the app service

- **WHEN** the `app` service rolls out while the `web` service renders a public page
- **THEN** the render reads the `web` process's own api and is not cut by the rollout

#### Scenario: A release never renders against another build's api

- **WHEN** a release has deployed the new `app` replicas and the previous `web` replicas still serve
- **THEN** each page render reads the api of its own build, so a changed response contract fails no render

#### Scenario: An origin set for a trial stays on the web service

- **WHEN** an operator sets `API_ORIGIN` to try renders that read the `app` service
- **THEN** the value is in the `web` service's own variables, and the `app` service starts with none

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

### Requirement: The api drains before it stops

On SIGTERM the api, started as the `app` or the `web` service, SHALL drain before it exits. Its readiness route SHALL
respond 503 at once, and it SHALL keep answering for 5 seconds in production, so the platform stops routing to it
before it stops listening. Its event streams SHALL then end, so each client reconnects to another replica, and the
requests in progress SHALL finish. It SHALL flush its monitoring, analytics, and telemetry before it exits.

#### Scenario: A request in progress at a deploy completes

- **WHEN** a replica receives SIGTERM while an upload or a signup request is in progress
- **THEN** the request gets its normal response before the process exits

#### Scenario: A reply being streamed finishes

- **WHEN** a replica receives SIGTERM while it streams a chat reply that ends inside the drain limit
- **THEN** the reply streams to its end before the process exits

#### Scenario: An open room stream reconnects elsewhere

- **WHEN** a replica receives SIGTERM while a room's event stream is open on it
- **THEN** the stream ends, and the client's reconnect reaches a replica that is still ready

#### Scenario: Buffered events are sent

- **WHEN** a draining process holds analytics events, telemetry spans, or error reports it has not sent
- **THEN** it sends them before it exits

### Requirement: A drain has a limit

A draining api SHALL wait for its requests in progress no longer than `API_DRAIN_LIMIT_MS`, 120 seconds by default, and
SHALL then close the ones still open, flush, and exit, so the drain ends inside the platform's termination grace
and the flush is never lost to a kill. The flush SHALL run no longer than 10 seconds, and the drain's timers SHALL NOT
keep the process alive once their wait is over.

#### Scenario: A request that outlasts the limit is closed

- **GIVEN** a drain limit of 120 seconds
- **WHEN** a request is still in progress 120 seconds after the replica stopped listening
- **THEN** the request is closed, the buffered events are sent, and the process exits

#### Scenario: A flush that never finishes still lets the process exit

- **GIVEN** a replica whose database pool is still opening a connection, so the pool never finishes ending
- **WHEN** the replica drains with no request in progress
- **THEN** the process exits 10 seconds after the flush started, not at the drain limit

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

### Requirement: The web service runs two to four replicas that scale on cpu

The `web` service SHALL run at least two replicas and at most four, scaling on cpu at 70 percent, the shape the `app`
service has.

#### Scenario: A burst of renders adds a web replica

- **WHEN** the `web` replicas' cpu stays above 70 percent
- **THEN** the platform adds a replica, up to four

#### Scenario: A quiet hour keeps two

- **WHEN** the `web` replicas are idle
- **THEN** two replicas keep running, so a rollout or a lost node never leaves the base path without a replica

### Requirement: The film service and the main worker scale on their demand gauges

The film service SHALL scale from one to four replicas on the film demand gauge, with the threshold at one film
replica's slots. The `temporal-worker` service, which runs the `main` queue group, SHALL scale from two to four replicas
on the scan demand gauge. Both gauges are the ones the worker serves at its Prometheus endpoint, as the
performance-telemetry capability states. If the platform's plan has no custom metric autoscaling, both services SHALL
scale on cpu at 70 percent instead.

#### Scenario: A film backlog adds film replicas

- **WHEN** more films wait in the film queue than the running film replicas have slots for
- **THEN** the film service scales out, up to four replicas, and no other service changes

#### Scenario: An idle film service runs one replica

- **WHEN** no film renders and the film queue is empty
- **THEN** the film service runs one replica

#### Scenario: A scan backlog adds main workers

- **WHEN** first Scans queue faster than two main workers finish them
- **THEN** the `temporal-worker` service scales out, up to four replicas

#### Scenario: A plan without custom metrics scales on cpu

- **WHEN** the platform's plan cannot scale on a custom metric
- **THEN** the film service and the `temporal-worker` service each scale on cpu at 70 percent within the same ranges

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

### Requirement: The LiteLLM service alone holds the code inspection key

`CODE_INSPECTION_API_KEY`, one dedicated Anthropic key, SHALL be set on the LiteLLM service alone: in
`docker-compose.yml`, which local development and CI both start, on the Northflank `litellm` service, and in Doppler
dev and prd. It SHALL be listed in `.env.example`. The app and the worker SHALL NOT read it and SHALL reach Claude only
through the proxy. The LiteLLM service SHALL take the key and the `health-inspection-*` aliases in the release that
adds inspections.

#### Scenario: The local proxy has the key

- **WHEN** `bun run carl-up` starts the local services
- **THEN** the LiteLLM container has `CODE_INSPECTION_API_KEY` in its environment

#### Scenario: The worker runs without the key

- **WHEN** the app and the worker start with no `CODE_INSPECTION_API_KEY` in their environment
- **THEN** they start normally, and an Inspection's finding pass still reaches `health-inspection-performance-full`
  through the proxy

### Requirement: Every inspection alias bills the code inspection key with no fallback key

Every `health-inspection-*` and `code-inspection-model*` alias in `litellm-config.yaml` SHALL set `api_key:
os.environ/CODE_INSPECTION_API_KEY`. `docker-compose.yml` and `infra/litellm/Dockerfile` SHALL start the proxy with
`ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` unset, so the proxy has no other Anthropic key to fall back to. A missing
or rejected key SHALL fail the call with a message that names `CODE_INSPECTION_API_KEY`.

#### Scenario: The proxy has no key to fall back to

- **WHEN** `bun run carl-up` starts the local services, or the `litellm` service starts in production
- **THEN** the proxy process has no `ANTHROPIC_API_KEY` and no `ANTHROPIC_AUTH_TOKEN`

#### Scenario: A missing key fails the call by name

- **GIVEN** a proxy started with no `CODE_INSPECTION_API_KEY`
- **WHEN** an Inspection's finding pass calls `health-inspection-performance-full`
- **THEN** the call fails with a message that names `CODE_INSPECTION_API_KEY`
- **AND** no other Anthropic key is billed

#### Scenario: A rejected key fails the call by name

- **GIVEN** a proxy whose `CODE_INSPECTION_API_KEY` Anthropic rejects
- **WHEN** an Inspection's architecture read calls `health-inspection-performance`
- **THEN** the call fails with a message that names `CODE_INSPECTION_API_KEY`

### Requirement: Each inspection alias sets its reasoning effort in the proxy's config

Each inspection alias SHALL set its reasoning effort in `litellm-config.yaml` as `reasoning_effort`, which the proxy
sends as `output_config.effort`. The full read aliases, `health-inspection-<kind>-full`, and the script aliases SHALL
run at `high`. The other `health-inspection-*` aliases SHALL run at `xhigh`, or `high` on a model without it. Every
`health-inspection-*` call SHALL ask for 64,000 output tokens. No inspection or script call SHALL send an effort.

#### Scenario: The full read runs at high with room to think

- **WHEN** an Inspection's finding pass calls `health-inspection-performance-full`
- **THEN** Anthropic receives `output_config.effort` of `high` and a `max_tokens` of 64,000

#### Scenario: The architecture read runs at xhigh

- **WHEN** an Inspection's architecture read calls `health-inspection-performance`
- **THEN** Anthropic receives `output_config.effort` of `xhigh` and a `max_tokens` of 64,000

#### Scenario: A call with an output format keeps the alias's effort

- **WHEN** a recheck calls `health-inspection-performance` with its output format
- **THEN** Anthropic receives an `output_config` that holds both the format and the effort `xhigh`

#### Scenario: The script runs at high and falls back to Claude Opus 5.5

- **GIVEN** a script call to `code-inspection-model` that Claude Fable 5.2 fails after its retries
- **WHEN** the router falls back
- **THEN** `code-inspection-model-fallback` serves it on Claude Opus 5.5 at `high`

#### Scenario: No inspection call sends an effort

- **WHEN** an inspection or a script call is sent
- **THEN** it holds no reasoning effort and no provider option that sets one

### Requirement: A model swap restarts the LiteLLM service with no app deploy

Swapping the model of a `health-inspection-*` alias SHALL be a change to `litellm-config.yaml` and a restart of the
proxy, with no app deploy. In development `bun run litellm:restart` SHALL recreate the proxy container. In production
the Northflank path rule on `litellm-config.yaml` and `infra/litellm/Dockerfile` SHALL rebuild and restart the
`litellm` service alone.

#### Scenario: A pushed config change restarts the proxy alone

- **WHEN** a push changes the model and the four prices of `health-inspection-performance` in `litellm-config.yaml`
- **THEN** the `litellm` service rebuilds and restarts with the new model
- **AND** no app or worker deploy is needed for the new model to take the alias's calls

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

### Requirement: In-flight Inspections retain their workflow behavior

Every workflow change behind `patched("inspection-partial-reports")` SHALL preserve the command sequence and interpretation of earlier histories. Existing Inspections finish on their previous path through deployment. Newly started Inspections use the revised behavior. Never use queue labels in code. Replaying a recorded pre-change history SHALL cause no incompatibility or external side effect.

#### Scenario: Deploy during an Inspection

- **WHEN** a workflow started before the change continues on an updated worker
- **THEN** the recorded pre-change history replays deterministically and that execution follows its legacy path

#### Scenario: Start after deployment

- **WHEN** a new workflow starts on an updated worker
- **THEN** publish its report before recording and use durable timers if spending must pause

### Requirement: Inspection faults are configurable only in tests and development

An optional setting SHALL independently control simulated transient failures for Inspection object storage, Postgres and model attempts. Accept rates from zero through one inclusive only in tests and development. When set in production, including zero or an empty value, every worker SHALL refuse to start before polling. Without the setting, inject nothing.

#### Scenario: Mixed faults

- **WHEN** a whole Inspection of each kind runs with all three rates at five percent and a reproducible seed
- **THEN** each kind encounters each injected failure, publishes its verified issues and never charges a completed step twice

#### Scenario: A production process inherits the setting

- **WHEN** any production queue group starts with the setting present
- **THEN** startup fails before the worker polls or dispatches work

#### Scenario: A malformed setting

- **WHEN** development configuration contains an invalid rate or unknown field
- **THEN** reject it before accepting work

#### Scenario: An ordinary deployment

- **WHEN** the setting is absent
- **THEN** do not simulate errors on any call

### Requirement: The runtime image includes the source reader binary

The Dockerfile's `source-reader` stage SHALL work out the crate's tag from the same files CI hashes, pull
`ghcr.io/doubleoevan/carlnotes/source-reader` at that tag, check the layer's sha256 against the manifest and run the
binary for the crate's version. If the image is missing, has no build for the build's architecture, cannot be read
within a minute or fails a check, the stage SHALL compile the binary from the locked crate with the toolchain that
`rust-toolchain.toml` pins. The `web` and `worker` targets SHALL copy only the binary to the path the setting defaults
to and run it. The build SHALL fail if the binary can be neither pulled nor compiled.

#### Scenario: The inspection worker finds the binary

- **WHEN** an inspections replica starts from the worker image with no setting for the binary's path
- **THEN** a read starts the binary at the default path

#### Scenario: The crate's source stays out of the image

- **WHEN** the web or worker image is built
- **THEN** it holds the binary and none of the crate's source, rules or build output

#### Scenario: The image smoke runs the binary

- **WHEN** CI runs the production image before a release
- **THEN** the smoke runs the binary inside the web and the worker image and fails if it does not start in either

#### Scenario: A replica without the binary

- **WHEN** an inspections replica starts and the binary is missing or does not run
- **THEN** the replica reports a startup failure and polls nothing

#### Scenario: A published binary is pulled

- **WHEN** GHCR holds the crate's tag with a build for the build's architecture
- **THEN** the stage pulls the binary, checks its digest and version, and compiles nothing

#### Scenario: A missing image compiles the crate

- **WHEN** GHCR has no image at the crate's tag, or rejects an anonymous pull
- **THEN** the stage compiles the crate, deletes the toolchain and cargo's output in the same step, and the build
  passes

#### Scenario: A binary of another version is not used

- **WHEN** the pulled binary prints another version than the crate's `Cargo.toml`
- **THEN** the stage deletes it and compiles the crate

### Requirement: The inspection worker hash covers the source reader

The inspection worker hash SHALL cover the source reader binary, so a change to the crate alone deploys the
inspection service.

#### Scenario: A crate-only change deploys the inspection service

- **WHEN** a push changes one rule file of the crate and nothing else
- **THEN** the release deploys the inspection service

#### Scenario: A push outside the closure and the crate

- **WHEN** a push changes neither the inspection closure nor the crate
- **THEN** the hash is unchanged and running passes continue

### Requirement: CI publishes the source reader binary by the hash of its crate

On a push to main, CI SHALL publish an image that holds only the source reader's binary to
`ghcr.io/doubleoevan/carlnotes/source-reader`, built in release mode for linux/amd64 on a glibc no newer than the
runtime image's, after the crate's tests pass and the binary runs in the runtime image's base. The tag SHALL be a
sha256 of the path and bytes of every file in `crates/source-reader/` but cargo's output. The job SHALL build only if
GHCR lacks the tag, and SHALL pass if it skips.

#### Scenario: A crate change publishes a new tag

- **WHEN** a push to main changes a rule file of the crate
- **THEN** the job runs the crate's tests, builds the binary, and publishes it under the new tag

#### Scenario: An unchanged crate skips the build

- **WHEN** a push to main changes no file of the crate and GHCR holds its tag
- **THEN** the job builds nothing and passes

#### Scenario: A push after a cancelled run still publishes

- **WHEN** a push's CI run was cancelled before it published, and the next push changes no file of the crate
- **THEN** the next push's job finds the tag missing from GHCR, builds the binary and publishes it

### Requirement: Only a job that runs none of the crate's code writes the source reader's tag

The job that builds and tests the source reader SHALL hold no token that writes packages. A separate job that runs
none of the crate's code SHALL publish the binary that job built.

#### Scenario: The crate's code holds no package write token

- **WHEN** the crate's tests and build run, on a pull request or a push to main
- **THEN** their job's token reads packages and writes none, and only the publish job, which runs none of the crate's
  code, writes the tag

### Requirement: A pull request tests a source reader change without publishing

On a pull request, CI SHALL build and test the source reader only if the pull request changes the crate, the tag
script, the fallback script, the Rust setup action or the CI workflow. It SHALL publish nothing, and SHALL pass if it
skips.

#### Scenario: A pull request tests without publishing

- **WHEN** a pull request changes the crate
- **THEN** the job runs the crate's tests and builds the binary, and GHCR gets no new tag

#### Scenario: A pull request with no Rust change skips

- **WHEN** a pull request changes only the web app
- **THEN** the job builds nothing and passes

### Requirement: CI starts the release after the source reader's image is ready

After a push to main, CI's `start-release` job SHALL start Northflank's `release-main` through Northflank's API once
the source reader's build and publish jobs have published, skipped or failed, and SHALL wait for no other job. The
Northflank API token SHALL be a secret of the `production` environment, which only main deploys to. `release-main`
SHALL have no push trigger, and no Northflank build service SHALL build on push. A run started by hand in the
Northflank console SHALL remain possible.

#### Scenario: The release builds after the binary is published

- **WHEN** a push to main changes the crate
- **THEN** the release starts only after the publish job has published the new tag, and its worker build pulls
  that binary

#### Scenario: A failing check does not hold the release back

- **WHEN** a push to main fails the gate or the image smoke job
- **THEN** `start-release` still starts the release once the source reader's jobs have finished

#### Scenario: A failed source reader job still releases

- **WHEN** the `source-reader` job or the publish job fails on a push to main
- **THEN** `start-release` starts the release, and the worker build compiles the crate

#### Scenario: A hand-started run deploys main

- **WHEN** someone runs `release-main` from the Northflank console
- **THEN** the run builds and deploys the newest commit on `main`

#### Scenario: A missing token starts no release

- **WHEN** the `NORTHFLANK_API_TOKEN` secret is unset and a commit reaches main
- **THEN** `start-release` warns that it started no release and passes

#### Scenario: A freeze skips the release

- **WHEN** the repository variable `RELEASE_FREEZE` is `true` and a commit reaches main
- **THEN** CI skips `start-release` and no release run starts

### Requirement: A release starts both builds together

Each `release-main` run SHALL build the newest commit on main, and its worker and web builds SHALL start together in
one parallel step, so both read main at the same moment.

#### Scenario: Both builds of a release start together

- **WHEN** a release run starts its builds
- **THEN** the worker build and the web build start in one parallel step, each from the newest commit on main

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

### Requirement: Each service runs an image built for it

`release-main` SHALL build the `worker` target on the `build` service and the `web` target on the `build-web` service.
It SHALL run the jobs on the worker build, deploy `app` and `web` from the web build, and deploy the workers from the
worker build.

#### Scenario: The web services run the web build

- **WHEN** a release deploys `app` and `web`
- **THEN** both deploy the build of `build-web`

#### Scenario: The workers run the worker build

- **WHEN** a release runs the migration and deploys `temporal-films` and `temporal-worker`
- **THEN** each runs the build of `build`

### Requirement: Migration replay gates production builds
The start-release job SHALL require a successful isolated migration replay.

#### Scenario: Failed or skipped replay
- **WHEN** replay fails, is cancelled or is skipped
- **THEN** no release is started
