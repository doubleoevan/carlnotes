# Deployment

## Prompt registry

Git is the source of truth for prompt wording (`packages/models/prompts/*.md`).
`prompts:sync` pushes that wording to Langfuse as the `production` version that each prompt is served from. The sync is
idempotent: an unchanged prompt creates no new version. It needs `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` set.
`--candidate` uploads under the `candidate` label instead and leaves the served `production` label alone until someone
promotes the version in Langfuse by hand. The deploy job runs that form, while the two scripts below write `production`
directly.

Each Doppler config points at its own Langfuse project. The `doppler run` call picks the environment, so there is one
script per environment: `prompts:sync` for dev and `prompts:sync:prd` for production. The script names the environment
in its summary line, since a run against dev otherwise reads like a run against production:

```bash
bun run prompts:sync
```

```bash
bun run prompts:sync:prd
```

## MCP view bundles

A host locks to the MCP view resource a tool named when the host connected, so an old version has to keep working after
a deploy. `bun run mcp-views:freeze` stores the current version in object storage, then raises it. It builds the current
bundle, uploads its script and stylesheet, adds the version to `packages/contracts/mcpViewVersions.json`, and raises
`MCP_VIEW_VERSION` in `packages/contracts/mcpViews.ts`. Run it under production credentials and commit both files with
the change that ships the new MCP views:

```bash
doppler run --config prd -- bun run mcp-views:freeze
```

`--bundle <folder>` stores a bundle built in another checkout, with `bun run --cwd apps/web build:mcp-views`.
`--mcp-views search,topic` names the MCP views that bundle holds, if they differ from the current ones.

The api reads a stored bundle once and keeps it in memory. If the read fails, the api reports the failure, serves the
current bundle for that request, and tries again on the next read.

`MCP_VIEW_FILM_PLAYBACK` decides where an MCP view's film plays. It is off unless set to `true`. While it is off, a
podcast episode's film links to the film player on its page. While it is on, the MCP view's data includes the film's
video and captions urls under the caller's play token, and the film plays in the host's frame with no
picture-in-picture or fullscreen. Turn it on in a Doppler config once a host is known to play video in its frame, and
update the film sentence on the docs page `account/add-to-ai.md` in the same change.

## Container image

Every service builds from the repo-root `Dockerfile`, which has one target for each kind of service. Each image starts
under `doppler run`. The LiteLLM proxy is a separate service with its own image in `infra/litellm/`.

| Target | Services | Holds | Builds |
|---|---|---|---|
| `web` | `app`, `web` | the api, the packages, the source reader's binary, the built web app and component browser, and the built docs site | the web app, Storybook, and the docs site |
| `worker` | `temporal-worker`, `temporal-films`, `temporal-film-backfill`, `temporal-inspections`, every job and cron job | the api and the worker, the packages, and the source reader's binary | nothing: it compiles neither the web app nor the docs |
| `all-services` | any service, for a build service with no target set and for a local build | both | both |

Each target copies the root `package.json`, `bun.lock`, and every workspace's `package.json` before the install, so
that layer caches until a dependency changes. The `worker` image keeps `apps/api`, because the edge purge job runs
`apps/api/edgeCache.purge.ts`, and the docs markdown, which the docs embed job reads. Build the web image with:

```bash
docker build --platform=linux/amd64 --target web --build-arg VITE_TURNSTILE_SITE_KEY=<site-key> --build-arg VITE_POSTHOG_KEY=<project-key> --build-arg VITE_POSTHOG_HOST=<host> -t carlnotes-web .
```

Set `VITE_TURNSTILE_SITE_KEY`, `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` and the
[browser monitoring settings](#checking-telemetry) at build time on the `build-web` service. Vite includes those
public values in the browser bundle. Keep upload credentials in the deployment builder's secret mount. The `build`
service builds the `worker` target, which reads none of them.

`--platform=linux/amd64` matters on Apple Silicon. The Doppler CLI is copied from `dopplerhq/cli:3.77.0`, which
publishes amd64 only.

### Vue and Svelte checks

Deploy the reader image and worker with matching rules. The first selected component read can refresh an
older line-only baseline. No migration or backfill is required. Include the Performance findings prompt
and its component fragment in the normal post-deploy prompt sync. Measure the current limit in a fresh 8 GiB
Linux container per kind with two slots, static checks, a snapshot child and 450 MB of idle worker usage.
Keep three repetitions and report peak memory and wall time. See [telemetry coverage](telemetry-coverage.md#component-reads).

Run each combination in a fresh, network-disabled container with the release binary. For example,

```sh
bun run benchmark:inspection-reader --path evals/inspection-findings/repositories/event-tickets/tree --kind performance --scaled --size-mb 345 --slots 2 --static-checks --snapshot-child --idle-worker-mb 450 --runs 3 --json
```

For SvelteKit, substitute `library-loans` for `event-tickets`. For the mixed read, use
`evals/inspection-findings/repositories`. Repeat with `quality`, `security` and `upgrades`.
Verify `outcome`, `completedRuns` and `missingMeasurements` in the JSON. The command also returns
success when a size step stops for insufficient headroom.

All 12 combinations completed. The slowest step took 33.435 seconds against a 45-second limit.
The largest process tree used 375.25 MiB of 384 MiB. The highest container peak was 3.20 GiB of 4 GiB.

The table gives the highest values across both slots and all three trials on Linux arm64. Each slot
read the complete tree. Peak process memory uses decimal MB, with a limit of 384 MiB (402.65 MB).

| Tree | Kind | Bytes | Mapped files | Slowest step (ms) | Peak process tree (MB) | Container (GiB) |
|---|---|---:|---:|---:|---:|---:|
| Nuxt | Performance | 345,023,410 | 143,300 | 33,435 | 325.2 | 2.91 |
| SvelteKit | Performance | 345,008,412 | 132,048 | 19,728 | 259.2 | 2.88 |
| Mixed | Performance | 345,833,562 | 76,162 | 29,914 | 307.8 | 2.60 |
| Nuxt | Quality | 345,023,410 | 143,300 | 17,683 | 334.9 | 2.78 |
| SvelteKit | Quality | 345,008,412 | 132,048 | 10,714 | 393.5 | 3.02 |
| Mixed | Quality | 345,428,115 | 77,381 | 22,887 | 307.1 | 3.20 |
| Nuxt | Security | 345,023,410 | 143,300 | 22,515 | 324.3 | 2.31 |
| SvelteKit | Security | 345,008,412 | 132,048 | 17,763 | 254.9 | 2.61 |
| Mixed | Security | 345,896,544 | 76,384 | 21,955 | 304.9 | 2.46 |
| Nuxt | Tech Stack | 345,023,410 | 143,300 | 16,647 | 331.0 | 2.58 |
| SvelteKit | Tech Stack | 345,025,773 | 121,671 | 10,465 | 270.1 | 2.75 |
| Mixed | Tech Stack | 346,158,152 | 67,744 | 23,455 | 313.7 | 3.06 |

The local Linux arm64 release target occupied 301 MiB, including a 21.5 MB binary. This measures the
release target, excluding downloaded crates and the debug build. Check the native linux/amd64 job's
disk and worker timings before production rollout. An early run under emulation timed out after two
repetitions. Emulation on Apple Silicon cannot verify native worker performance.

### The source reader's binary

No Northflank build compiles Rust. The source reader, the Rust binary that reads source files for an Inspection, is
built and published by CI:

1. CI's `source-reader` job works out the crate's tag with `bun scripts/sourceReaderImage.ts tag`: a sha256 over the
   path and bytes of every file in `crates/source-reader/`, which holds `Cargo.lock` and `rust-toolchain.toml`.
2. On a push to `main`, the job asks GHCR for `ghcr.io/carlnotes/carlnotes/source-reader:<tag>`. If the tag is
   missing, the job runs the crate's tests, builds the release binary for linux/amd64 on Ubuntu 24.04, whose glibc is no
   newer than the runtime's Debian 13, runs it with `--version` in the runtime's base image, and hands it to the
   `publish-source-reader` job, which publishes an image that holds only the binary. That job runs none of the crate's
   code and alone holds a token that writes packages. If the tag exists, it builds nothing and passes. On a pull request
   the job builds and tests a change to the crate, its toolchain setup, the tag script, or the workflow, and publishes
   nothing.
3. The Dockerfile's `source-reader` stage works out the same tag from the same files and pulls that image with
   `bun scripts/sourceReaderImage.ts pull`. It checks the layer's sha256 against the manifest and runs the binary for
   the crate's version. A missing image, a private package, a failed check, or a pull that takes over a minute runs
   [scripts/compile-source-reader.sh](../../scripts/compile-source-reader.sh) instead. The script installs a pinned
   rustup and the toolchain that `rust-toolchain.toml` names, compiles the crate, and deletes the toolchain and cargo's
   output in the same step, so a deploy never fails on the image. The script's log line
   `compiling the source reader, because its image could not be pulled` shows that a build took this path.
4. The `web` and `worker` targets copy the binary to `/app/crates/source-reader/target/release/source-reader` and run it
   with `--version`. The sweep runs it to estimate a scheduled read of a selection up to 50 MB, and the inspections
   worker runs it for every other estimate and for every Inspection. That is the default path, so set
   `SOURCE_READER_PATH` only to run another build. The inspections worker runs the binary with `--version` at its start
   and stops if the binary is missing or its rules version differs from the code's.

Ruby support adds about 41 seconds to the reader's tests and 23 seconds to a release build for linux/amd64. Both crates
were measured on 2026-12-25, side by side with four jobs each: `main`'s crate with C#, Vue and Svelte, and the same
crate with Ruby. Each value is from one run.

| Measure | With C#, Vue and Svelte | With Ruby |
| --- | ---: | ---: |
| `cargo test --locked` from a clean build directory | 124.7 s, 1,348 MiB peak | 165.7 s, 1,552 MiB peak |
| `cargo build --release --locked` from a clean build directory | 116.5 s, 1,728 MiB peak | 111.7 s, 1,866 MiB peak |
| Both commands with the dependencies built | 156.8 s | 186.2 s |
| A release build in a linux/amd64 container on the same Mac, four cores and 7 GB | 151 s, 2.61 GB peak | 174 s, 2.84 GB peak |
| Release binary on macOS | 47.2 MB | 51.0 MB |
| The reader's own peak memory at 345 MB of this repository's files | 165 MB | 153 MB |

The binary takes 53.1 MB for linux/amd64, 3.9 MB more than before. The packed tables of the NuGet packages, which only
a Tech Stack read opens, are 18.6 MB of it. The first two rows give the largest process, and the container row the whole
container. The container compiled the crates that the Mac already held, so its time leaves out the downloads of the
Dockerfile's fallback compile.

The Ruby grammar comes from its Git repository at a pinned commit, because the released version writes past a buffer.
The first build on a machine downloads 320 MB of history, which takes about three minutes. CI keeps it in the cache of
the `source-reader` job. The fallback compile in the Dockerfile downloads it each time.

The first three rows are from an 18-core laptop. CI's `source-reader` job took 9 minutes and 46 seconds for the crate
with C#, Vue and Svelte, 527 seconds of them for both commands. With Ruby the clean builds take 15% longer on the
laptop, so the job needs about 11 minutes, and about three more on its first run. Its limit is 30 minutes and its runner
has 7 GB. The first push that changes the crate is the proof, so read the job's duration in that run.

A reader change reaches production in one push: CI publishes the new tag before it starts the release, and the release
builds the `worker` image that pulls it. Because the tag is a hash of the crate's files, a Dockerfile that builds a
commit can only pull the binary of that commit's crate. A pull request that changes the crate passes CI's tests, but
the image of that crate first exists after the push to `main`.

The image smoke test boots a built image the way production does, with no secrets. CI's `image-smoke` job builds the
`web` and `worker` targets on every pull request and every push to `main`, then runs
[scripts/image-smoke.sh](../../scripts/image-smoke.sh) with both. The script runs the source reader in both
images as the inspections worker does at its start. It starts Postgres with pgvector and Neon's WebSocket proxy on one
Docker network, migrates the empty database from the web image, and starts the api with `NODE_ENV=production` and
dummy settings. It fails if the source reader does not run, if the api exits, never responds to `/api/health` within
90 seconds, or responds with anything but 200 for `/`, `/plans`, `/api/health`, or `/api/health/ready`, and it prints
the containers' logs on failure. The same steps run locally against an `all-services` image built with Cloudflare's
public always-pass Turnstile key:

```bash
docker build --build-arg VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA -t carlnotes-smoke:local .
```

```bash
bun run smoke:image carlnotes-smoke:local
```

### Build disk and time

Each target measured on December 18, 2026 on a fresh BuildKit builder with no cache, on an Apple Silicon Mac, with the
image exported inside the builder. The disk is the builder's peak use, sampled each second. Northflank's builders are
slower and count more against their disk, so compare the rows with each other, not with Northflank's limit.

| Build | Time | Disk peak |
|---|---|---|
| Before: one image for every service, with the Rust stage | 101 s | 9.33 GB |
| `worker`, the binary pulled | 78 s | 4.46 GB |
| `worker`, the crate compiled by the fallback | 100 s | 4.70 GB |
| `web`, the binary pulled | 106 s | 8.35 GB |
| `web`, the crate compiled by the fallback | 143 s | 8.53 GB |

The `web` row with the pull was measured before the `web` target held the binary, which adds one layer of 18 MB. On
Northflank the one image filled the 16 GB disk once the Rust stage was added, and built in about seven minutes on
32 GB. The `worker` image needs about half the old image's disk even when it compiles, so it would fit in 16 GB. The
`web` image needs about nine tenths of it, the part that was already near 16 GB before Rust. Both build services keep
32 GB as headroom.

`DATABASE_WS_PROXY` points the database driver at the proxy. The image smoke test and the separate Smoke workflow
each use an isolated database and proxy. Production connects directly to Neon.

## Shared dev database

Doppler `carlnotes/dev` points to `carlnotes_dev` on Neon branch `dev-clean-2026-12-19`. The branch
`dev-archive-2026-12-19` preserves the original `neondb`, including its old ledger, unclaimed tables, columns
and values outside committed migrations. The two active feature databases branched from that archive.
Before switching dev, wait for every copy process to exit and confirm that the final verification succeeded.
For rollback, stop dev writers, point dev's `DATABASE_URL` at the archive's pooled `neondb` connection and
restart the consumers. Writes after the switch are disposable. Leave both branches intact.

Run `bun run db:worktree` in a feature checkout before running migrations. For shared dev, fetch main and run
`bun run db:migrate` on main with Docker available. The migrator checks the database and Neon branch before writing.
The read-only check after migration and the nightly Dev schema report compare the ledger prefix against an isolated
replay. Lag alone is informational. A mismatched receipt or schema fails the check. Pull requests use only local
Postgres with pgvector. They receive no hosted database credentials.

## Note badge rollout

Deploy both badge readers before switching writes. Leave `TEAM_NOTE_BADGES_ENABLED` unset on the first release.
Migration 0269 keeps account invalidation until every app and web replica runs the Team-aware reader.
After verifying both services, set `TEAM_NOTE_BADGES_ENABLED=true` on the migration job and run it again.
This inserts the persistent `mode:team-note-badges` marker. The isolated test database enables it automatically.
Confirm a shared note edit and a comment refresh both Teams. A private edit should refresh the owner alone.

Before rolling back either reader, unset the job setting, remove the marker and renew the shared version together.
The shared change prevents an older reader from using an entry cached before the rollback.

```sql
BEGIN;
DELETE FROM badge_versions WHERE scope = 'mode:team-note-badges';
INSERT INTO badge_versions(scope) VALUES ('shared') ON CONFLICT (scope) DO UPDATE SET version=gen_random_uuid();
COMMIT;
```

## Release jobs

After a push to `main`, CI requires a successful `migration-replay` and waits for the `source-reader` and
`publish-source-reader` jobs. Then `start-release` calls Northflank's
`POST /v1/projects/carlnotes-prd/workflows/release-main/runs` with the `NORTHFLANK_API_TOKEN` secret of the `production`
environment, which only `main` deploys to. A failed source reader job still permits a release. That build compiles the crate.
`release-main` has no push trigger, and neither build service builds on push. A newer push cancels the older run's CI,
and its own `start-release` starts the release of the newer commit. Without the secret, `start-release` warns and
passes, and no release starts.

The workflow builds the newest commit on `main` twice at once, the `worker` target on `build` and the `web` target on
`build-web`, so both read `main` at the same moment, and runs the migration job against the worker build. Only then does it
deploy `app`, then `web`, from the web build, purge the edge, run the `inspections-release` job, deploy `temporal-film-backfill`, `temporal-films`
and `temporal-worker` from the worker build, and finish with the docs embed. So new code never meets an old schema. Each
deploy step waits up to ten minutes for its replicas to run, and a rollout that never runs fails the workflow before the
next step. The workflow's definition is [infra/northflank/release-main.json](../../infra/northflank/release-main.json).
To redeploy `main` by hand, run `release-main` from the Northflank console.

No deploy step releases `temporal-inspections`. The `inspections-release` job (`bun run inspections:release`) runs on
the release's build and computes its inspection worker hash: a sha256 over every file the inspection worker reaches from
`apps/worker/temporal.ts` and `apps/worker/inspectionWorkers.ts`, with `bun.lock`, the `Dockerfile`, `.bun-version`, the
workspace manifests, the patches, the migrations journal, and the ids of the keys in `ENCRYPTION_KEYS`, never the
keys. It reads the hash the running replicas serve at `http://temporal-inspections:9464/inspection-worker-hash`. An
equal hash from a completed deployment skips the deploy, so a push that changes nothing the inspection worker runs never
stops a finding pass, and a key rotation still deploys. Any other Doppler change that the inspection worker reads needs
a restart of `temporal-inspections`. Otherwise the job deploys the build's commit through the Northflank API and waits
up to ten minutes for the deployment to complete and a replica to serve the new commit. A hash that cannot be read
deploys. A failed deployment or a timeout fails the job, which stops the release before `temporal-films` and
`temporal-worker`. The job runs after the migration, so a new replica reads the new schema, and before
`temporal-worker`, so an inspection replica polls `inspections` before the old main workers stop polling it.

The `app` and `web` services share one set of startup, readiness, and liveness checks,
[infra/northflank/app-health-checks.json](../../infra/northflank/app-health-checks.json), the `healthChecks` body of
Northflank's `PATCH /v1/projects/carlnotes-prd/services/deployment/app` and of the same call for `web`. Startup polls
`/api/health` every 10 seconds for up to two minutes. Readiness polls `/api/health/ready` every 10 seconds and takes a
replica out of traffic after three misses. Liveness restarts a replica after six missed `/api/health` polls. Both
Northflank files are applied by hand, with the Northflank CLI or console. Apply `release-main.json` with `northflank
create workflow`, which upserts (`update workflow` returns HTTP 500). A deploy step that names a service that does not
exist fails every release, so create a service before applying a workflow that deploys it.

The two build services:

| Build service | Target | Plan | Build arguments and secrets | Builds on push |
|---|---|---|---|---|
| `build` | `worker` | `nf-compute-400-16`, 32 GB ephemeral disk | none | off |
| `build-web` | `web` | `nf-compute-400-16`, 32 GB ephemeral disk | the `VITE_*` build arguments and the Sentry upload secret mount | off |

**Owner:** move to the release that CI starts in this order. Each step leaves every service on an image that runs it:

1. Push the change that adds the `web` and `worker` targets. The old push trigger still releases it. `build` has no
   target set, so it builds `all-services`, which runs every service. `start-release` warns that it has no token.
2. After CI's `source-reader` job publishes its first image, open the `source-reader` package on GitHub, link it to
   this repository if it is not linked, and set its visibility to public, so the Dockerfile pulls it with no
   credentials. Until then each build compiles the crate.
3. Create `build-web` from this repository's `main` with the Dockerfile at the root, the target `web` ("Target build
   stage" in its build settings), the `VITE_*` build arguments and Sentry secret mount that `build` has, and the plan
   and disk above. Turn off CI, build on push, in its header, then build `main` once with its Build button.
4. Create a Northflank API token at `https://app.northflank.com/s/account/api/tokens` with a role on `carlnotes-prd`
   that allows Project > Workflows > Runs > Start and nothing else. In the repository's Settings > Environments, open
   `production`, which the first push created, and allow only the `main` branch under Deployment branches. Add the
   token to it with `gh secret set NORTHFLANK_API_TOKEN --env production`.
5. Right after, apply `release-main.json` with `northflank create workflow`, then open `release-main` in the console
   and check that it lists no Git trigger. A push between steps 4 and 5 releases twice, which is harmless.
6. In `app` and in `web`, use Edit image source to set the build service to `build-web` on `main`, and keep CD off.
7. Set `build`'s target to `worker`, remove its `VITE_*` build arguments and Sentry secret mount, and turn off CI,
   build on push, in its header.
8. Push to `main`, or rerun the last CI run, and check that `start-release` starts a `release-main` run that builds
   both images.

### Services and path routes

`app` and `web` run the web image, and every other service and job runs the worker image, each with its own command.
`app` and `web` start the same entry, `apps/api/index.ts`, and either serves every path. The public domain's path routes
decide which one serves a request.

| Service | Command | Size and replicas | Public paths | Health checks |
|---|---|---|---|---|
| `app` | the image's command, the same as `bun run api` | 1 vCPU and 2,048 MB, 2 to 4 replicas autoscaled at 70% CPU | `/api`, `/mcp`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource` | `app-health-checks.json` |
| `web` | `bun run web` | the same plan and autoscaling as `app` | the base path, and the higher-priority routes below | `app-health-checks.json` |
| `temporal-worker` | `bun run temporal:main` | 2 vCPU and 4,096 MB, 2 to 4 replicas autoscaled on `carlnotes_scan_demand` at 16 | none | none |
| `temporal-film-backfill` | `bun run temporal:film-backfill` | 2 vCPU and 4 GB, 3 GB disk, one replica and one render slot | none | none |
| `temporal-films` | `bun run temporal:films` | 4 vCPU and 8 GB, 5 GB disk, `TOPIC_VIDEO_CONCURRENCY=2`, 1 to 4 replicas autoscaled on `carlnotes_film_demand` at 2 | none | none |
| `temporal-inspections` | `bun run temporal:inspections` | 4 vCPU and 12 GB, 8 GB disk, private port 9464, 1 to 4 replicas autoscaled on `carlnotes_inspection_demand` at 2 | none | none |
| `inspections-release` job | `bun run inspections:release` | 1 vCPU and 1,024 MB, run by `release-main` alone, `NORTHFLANK_API_TOKEN` in its own runtime variables | none | a failed run reported under `job` |
| `skills-publish` cron job | `bun run skills:publish` | 1 vCPU and 1,024 MB | none | the `skills-publish` cron monitor |
| `scan-sweep` cron job | `bun run schedule` | 1 vCPU and 1,024 MB | none | the `scan-sweep` cron monitor |
| `reset-monthly-budgets` cron job | `bun run reset:monthly-budgets` | **Owner** | none | the `reset-monthly-budgets` cron monitor |

The routes of a higher priority than `/api`, all to `web`, so no public image streams through the process that holds
the chat streams:

- every `preview.png` after `/api`: a Topic's, a profile's, a Team's, an invite's, a podcast episode's, and a Topic
  Post's
- the prefixes `/api/podcast-covers`, `/api/favicons`, `/api/avatars`, and `/api/team-avatars`
- the stored image prefixes `/api/topic-images`, `/api/podcast-episode-images`,
  `/api/topic-podcast-episode-video-images`, `/api/topic-post-images`, and `/api/topic-post-body-images`
- the one exact path `/api/health/ready`, so the external monitor watches the service that renders pages

`/api/podcast-feeds` stays on `app`, because its one route counts a play with its place. `/api/calendar-feeds` stays on
`app` too, with no route of its own, because a user's calendar feed is a small private document and not a public image.
Northflank's own probes reach each service by its port, whatever the public routes say. `GET /api/health` names the
process that answered, `api` or `web`, so one request on the public domain shows where a route sends a path.

A page render on `web` reads the api of its own process, because `API_ORIGIN` is unset. The page reads' queries then
run off the process that holds the chat streams, and a render never meets another build's api in the middle of a
release. To try renders that read `app` instead, set `API_ORIGIN` in the `web` service's own Northflank variables,
never in Doppler, where `app` would read it too and call itself over the network.

**Owner:** create `web` by hand before applying `release-main.json`: from the `build-web` service's image, with the
command `bun run web`, the health checks in `app-health-checks.json`, the plan `app` has, and 2 to 4 replicas autoscaled
at 70% CPU. Then raise `DATABASE_POOL_COUNT` as [How to add capacity](#how-to-add-capacity) says, restart every process,
apply the workflow, and add the routes. To roll back, point the base path back at `app` and remove the other routes. No
deploy is needed.

The migration job runs:

```bash
doppler run -- bun packages/db/migrate.ts
# or
bun run db:migrate
```

#### An index on a table that already has rows

Build it by hand in production before the push that holds its migration. Every pending migration runs in one
transaction, where Postgres rejects `CREATE INDEX CONCURRENTLY`, so a migration's plain `CREATE INDEX` would block
every write to its table while it builds, and the role's 30-second statement timeout would cancel a long build and
fail the release. A new table's indexes are created with the table and need none of this.

1. Connect to production with `psql` and turn the statement timeout off for the session: `SET statement_timeout = 0;`.
2. Run each `CREATE INDEX CONCURRENTLY IF NOT EXISTS` statement by itself, outside a transaction.
3. Check that every build finished: `SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;` returns no row.
   A build that failed leaves an invalid index under its name, which the migration's `IF NOT EXISTS` would skip for
   good. Drop it with `DROP INDEX CONCURRENTLY "<name>";` and build it again.
4. Push. The migration opens with a 3-second lock timeout and declares each index with `IF NOT EXISTS`, so it finds
   them built and adds nothing.

Before deploying the news, call owner, deletion and journal migrations, add the nullable columns. The migration installs triggers and backfills the existing recipients after the schema locks are released.

```sql
ALTER TABLE inspection_model_calls ADD COLUMN IF NOT EXISTS owner_id text;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_author_user_id text;
ALTER TABLE reactions ADD COLUMN IF NOT EXISTS comment_author_user_id text;
ALTER TABLE repository_takeaways ADD COLUMN IF NOT EXISTS path_signature text;
ALTER TABLE pending_object_deletions ADD COLUMN IF NOT EXISTS deletion_batch_id text;
```

Build these indexes before deploying the Inspection, admin block, attachment, episode and news migrations. The migration job fills call owners in batches after installing the trigger. Wait for that job before rolling out reservation readers.

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS pending_deletion_batch_idx ON pending_object_deletions (deletion_batch_id, object_key) WHERE deletion_batch_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS episodes_topic_id_idx ON episodes (topic_id,id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS episodes_missing_image_idx ON episodes (published_at,id) WHERE status='published' AND image_hash IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "inspection_findings_topic_created_idx" ON inspection_findings (topic_id,created_at,id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "inspection_model_calls_owner_started_idx" ON inspection_model_calls (owner_id, started_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "inspection_model_calls_pending_owner_idx" ON inspection_model_calls (owner_id) WHERE pending_cents>0;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "inspections_customer_holds_idx" ON inspections (owner_id,id) WHERE inspection_payer='customer' AND customer_hold_cents>0 AND (status='running' OR (status='succeeded' AND stage='recording' AND progress_revision IS NOT NULL));
CREATE INDEX CONCURRENTLY IF NOT EXISTS "user_blocks_by_time_idx" ON user_blocks (blocker_user_id, created_at DESC NULLS LAST, blocked_user_id DESC NULLS LAST);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "comments_parent_author_created_idx" ON comments (parent_author_user_id, created_at) WHERE parent_author_user_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "reactions_comment_author_created_idx" ON reactions (comment_author_user_id, created_at) WHERE comment_author_user_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "chat_attachments_pending_kept_idx" ON "chat_attachments" USING btree ("created_at") WHERE "status" = 'pending' AND "is_kept";
CREATE INDEX CONCURRENTLY IF NOT EXISTS "room_attachments_pending_images_idx" ON "room_attachments" USING btree ("created_at") WHERE "status" = 'pending' AND "kind" = 'image';
CREATE INDEX CONCURRENTLY IF NOT EXISTS "comments_author_post_idx" ON "comments" USING btree ("author_user_id","post_id") WHERE "post_id" IS NOT NULL;
```

For Skill guide coverage, the normal migration job handles the concurrent build. After verifying the target, it
runs `prepareSkillAssignmentIndex` before the migration transaction. It creates `skill_extraction_assignment`
on `skill_extractions` concurrently and checks the index and its three columns. On a new installation the
transaction creates it. A failed or invalid build stops the job. Check the index as in step 3 before retrying.
No manual build is needed for this index.

For partial Inspection reports on an existing database, keep the old workers running and use a disposable copy
of the release build for the first migration job. The normal job applies every entry in the Drizzle journal.
Limit only that copy to `0238` so it can create the nullable `email_state` column before the index build.
Run these commands in the disposable build root with the usual migration configuration.

```bash
set -eu
jq -e '.entries |= map(select(.idx <= 238)) | select(.entries[-1].tag == "0238_gifted_rocket_racer")' packages/db/migrations/meta/_journal.json > packages/db/migrations/meta/through-0238.json
mv packages/db/migrations/meta/through-0238.json packages/db/migrations/meta/_journal.json
bun run db:migrate
```

Discard that build. Keep the release journal intact. Confirm that `inspections.email_state` exists, then run the
following statement by itself using steps 1 and 2 above. Verify the index using step 3 before running the normal
migration job from the full release build. That job applies `0239` and reuses the index. Deploy workers after
the job succeeds. A new, empty database can run the full job directly.

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS "inspections_pending_report_idx" ON "inspections" USING btree ("updated_at","id") WHERE "status" = 'succeeded' AND "topic_id" IS NOT NULL AND ("email_state" IN ('waiting','report','episode') OR "stage" IN ('recording','rendering'));
```

The Inspection check release holds two, in `0243_next_inspection_check.sql`. The first reads a new column, so add the
column by hand before its index. The column is nullable with no default, so Postgres adds it without rewriting the
table:

```sql
ALTER TABLE "topic_repositories" ADD COLUMN IF NOT EXISTS "next_inspection_check_at" timestamp with time zone;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "topic_repositories_next_check_idx" ON "topic_repositories" USING btree ("next_inspection_check_at" NULLS FIRST,"topic_id") WHERE "topic_repositories"."paused_at" is null;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "sessions_expires_at_idx" ON "sessions" USING btree ("expires_at");
```

A replica of the previous release does not know the column, so a push or a schedule edit that it handles during the
rollout can wait up to a day for its Inspection. Once no replica of that release is left, make every repository due so
the next sweeps check each one again:

```sql
UPDATE "topic_repositories" SET "next_inspection_check_at" = NULL WHERE "next_inspection_check_at" IS NOT NULL;
```

The Scan Calendar release adds its index's column in the same migration, `0244_scan_calendar.sql`. Add the
nullable column by hand first, which changes only the table's definition, with a lock timeout so a busy table never
queues traffic behind it. If the timeout ends the statement, run it again. Then build the index with steps 1 to 3.
The migration declares both with `IF NOT EXISTS`.

```sql
SET lock_timeout = '5s';
ALTER TABLE "scans" ADD COLUMN IF NOT EXISTS "scheduled_slot_at" timestamp with time zone;
RESET lock_timeout;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "scans_topic_scheduled_slot_idx" ON "scans" USING btree ("topic_id","scheduled_slot_at") WHERE "scans"."scheduled_slot_at" is not null;
```

The launch hardening release holds eleven, in `0187_launch_hardening.sql`:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS "episodes_recording_created_idx" ON "episodes" USING btree ("created_at") WHERE "episodes"."status" = 'recording';
CREATE INDEX CONCURRENTLY IF NOT EXISTS "chat_turns_created_idx" ON "chat_turns" USING btree ("created_at");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "personal_source_distillation_spends_created_idx" ON "personal_source_distillation_spends" USING btree ("created_at");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "episodes_created_idx" ON "episodes" USING btree ("created_at");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "topic_videos_created_idx" ON "topic_videos" USING btree ("created_at");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "scans_started_idx" ON "scans" USING btree ("started_at");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "scans_running_started_idx" ON "scans" USING btree ("started_at","id") WHERE "scans"."status" = 'running';
CREATE INDEX CONCURRENTLY IF NOT EXISTS "topic_image_renders_created_idx" ON "topic_image_renders" USING btree ("created_at");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "topic_post_discussions_created_idx" ON "topic_post_discussions" USING btree ("created_at");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "sources_pending_topic_idx" ON "sources" USING btree ("topic_id") WHERE "sources"."status" = 'pending';
CREATE INDEX CONCURRENTLY IF NOT EXISTS "users_created_idx" ON "users" USING btree ("created_at");
```

The page reads release holds one more, in `0188_episodes_published_at.sql`:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS "episodes_published_at_idx" ON "episodes" USING btree ("published_at" DESC NULLS LAST) WHERE "episodes"."status" = 'published';
```

Before deploying chat pagination, build the index for migration `0220_mature_dust.sql` on the existing mentions table.

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS "room_mentions_unseen_user_message_idx" ON "room_mentions" USING btree ("user_id","message_id") WHERE "room_mentions"."seen_at" IS NULL;
```

Migration 0225 adds Tech Stack inspection data. Migration 0226 queues the initial Fix Prompt recommendations.
Migration 0228 pauses existing promotional inspection topics and removes the unused timestamp introduced by 0227.
The previous release still reads the original billing columns. Keep those columns through the rolling deployment.
Historical reports remain accessible and earlier costs stay outside the owner’s budget.

Prompts are a deploy job too, uploaded as candidates instead of promoted. The registry keeps serving the `production`
wording until someone promotes a candidate in Langfuse:

```bash
doppler run -- bun packages/models/prompts/sync.ts --candidate
# or
bun run prompts:sync --candidate
```

Promote a candidate to production in Langfuse once a real scan's note reads right. The runtime falls back to the bundled
template if a registry template names different variables than the bundled one, so a stale label can never break a
prompt. The runtime logs a prompt whose live wording differs from the bundled one, once per process.

The docs embed is a deploy job too. It embeds only the new and changed sections and deletes the rows of removed ones, so
a push that leaves the docs and the embedding model alone makes no embedding calls:

```bash
doppler run -- bun apps/worker/docsSync.ts
# or
bun run docs:embed
```

The edge purge is a deploy job too. It runs right after `app` and `web` deploy and clears the pages and the signed-out
feed that Cloudflare shares, so no cached page names assets the old build had. It needs `CLOUDFLARE_ZONE_ID` and
`CLOUDFLARE_API_TOKEN`. Without them, or if Cloudflare rejects the purge, the job logs why and the release goes on.
After the purge, `bun run check:edge` checks that each shared path is stored at the edge again, as Edge cache below
says. Those pages leave the edge within two minutes without a purge:

```bash
doppler run -- bun apps/api/edgeCache.purge.ts
# or
bun run edge:purge
```

The temporal workers are their own services and the scan sweep a cron job, all built from this same image with the
command overridden. They pick up new code on every deploy, as the api does. `schedule` decides what to scan and
`temporal` does the scan work. Each starts through a root script, so the command Northflank runs never names a file path
and survives a file move. `temporal-worker` runs `bun run temporal:main`, `temporal-films` runs
`bun run temporal:films`, `temporal-film-backfill` runs `bun run temporal:film-backfill`, and `temporal-inspections` runs `bun run temporal:inspections`. With no queue group set, one
process hosts every Worker, as in development:

```bash
doppler run -- bun apps/worker/temporal.ts
# or
bun run temporal
```

```bash
doppler run -- bun apps/worker/schedule.ts
# or
bun run schedule
```

Without the `temporal` worker, `workflow.start` still succeeds against a queue nobody polls: scans wait in the queue
with no error, and the api looks healthy. The scan sweep reports to Sentry if no worker polls the scan queue, and that
report is the check to alert on.

The LiteLLM proxy builds outside the `release-main` pipeline. [infra/litellm/Dockerfile](../../infra/litellm/Dockerfile)
copies [litellm-config.yaml](../../litellm-config.yaml) into the image, and a Northflank path rule on those two files rebuilds
and redeploys the service on push. A model swap is the config edit and nothing else. The dev stack's
`docker-compose.yml` names the same image and digest as that Dockerfile, so a change of the proxy's version moves
both, and the smoke suite runs on the new version before production does.

The Inspection recording workflow owns fallback timing. Keep both script aliases available and leave the
automatic fallback for `code-inspection-model` off. Check the proxy and worker revisions together after release.

Run `bun run litellm:restart` in development after a config edit. Confirm each proxy replica loaded the new config.
Under `general_settings`, verify `store_prompts_in_spend_logs: false`, `disable_requester_ip_address_logging: true`
and `maximum_spend_logs_retention_period: "90d"`. Under `litellm_settings`, verify `turn_off_message_logging: true`.
Check saved settings and environment overrides, including `STORE_PROMPTS_IN_SPEND_LOGS`. Test a success and a failure
with synthetic text. Check for tokens and spend, absence of messages and requester IPs in spend records, and absence
of message content in proxy and application logs. Keep provider debug logging off.

The open-source proxy schedules cleanup daily with jitter. Check that the backlog of spend logs older than 90 days
by `startTime` clears after a run. Earlier records age out at the same cutoff. This policy covers proxy spend logs.
Virtual keys, budgets and CarlNotes billing history have separate lifetimes.

Set `OPENAI_API_KEY` on the Northflank `litellm` service before deploying the app that calls the
`image-moderation` alias. The app also uses `OPENAI_API_KEY` to enable image moderation.

Set `INSPECTION_ANTHROPIC_API_KEY` and `INSPECTION_OPENAI_API_KEY` on the Northflank `litellm` service before
deploying the model picker. Keep `CODE_INSPECTION_API_KEY` while any deployment or Doppler reference still uses it.
Keep `OPENAI_API_KEY` for image moderation. The proxy exposes it to the moderation alias as `MODERATION_OPENAI_API_KEY`.
The platform inventory uses the inspection keys where configured. The worker calls the proxy.

Leave `DEFAULT_INSPECTION_MODEL` unset on the API and worker. New Inspection Topics default to Claude Opus 5.6.
Migration 0245 changes the column default and adds a nullable model field for new Inspections. It leaves existing
Topics, baselines, credentials and Fix Prompt recommendations untouched. Keep both GPT routes on 6.2.

The app refreshes prices from the proxy’s `/model/info` every five minutes. Update the deployment and its rates
together in `litellm-config.yaml`. An OpenAI route also records OpenAI's prices for a request past 272,000 input tokens
in the four `_above_272k_tokens` keys, and the estimate's long ratios in `packages/contracts/inspectionEstimates.ts`
follow them. If the model or its relative price changes, update the picker labels in
`packages/core/lib/inspectionModelOptions.ts` and the estimate ratios in `packages/contracts/inspectionEstimates.ts`.

**Owner**, after the release that sends the inspection podcast episode's chapter schema strict, confirm that the
recordings that were retrying finish. Before this release every chapter call on an OpenAI route sent a schema OpenAI
refused, so `writeInspectionPodcastEpisodeChapter` retried for an hour and then failed the podcast episode and its
Inspection. Right after the deploy, list the recordings that are still running:
`temporal workflow list --query 'WorkflowType="recordInspectionPodcastEpisodeWorkflow" AND ExecutionStatus="Running"'`.
For each one, run `temporal workflow describe --workflow-id <id>` and read its pending activity. A recording whose
`writeInspectionPodcastEpisodeChapter` shows an attempt above 1 with a last failure that names `Invalid schema` is one
of them. Its next attempt runs on the new worker. Check that it completes within the hour and that its Inspection
succeeds in the admin console. If one fails again, its failure now names `InvalidModelRequest` and Sentry reports it
once.

Set `GITHUB_PUBLIC_TOKEN` in Doppler, in both the dev and the prd config, before deploying the app that creates
inspection Topics. Health Code Inspections require it. It is a new fine-grained GitHub token with public repository read
only and no permission granted, so it reads what an anonymous request reads and a private repository reads as not
found. The app and the worker send it to `api.github.com` alone. It is apart from the release sync's `GITHUB_TOKEN`.
Without it, every repository read fails and sends GitHub no request, and Open Source Releases keeps its last list. An
organization can refuse a fine-grained token that lives longer than 366 days. The app then reads none of that
organization's repositories, so give the token a year at most.

## Edge cache

Cloudflare's cache rules, its bypass rule, and its zone settings live in the carlnotes.com zone, not in the repo. This
section is their record. The origin decides what is shared: a response is stored at the edge only if a rule below makes
its path eligible and the origin sends it `CDN-Cache-Control` or a public `Cache-Control`. A response without a
`Cache-Control` header is never stored. `bun run check:edge` reads the live result after a release.

SSL/TLS:

- Overview: encryption mode **Full (strict)**. Northflank serves a certificate valid for carlnotes.com.
- Edge Certificates: **Always Use HTTPS** on, **Minimum TLS Version** 1.2.

Caching → Configuration:

- **Caching Level**: Standard, so the query string is part of the cache key and `?v=` works.
- **Browser Cache TTL**: Respect Existing Headers. A fixed value would replace `no-cache` on the way to the browser.

Caching → Tiered Cache: **Smart Tiered Cache Topology** on, so a miss in one data center asks an upper tier before the
origin.

Caching → Cache Rules, in this order. The last matching rule wins a conflict, so the bypass comes second and the
versioned public files come third.

1. **Cache by the origin's headers**
   - Expression:
     ```
     (not starts_with(http.request.uri.path, "/api/") and not starts_with(http.request.uri.path, "/mcp") and not starts_with(http.request.uri.path, "/.well-known/acme-challenge/"))
     or http.request.uri.path eq "/api/topic-feed"
     or http.request.uri.path eq "/api/home"
     or (starts_with(http.request.uri.path, "/api/") and ends_with(http.request.uri.path, "/page"))
     or starts_with(http.request.uri.path, "/api/counts/")
     or starts_with(http.request.uri.path, "/api/status/")
     or (starts_with(http.request.uri.path, "/api/topics/") and http.request.uri.query contains "poll=1")
     or starts_with(http.request.uri.path, "/api/dashboards/")
     or starts_with(http.request.uri.path, "/api/avatars/")
     or starts_with(http.request.uri.path, "/api/team-avatars/")
     or starts_with(http.request.uri.path, "/api/favicons/")
     or ends_with(http.request.uri.path, "/preview.png")
     ```
   - Cache eligibility: Eligible for cache.
   - Edge TTL: Use cache-control header if present, bypass cache if not.
   - Browser TTL: Respect origin.
   - Cache key: the default, which includes the whole query string.
   - Serve stale content while revalidating: on.
2. **Bypass signed-in requests**
   - Expression:
     ```
     http.cookie contains "better-auth.session_token=" or http.cookie contains "better-auth-session_token="
     or any(http.request.headers["authorization"][*] ne "")
     ```
     The cookie names match every name `getSessionCookie` accepts, the `__Secure-` names production uses included. The
     `Authorization` clause keeps a bearer token's request from reading a visitor's stored copy. Confirm the rule
     editor accepts it, because a zone's plan limits which header fields a cache rule reads.
     The rule bypasses on any session cookie, a forged one included, so the origin's page render limit is the guard: it
     counts a request as signed in only if its cookie names a valid session, and a cookie that names none gets the
     visitor limit of 120 page renders a minute per address.
   - Cache eligibility: Bypass cache.
3. **Cache versioned public files whatever the cookie**
   - Expression:
     ```
     starts_with(http.request.uri.path, "/api/topic-images/")
     or starts_with(http.request.uri.path, "/api/podcast-episode-images/")
     or starts_with(http.request.uri.path, "/api/topic-podcast-episode-video-images/")
     or starts_with(http.request.uri.path, "/api/topic-post-images/")
     or starts_with(http.request.uri.path, "/api/topic-post-body-images/")
     or starts_with(http.request.uri.path, "/api/avatars/")
     or starts_with(http.request.uri.path, "/api/team-avatars/")
     or starts_with(http.request.uri.path, "/api/favicons/")
     or starts_with(http.request.uri.path, "/api/podcast-covers/")
     or ends_with(http.request.uri.path, "/preview.png")
     ```
   - Cache eligibility: Eligible for cache.
   - Edge TTL: Use cache-control header if present, bypass cache if not.
   - It comes after the bypass, so it wins for these paths and a signed-in request reads the public file from the
     edge. A private Topic's file is still never stored: the origin sends it `private`, and an account without access
     gets a 404.

The page reads are `/api/profiles/:userId/page`, `/api/topics/:id/page`,
`/api/topics/:id/episodes/:season/:episodeNumber/page`, `/api/topic-posts/:id/page`, and `/api/teams/:id/page`. A
Dashboard's page read is after `/api/dashboards/`, which the rule already named.

**Manual step for the launch-hardening-page-reads release.** The zone's rule 1 before this release names
`/api/topic-feed`, `/api/counts/`, `/api/dashboards/`, the avatars, the team avatars, the favicons, and the cards. Edit
it to the expression above, which adds `/api/home`, the page reads, `/api/status/`, and a topic page's poll reload,
and add the `Authorization` clause to rule 2. Until then `bun run check:edge` fails on each of those paths with
`DYNAMIC`. Then set `PAGE_READS_EDGE_CACHED=true` in Doppler prd and restart the `app` and `web` services. Until the
setting is on, every page read, status read, and poll reload is sent `private`, which Cloudflare reports as `BYPASS`,
so the check fails on those paths whatever the rule says. Run the check after both. Rule 3 serves a public image from
the edge to a signed-in request too, and the check's card read with a made-up session cookie fails with anything but
`HIT` until it exists.

What the rules never cache: every other api route, every authenticated one included, the SSE streams after `/api/`, and
`/mcp`. Also any response without a `Cache-Control` header, any response the origin marks `private` or `no-store`, and
any response with `Set-Cookie`. Cloudflare does not cache a `Set-Cookie` response while Origin Cache Control is on, and
the origin never marks one shared.

Security → WAF → Custom rules, first in the list:

- **Let certificate renewals through**: expression `starts_with(http.request.uri.path, "/.well-known/acme-challenge/")`.
  Action **Skip**: all remaining custom rules, all rate limiting rules, all managed rules, and every component under
  "More components to skip". Log matching requests on.
- Security → Bots: **Bot Fight Mode** off. A custom rule cannot skip it, and it can challenge the certificate
  authority.

Features that rewrite the HTML, all off: Rocket Loader, Email Address Obfuscation, Automatic HTTPS Rewrites, Cloudflare
Fonts, and Web Analytics' automatic setup. A server-rendered page that changes in transit no longer matches what the
client hydrates, and the content security policy blocks an injected script.

Compression: Cloudflare's default, on. No compression rule is needed.

The purge token: My Profile → API Tokens → Create Token, permission **Zone → Cache Purge → Purge**, zone resources
**carlnotes.com** only. It is saved in Doppler prd as `CLOUDFLARE_API_TOKEN`, beside `CLOUDFLARE_ZONE_ID` from the
zone's Overview page. A purge that Cloudflare rate limits waits as long as its `Retry-After` names, at most a minute,
and is sent once more.

### Checking the edge after a release

`bun run check:edge` is read-only and sends GET requests alone. It reads the live sitemap for one Topic, podcast
episode, Topic Post, and team, and the Topic's page read for its owner. It then requests each shared path twice: the
pages, the documents, `/api/topic-feed`, `/api/home`, each page read with the owner's profile and both Dashboards, and
the Topic's Scan status. It fails on a second response whose `cf-cache-status` is `DYNAMIC` or `BYPASS`, on an error
status, and on a response with no `cf-cache-status`, and it names each failing path. It also reads a Topic's card at
its versioned url with a made-up session cookie, which fails on anything but `HIT`. It takes the origin,
`https://carlnotes.com` by default, then any further shared paths, such as another status read:

```bash
bun run check:edge
bun run check:edge https://carlnotes.com /api/status/<subject>
```

## Manual Scan overages

Apply the Scan migration and roll out the closing worker before new API replicas start recording overages.
The worker needs the web billing provider configuration, including `STRIPE_SECRET_KEY` and the same
`STRIPE_MANUAL_SCAN_OVERAGE_EVENT` setting as the API. An older workflow has no overage decision.
The closing activity retries with the same [Stripe meter event identifier](https://docs.stripe.com/api/billing/meter-event/create).
It stops resending after 23 hours. For an unacknowledged attempt, reconcile the event by Scan ID before any manual retry.

## Spend control settings

Six Doppler settings set the defaults of the daily spend controls. Each one is optional, and an unset, empty, or
invalid value reads as the built-in default. Zero reads as the default too, except for `FIRST_SCAN_DISPATCH_LIMIT`,
where zero starts no waiting scans, and `TOPIC_VIDEO_GENERATED_CHAPTER_IMAGE_LIMIT`, where zero
turns generated images off. The admin console overrides each one without a deploy or a restart, and clearing an
override returns to the Doppler value.

| Setting | Default | What it sets |
|---|---|---|
| `PODCAST_EPISODES_DAILY_SPEND_CUTOFF_USD` | 65 | the day's free-plan spend past which a free user's podcast episodes after a topic's first are skipped |
| `SCHEDULED_SCANS_DAILY_SPEND_CUTOFF_USD` | 100 | the day's free-plan spend past which a free user's scheduled scans wait for the next day, and their first and manual scans wait for the first scan dispatch limit |
| `CHAT_DAILY_SPEND_CUTOFF_USD` | 150 | the day's free-plan spend past which a free user's chat with Carl pauses until midnight UTC |
| `FIRST_SCAN_DISPATCH_LIMIT` | 5 | how many waiting scans one sweep starts, oldest first. Zero starts none |
| `HOURLY_SIGNUP_ALERT_COUNT` | 50 | the accounts created in an hour at which the sweep crosses the `hourly-signups` threshold |
| `TOPIC_VIDEO_GENERATED_CHAPTER_IMAGE_LIMIT` | 40 | how many generated images one film draws at most. The console takes 0 to 1,000 |

Four permissions have no Doppler setting. Each is on by default in the console. Turning one off has these effects.

- **Allow unverified email sign-ups to scan and chat.** The first and manual scans of a free account that signed up with a password
  and has not verified its email wait for the first scan dispatch limit, whatever the day's spend, and Carl does not
  answer that account in chat or voice.
- **Allow new podcast episodes.** No scan records a new podcast episode.
- **Allow new films.** A podcast episode that publishes gets no film.
- **Allow unfeatured items on the home page.** The home's sections list their featured items alone.

The free-plan spend that the three cutoffs read sums what bills a free user who is not an admin, the user's own rows
in the `spends` table among them: a url attachment's fetch, a url Source's check, and a source suggestion's search.
A `spends` row with no user is the platform's own cost: a backfilled film's render minutes and images, a Free
owner's first animated picture of the month, the topic memory backfill's model calls, and text moderation. No cutoff
and no user's monthly budget reads the platform's spend. The day's spend line and its alert do.

The `spend_control_settings` row stores the numeric overrides and the restrictions behind the permission switches.
The [Launch runbook](#launch-runbook) lists what each restriction stops and when it takes effect.

## Deploy alerts

Four alerts tell the owner that carlnotes.com stopped rendering. They are set up by hand in Sentry and in the
external monitor, so nothing in the repo applies them. Each one notifies the owner by email and by a push to the Sentry
mobile app, or to the external monitor's own app. In Sentry, the push needs the mobile app signed in, and **User
Settings → Notifications → Issue Alerts** and **Metric Alerts** set to deliver by email and mobile push.

1. **The external monitor polls readiness.** In the external uptime monitor, change the monitor's url from
   `https://carlnotes.com/api/health` to `https://carlnotes.com/api/health/ready`, expecting a 200, and turn on its
   email and app push alerts. `/api/health` stays the platform's liveness check. It responds 200 even if no page can
   render.
2. **A new issue in a release.** In Sentry, **Alerts → Create Alert → Issues**, for the `prd` environment. When "A new
   issue is created", if "The event is from the latest release", notify the owner. The release is the deployed commit
   SHA, so the alert names the commit that introduced the error.
3. **An error rate spike.** In Sentry, **Alerts → Create Alert → Errors → Number of Errors**, for the `prd`
   environment, critical above 50 errors in 5 minutes, notifying the owner. It catches an error Sentry has seen before
   that a release makes common again.
4. **The home page renders.** In Sentry, **Alerts → Create Alert → Uptime Monitor**, for `https://carlnotes.com/`
   every minute, failing on any status other than 200, notifying the owner. It catches a page that fails while
   readiness, which renders only the privacy page, still passes.

## Job monitors

Every Northflank job runs its command through `apps/worker/runMonitoredJob.ts`, inside `doppler run`. The three cron
jobs each have a Sentry cron monitor, named for the job. A run checks in when it starts and again with its result, and
the check-in creates or updates the monitor from the schedule in that file.

| Monitor | Schedule (UTC) | Margin | Longest run | Alerts after |
| --- | --- | --- | --- | --- |
| `scan-sweep` | every 15 minutes | 5 minutes | 10 minutes | 2 missed or failed runs |
| `reset-monthly-budgets` | 00:05 daily | 30 minutes | 60 minutes | 1 missed or failed run |

A run that never starts its command, such as one whose Doppler token is revoked, sends no check-in. Its monitor reports
the run as missed. A change to a job's Northflank cron schedule or time limit changes its monitor in the same commit.

A sweep run counts as failed if any of its stages threw. Each stage runs in its own try, so the stages after a failed
one still run: one failure never skips the viewer counts, the daily counts, the deletion retries, the emails, or the
day's spend. The run then exits with code 1 once its reports are sent. A sweep that stops running and a sweep that
keeps failing a stage both reach the owner through `scan-sweep`, after two runs in a row.

Every sweep run is a new process, so the hourly limits that a long-running process keeps in memory would start from
zero on each run. Each error report and threshold warning from the sweep first takes a one-hour slot in Redis, under
`sweep-report:` and the report's stage and message or the warning's condition. One sweep in the hour sends it and the
others send nothing. If Redis cannot say, the report is sent. The sweep reports:

- **A scan queue it could not read**, in the `scheduled-scan` stage with the queue's name. That run starts no scheduled
  Scan, and every Topic stays scheduled for the next one.
- **A start that could not reach Temporal**, once. It is that run's last start, for the scheduled Scans, the rows that
  were never dispatched, and the pending Source screens, because each later start would wait out its own deadline.
- **A daily count batch that could not be saved**, in the `database` stage, with how many sweeps in a row have failed
  one. A take that found Redis down is reported too, and so is a failed batch that Redis could not put back, which is
  lost.
- **A stage that threw**, under its own stage, with the stage's name in `sweepStage`.

The release jobs, `migrate`, `docs-sync`, `edge-purge`, and `inspections-release`, have no schedule for a monitor to
miss. A release job that
exits non-zero is reported as an error under the `job` stage. One that fails before its secrets load fails the
`release-main` workflow. Only a Northflank notification for a failed workflow run reports that. **Owner:** turn it on in
Northflank's notification settings for the `carlnotes-prd` project, by email.

**Connect each monitor to the alerts.** **Owner:** a monitor exists only after its first check-in. After the first deploy
with the monitors, open **Monitors** in Sentry. Wait for `scan-sweep` to appear, and for `reset-monthly-budgets` after
00:05 UTC. Add both to the **prd: monitors (uptime + error spike)** automation, which already emails the owner for the
uptime checks. The push to the Sentry mobile app follows the notification settings under [Deploy alerts](#deploy-alerts).

## Launch runbook

Read this while a wave of new people arrives. It is ordered on purpose: the checks to make before the wave, what to
watch, how to add capacity, and only then the switches. Meet load with capacity first. Every switch takes something
away from someone, so each is a last resort.

### Before the wave

Each step says where to look and what value is wanted. A fact that only a dashboard knows is marked **Owner** and is
filled in by hand.

1. **Size the cutoffs for the wave.** The three daily spend cutoffs are thresholds in force at their defaults ($65,
   $100, and $150). A new free user costs about $0.66 on their first day against the cutoffs: a Scan $0.098, a short
   podcast episode $0.218, and a film $0.240, measured 2026-11-13, and about 10 cents for the animation plans of a
   version 4 film, estimated 2026-11-19. So 3,000 signups spend about $1,980 and the $100 cutoff passes after 150 to
   1,000 signups. Past it every free user's first and manual Scan waits, and past $150 chat pauses for every free
   user until midnight UTC. In the admin console's **Limits** section, set the three cutoffs to the expected signups
   times $0.66 with the margin you choose, and set **First scan limit** to the waiting Scans you want started each
   sweep. Production's sweep runs every 15 minutes, so a limit of 5 starts 20 waiting Scans an hour. The platform
   also pays about 36 cents for each Free owner's first animated picture of the month, about $1,080 for 3,000
   signups. No cutoff reads the platform's own spend. The day's spend line shows it as `platformDollars`, inside
   `totalDollars`, so size `GLOBAL_DAILY_SPEND_ALERT_USD` in step 3 with it.
2. **Add three Sentry rules.** The four Deploy alerts above miss a threshold warning and a repeating error. In
   Sentry, **Alerts → Create Alert → Issues**, for the `prd` environment, each notifying the owner:
   - Every threshold warning: when "The issue is seen more than 0 times in one hour", if "The event's tags match
     `alert` equals `performance`". The app sends each condition under a fixed fingerprint, so "A new issue is
     created" fires only the first time a condition is ever crossed.
   - A repeating error: when "The issue is seen more than 5 times in 15 minutes". One repeating error sends at most
     20 events an hour, which never reaches the error rate alert's 50 in 5 minutes.
   - No Temporal worker, or a Temporal server that cannot be read: when "The issue is seen more than 0 times in one
     hour", if the event's message contains any of `no temporal worker is polling the scan queue`,
     `no temporal worker is polling the film queue`, `no temporal worker is polling the inspection queue`,
     `could not read the scan task queue`, and `could not read a task queue`.
3. **Set the spend alert.** Set `GLOBAL_DAILY_SPEND_ALERT_USD` in Doppler to the day's spend that should warn you.
   Unset, the sweep logs the day's spend and warns nobody. The sweep reads it at its next run, with no restart.
4. **Close the origin to everything but the edge.** **Owner:** in Northflank, add an IP policy on the `app` service's
   public port that allows Cloudflare's published address ranges alone. Without it a request to the service's own
   hostname skips the edge cache and Cloudflare's protection, and each one is a server render.
5. **Send the visitors' places.** **Owner:** in Cloudflare, **Rules → Transform Rules → Managed Transforms**, turn on
   **Add visitor location headers**. Without it Cloudflare sends only `cf-ipcountry`, so the Specials maps and the
   AI summary's places stop at the country. A view counted before the switch keeps its country alone.
6. **Read each service's termination grace.** **Owner:** in Northflank, each service's advanced deployment settings. The
   worker gives a running activity two minutes to finish on a stop (`SHUTDOWN_GRACE_MS` in
   `apps/worker/temporalWorkers.ts`), so `temporal-worker` and `temporal-inspections` each need a grace period longer
   than two minutes: 150 seconds, which covers the flush too. `app` and `web`
   drain for up to 125 seconds on a stop: 5 seconds of answering while the platform stops routing to the replica
   (`API_DRAIN_ROUTING_GRACE_MS`), then up to 120 seconds for the requests in flight (`API_DRAIN_LIMIT_MS`), so each
   needs a grace period of 150 seconds, which also covers the flush's 10 seconds. A drain ends as soon as its last
   request does, so a quiet replica stops in seconds. A chat reply that streams past the limit is cut. To let a longer
   reply finish across a deploy, raise the service's grace period and `API_DRAIN_LIMIT_MS` together, and to stop sooner,
   lower both. Record each value in the Services table below. One stop can send a server several SIGTERMs, because a
   container's runtime can signal every process and `doppler run` forwards its own copy. Each server acts on the first
   and logs the others. After a deploy, an old copy's log ends with `draining: done` or with its Workers' `STOPPED`, and
   exit code 255 means that the stop killed it.
7. **Give the film service its two slots and its autoscaling.** **Owner:** in Northflank, on `temporal-films`: set
   `TOPIC_VIDEO_CONCURRENCY=2` in the service's own environment, raise its disk from 2 GB to 4 GB, and turn on
   autoscaling from 1 to 4 replicas on the custom metric `carlnotes_film_demand` at a target of 2, read from
   `/metrics` on port 9464. If the plan has no custom metric autoscaling, scale on cpu at 70%. Then raise
   `DATABASE_POOL_COUNT` for the replicas the autoscaler may add, as How to add capacity says. With the release that
   adds them, `temporal-worker` polls `episode-video-writes`, which every new film's first step waits on, and
   `temporal-films` polls `episode-video-rebuilds`: check both in the Temporal UI after that release.
8. **Give the main worker its autoscaling and check its new queues.** **Owner:** in Northflank, on
   `temporal-worker`: turn on autoscaling from 2 to 4 replicas on the custom metric `carlnotes_scan_demand` at a
   target of 16, read from `/metrics` on port 9464, or on cpu at 70% if the plan has no custom metric autoscaling.
   Count four `temporal-worker` replicas in `DATABASE_POOL_COUNT`, two pool shares each. After the release that
   adds them, check in the Temporal UI that `topic-scans-scheduled` and `episode-encodes` each have a poller: a
   scheduled Scan starts on the first, and every podcast episode's encode waits on the second. The release also
   adds the settings `SCHEDULED_SCAN_CONCURRENCY` (8) and `PODCAST_ENCODE_CONCURRENCY` (2), which need no value in
   Doppler at their defaults, and raises `SCAN_CONCURRENCY`'s default from 8 to 16. If Doppler sets
   `SCAN_CONCURRENCY=8`, remove it to take the new default.
9. **Create the inspection service and its release job before the push that adds them.** **Owner:** in Northflank:
   - `temporal-inspections`: a deployment service from the `build` service on `main` with the command
     `bun run temporal:inspections`, 4 vCPU and 8 GB, 5 GB of ephemeral storage, a private HTTP port 9464, a
     termination grace of 150 seconds, and the Doppler token the other workers have. Turn on autoscaling from 1 to 4
     replicas on the custom metric `carlnotes_inspection_demand` at a target of 2, read from `/metrics` on port 9464,
     or on cpu at 70% if the plan has no custom metric autoscaling. Northflank has no scale-in delay to set: it lowers
     the replica count only once every check in its fixed five-minute window allows the lower count.
   - A service created with 4 GB of ephemeral storage gets 5 GB before the release that raises the inspection size
     limit to 345 MB. How to add capacity has the disk formula. Its memory stays at 8 GB.
   - `inspections-release`: a manual job from the `build` service with the command `bun run inspections:release`, 1
     vCPU and 1,024 MB, the Doppler token, and the runtime variable `NORTHFLANK_API_TOKEN`: a Northflank API token
     with access to this project's services alone. Keep the token out of Doppler, so no other process can read it.
   - Set `DATABASE_POOL_COUNT` in Doppler `prd` from 25 to 29 and restart every service, as How to add capacity says.
   - Apply `infra/northflank/release-main.json` with `northflank create workflow`, then push. Until that release
     deploys it, the new service runs the old build, which has no `temporal:inspections` script, and restarts in a
     loop while the old main workers keep polling `inspections`. The job cannot read a hash from it, so the first
     release deploys it. After the release, check that `temporal task-queue describe --task-queue inspections` lists
     only inspection replicas, and that a replica's startup line reads `1 of 29 pool shares` and its inspection
     worker hash.
   - To roll back, revert the push and apply the previous `release-main.json`. The old main workers poll
     `inspections` again once they deploy. Then scale `temporal-inspections` to zero.
10. **Read each plan and quota.** **Owner**, each in its own dashboard. The wanted value is room for the wave: a
   quota that runs out fails quietly.
   - Sentry: the plan's monthly errors and spans. Past the quota Sentry drops errors and the alerts stop with them.
   - PostHog and Langfuse: the plan's monthly events and traces.
   - Resend: the plan's daily and monthly emails, and its requests a second. The app sends at most nine a second.
   - Fireworks, and Gemini speech and images: the spend limit and the requests a minute on each key.
   - Anthropic and OpenAI each set spending and throughput limits. Check both providers for the inspection
     models configured in `litellm-config.yaml`. If Anthropic's credit runs out, an inspection pauses for up to an hour
     and then ends. A new start within seven days of the first goes on from its last saved step.
   - GitHub: the REST api's rate limit on `GITHUB_PUBLIC_TOKEN`, 5,000 requests an hour, shared by every inspection and
     every Skill guide. A guide's sections take 4 to 105 requests. A worker keeps them until the guide is read, for a
     day at most.
   - crates.io: one request a second, shared by every inspection. It has no key and no plan. More worker replicas do not
     make the lookups of Rust crates faster.
   - Packagist: one request every 1.2 seconds, shared by every inspection. It allows ten requests at once and has no
     key and no plan. More worker replicas do not make the lookups of Composer packages faster.
   - nuget.org: it publishes no limit for reads, so no slot paces the lookups of .NET packages. An Inspection stops
     asking after three packages in a row that nuget.org limits, and its report names the rest as not checked.
   - RubyGems.org: five requests a second, shared by every inspection. It allows ten and has no key and no plan. More
     worker replicas do not make the lookups of gems faster.
   - Exa and Firecrawl: the plan's monthly searches and scrapes. A spent Firecrawl credit warns once an hour as
     `firecrawl-credit-spent`, and until it is topped up every new page is scored on its snippet and read again by
     the next Scan that finds it.
   - YouTube: the Data API's daily units, 10,000 by default.
   - Google Maps: the daily map loads on the Dashboard map's key.
   - The moderation endpoint: the requests a minute on `OPENAI_API_KEY`. Its limit is recorded nowhere.
   - Redis: `maxmemory` above zero, which the memory warning needs, and the eviction policy `noeviction`. Another
     policy drops a buffered count or a spend reservation without an error. The minute line showed `maxMemoryBytes`
     at 332 MB on 2026-11-13.
   - Neon: the compute's maximum size. The pools were sized from `max_connections` 901 on 2026-11-13.
   - Temporal: the free disk on the `temporal-db` addon, 20 GB on 2026-11-13.
11. **Freeze deploys if you want none during the wave.** See Rollback below. A docs commit deploys too.
12. **Check the store links.** The docs' Get the app page (`apps/docs/src/content/docs/get-the-app.md`) links to the
   live App Store and Google Play listings. Its App Store line was still a placeholder on 2026-11-13.
13. **Check the edge cache.** Run `bun run check:edge` after the release before the wave, once the rules are edited
   and `PAGE_READS_EDGE_CACHED` is on. Every line must read `ok`. A `DYNAMIC` line names a path the zone's cache rules
   leave out, and a `BYPASS` line on a page read means the setting is off: fix it as Edge cache above says, and run the
   check again.

Three things stay unguarded after this work:

- Text moderation lets text through if its check cannot run.
- A generated image gets no image check, and only a film's chapter images are checked.
- An unset `OPENAI_API_KEY` skips every image check with no report, so every upload posts unchecked. With the key set,
  an upload whose check fails is saved as unchecked until the sweep can check it, and a worker with no key keeps every
  image unchecked.

### What to watch

Each process logs one line a minute, and the sweep logs the day's spend every run. The spend is summed at most once in
five minutes, so a sweep that runs more often logs the same figures until then. Filter the service's logs in Northflank
on `"gauges":"runtime"` or `"gauges":"daily-spend"`. A crossed threshold also sends one Sentry warning an hour for each
condition, tagged `alert: performance`.

The normal ranges below are the median, the 99th percentile, and the largest value in the lines of 2026-11-06 18:00
UTC to 2026-11-13 18:00 UTC: 20,100 from `app`, 20,088 from `temporal-worker`, and 672 from the sweep. That was a
quiet week before launch, so a wave reads above them. Read them again after the wave.

The api's minute line, from each `app` replica. Each `web` replica writes the same line with `"process":"web"`, and
its event loop warns at the same two readings:

| Field | Normal range | Warning | Add capacity if |
|---|---|---|---|
| `pool.waitingCount` | 0, 0, 0 | `pool-waiting` above 0 | it is above 0 for more than a minute |
| `pool.totalCount`, `pool.idleCount` | 0, 15, 81, where 81 is the pool's size | none | the total stays at the pool's size with nothing idle |
| `eventLoopDelayMs.p99Ms` | 0, 3, 18 | `event-loop-delay` past 100 | it passes 50 for several minutes |
| `eventLoopDelayMs.maxMs` | 13, 258, 2,113 | `event-loop-delay` past 2,000 | stalls past 1,000 come every few minutes: 28 minutes of the week had one |
| `redis.isConnected` | true every minute | `redis-down` if false | never: restore Redis, see Recovery |
| `redis.errorCount` | 0, 0, 0 | `redis-errors` at 10 in a minute | never: read the Redis addon's own logs |
| `redis.cacheHitCount`, `redis.cacheMissCount` | 0, 7, 745 and 0, 6, 86 | none | misses stay above hits during a wave, which means the cache is not holding |
| `redis.usedMemoryBytes` of `redis.maxMemoryBytes` | 2.4 MB, 3.9 MB, 6.3 MB of 332 MB | `redis-memory` at 80% | it passes 50%: raise the addon's plan |
| `renders.waitedCount` of `renders.startedCount` | no lines before this release | none | it climbs minute after minute: the replicas are full, so raise the autoscaler's maximum before renders start to shed |
| `renders.shedCount` of `renders.startedCount` | no lines before this release | `render-shed` above 0 | it is above 0 for more than a minute: add a replica of the service that renders pages |
| `residentMemoryMb` | 550 to 595 in the built image under 16 visitors' renders, 2026-11-20 | none | on `app` it passes 700 MB: two attachment reads may take 512 MB each beside it on a 2,048 MB replica, so raise the plan's memory |
| `coverChainLength` | no lines before this release | none | it stays above 2: podcast covers are being drawn by requests, one a second, in a child process of 340 MB |

The worker's minute line, from each `temporal-worker` replica, adds the queues it gauges:

| Field | Normal range | Warning | Add capacity if |
|---|---|---|---|
| `scanQueue.backlogCount` | 0, 0, 0 | none | it grows from one minute to the next |
| `scanQueue.oldestBacklogAgeMs` | 0, 0, 0 | `scan-backlog` past 15 minutes | it passes 5 minutes |
| `scanQueue.pollerCount` | 2, 4, 6: one for each replica, more while a deploy overlaps | the sweep's "no temporal worker" error at 0 | never: at 0 the worker is down |
| `scheduledScanQueue.backlogCount` | no lines before this release | none: the sweep's dispatch limit bounds it | it stays near `SCAN_DISPATCH_LIMIT` from one sweep to the next: add a replica |
| `scheduledChapterQueue.oldestBacklogAgeMs` | no lines before this release | `scheduled-chapter-backlog` past an hour | it passes 15 minutes: raise `PODCAST_SCHEDULED_CHAPTER_CONCURRENCY` or add a replica |
| `podcastEncodeQueue.oldestBacklogAgeMs` | no lines before this release | `podcast-encode-backlog` past 15 minutes | it passes 5 minutes: add a replica, and keep `PODCAST_ENCODE_CONCURRENCY` at the replica's cores |
| `topicMemoryQueue.oldestBacklogAgeMs` | no lines before this release | `topic-memory-backlog` past 15 minutes | it passes 5 minutes: raise `TOPIC_MEMORY_CONCURRENCY` |
| `skillExtractionQueue.oldestBacklogAgeMs` | no lines before this release | none: Skill jobs take turns for a slot | it stays past 15 minutes: raise `SKILL_EXTRACTION_CONCURRENCY` in `apps/worker/mainWorkers.ts`, which also spends faster and takes more of the provider's and GitHub's limits that the inspections share |
| a queue's field reads `null` | never | the worker's "could not read a task queue" error | never: the worker cannot reach Temporal |
| `pool.waitingCount` | 0, 0, 16: one minute of the week, with the pool full at 81 | `pool-waiting` above 0 | it is above 0 for more than a minute |
| `eventLoopDelayMs.p99Ms`, `maxMs` | 0, 21, 50 and 10, 76, 2,393 | none for the worker | never by itself |

Each line names its replica's queue group in `queueGroup`. A `temporal-films` replica's line has the film queues in
place of the scan queues:

| Field | Normal range | Warning | Add capacity if |
|---|---|---|---|
| `topicVideoQueue.oldestBacklogAgeMs` | no lines before this release | `topic-video-backlog` past an hour | it passes 15 minutes: add a `temporal-films` replica |
| `topicVideoQueue.pollerCount` | one for each film replica | the sweep's "no temporal worker is polling the film queue" error at 0 | never: at 0 no film replica runs |
| `topicVideoWriteQueue.oldestBacklogAgeMs` | no lines before this release | `topic-video-write-backlog` past 15 minutes | never: no `temporal-worker` replica polls `episode-video-writes`, and every new film waits at its first step |
| `topicVideosLeftCount` | no lines before this release | none | never: it is the backfill's work left, each Topic's latest podcast episode with no film and each ready film below the current render version |

A `temporal-inspections` replica's line has the inspection queue alone:

| Field | Normal range | Warning | Add capacity if |
|---|---|---|---|
| `inspectionQueue.backlogCount` | no lines before this release | none | it stays above 0 while the replicas are at the autoscaler's maximum: raise the maximum |
| `inspectionQueue.oldestBacklogAgeMs` | no lines before this release | `inspection-backlog` past an hour | it passes 15 minutes: add a `temporal-inspections` replica |
| `inspectionQueue.pollerCount` | one for each inspection replica | the sweep's "no temporal worker is polling the inspection queue" error at 0 | never: at 0 no inspection replica runs, and every Inspection waits |

The minute lines have the `topic-scans`, `episode-scheduled-chapters`, `topic-memories`, `skill-extractions`,
`episode-videos`, `episode-video-writes`, and `inspections` queues. Read every other queue's backlog in the Temporal UI,
or with `temporal task-queue describe --task-queue <name>`.

The sweep's lines, every 15 minutes:

| Line | Normal range | Warning | What it means |
|---|---|---|---|
| `"gauges":"daily-spend"` `totalDollars` | a day's largest total ran from $1.11 to $22.73 | `daily-spend` at `GLOBAL_DAILY_SPEND_ALERT_USD` | compare it with the cutoffs you set in step 1 |
| the same line's `platformDollars` and `otherDollars` | no lines before this release | none | the platform's own spend, which no cutoff reads, and the users' paid fetches and searches, both inside `totalDollars` |
| the same line's `newUserCount` | 0 to 2 a day | `hourly-signups` at the hourly signup alert, 50 by default | the wave has started |
| `scheduled scan sweep: ...` | 0 started on most runs, and more at popular slots such as 9:00 | `scan-late` once a sweep if a Topic waits past its slot for longer than `SCAN_LATE_REPORT_MINUTES`, 60 by default | "waiting for the next sweep behind the backlog" above 0 means the scan dispatch limit held Scans back, and its minutes say how far past their slot they wait. A Topic waits until its day, week, or month ends, so raise `SCAN_DISPATCH_LIMIT` or add a replica if the minutes grow. "because Temporal could not be reached" above 0 means the sweep could not read the queue or start a Scan |
| `dispatching ... waiting scans` | not logged while nothing waits | none | Scans are waiting on a cutoff or on the unverified accounts switch |

### How to add capacity

Every process holds a database pool, so the pool count comes first.

1. **Raise the pool count, then restart.** One pool share is the connection pooler's share of `max_connections` divided
   by `DATABASE_POOL_COUNT`, 10 in production on 2026-11-13 (81 connections a share). An `app` replica, a `web` replica,
   a `temporal-films` replica, a `temporal-film-backfill` replica, a `temporal-inspections` replica, the sweep, and the monthly budget reset each hold one
   pool share, and a `temporal-worker` replica holds two, because a worker replica peaked at 78 open connections where
   an `app` replica peaked at 28. Count the pool shares that can be held at once after the change, with every service at
   its autoscaling maximum, and add three for the replicas a rolling deploy overlaps with and the release jobs. Budget 30 shares with one backfill replica and
   `app`, `web`, `temporal-worker`, `temporal-films`, and `temporal-inspections` at four replicas each. Set
   `DATABASE_POOL_COUNT` in Doppler to that number and restart every service before adding a replica. A process reads
   the setting only at its start, and its startup line reads
   `database pool sized to 54 connections, 2 of 30 pool shares, from max_connections 901`.
2. **Add the replicas or the size**, in Northflank, from the table below.

| Service | What it runs | Size and replicas | Termination grace | Health checks | To add capacity |
|---|---|---|---|---|---|
| `app` | the api, the MCP server, and every stream | 1 vCPU and 2,048 MB, 2 to 4 replicas autoscaled at 70% CPU | 150 seconds | startup and liveness on `/api/health`, readiness on `/api/health/ready` | raise the autoscaler's maximum, then the plan |
| `web` | every page render, document, and public image, once its routes are added | the same as `app` | 150 seconds | the same as `app` | raise the autoscaler's maximum, then the plan |
| `temporal-worker` | every Temporal queue but the three that render films, `inspections`, `inspection-previews` and `inspection-large-previews`, with the films' and an Inspection's short writes | 2 vCPU and 4,096 MB, 2 to 4 replicas autoscaled on `carlnotes_scan_demand` at 16, 2 GB disk | 150 seconds | none | raise the autoscaler's maximum, or add replicas by hand |
| `temporal-film-backfill` | film backfill only | 2 vCPU and 4 GB, 3 GB disk, one replica | 180 seconds | none | change the backfill concurrency with the CPU limit |
| `temporal-films` | the film and rebuild queues | 4 vCPU and 8 GB, 1 to 4 replicas autoscaled on `carlnotes_film_demand` at 2, 5 GB disk, `TOPIC_VIDEO_CONCURRENCY=2` | 180 seconds | none | raise the autoscaler's maximum, or add replicas by hand |
| `temporal-inspections` | an Inspection's workflow, its long steps and its podcast child on `inspections`, plus `inspection-large-previews` and `inspection-previews` | 4 vCPU and 12 GB, 1 to 4 replicas autoscaled on `carlnotes_inspection_demand` at 2, 8 GB disk, `INSPECTION_CONCURRENCY` 2 by default | 150 seconds | none | raise the autoscaler's maximum, or add replicas by hand. A new `INSPECTION_CONCURRENCY` changes the autoscaling target and the disk with it |
| `temporal` | the Temporal server | 1 vCPU and 1,024 MB, 1 replica | **Owner** | TCP liveness on 7233 | raise the plan |
| `litellm` | the proxy in front of every model call | 1 vCPU and 4,096 MB, 2 replicas | **Owner** | liveness on `/health/liveliness` | add replicas |
| `redis` addon | Redis 8.10.1, eviction `allkeys-lru` | 0.2 vCPU and 512 MB, 1 replica, 6 GB NVMe disk | not applicable | the platform's | raise the plan |
| `temporal-db` addon | Temporal's Postgres 16 | 1 vCPU and 4,096 MB, 2 replicas with automatic failover, 20 GB disk | not applicable | the platform's | raise the plan or the disk |

The sizes were read on 2026-11-13, and the `app`, `web`, `temporal-worker`, `temporal-films`, and `redis` rows again
on 2026-11-20.
| `scan-sweep` cron job | the sweep, every 15 minutes, one at a time, 10 minutes at most | 1 vCPU and 1,024 MB | not applicable | none | raise the plan |

A visitor's page render past `RENDER_CONCURRENCY`, 16 on a replica by default, waits up to `RENDER_SLOT_WAIT_MS`, 2
seconds, for a free slot, so a short burst becomes slower pages instead of errors. Only a render whose wait ends with
no free slot gets "CarlNotes is busy, this page will try again in a moment" with a retry of two to six seconds. The
minute line's `renders` counts the waits and the sheds apart: waits alone say the replica is full, and a shed says it
needs another replica, `web` once its routes are added and `app` before. Raising either setting needs a restart of
that service.

Keep the limit at 16. On 2026-11-20 a burst of 120 requests against a public topic page in dev, run three times at 16,
held the event loop for 427 to 453 ms at its worst, past the 100 ms warning. The wait rendered all 120 in two of the
three runs and shed 14 in the third. The readings are in `logs/launch-hardening/page-reads/render-limit/`. Load past one
replica's renders goes to another replica, not a higher limit.

A chat post over 3.25 MB waits its turn among 104 MB of large chat bodies on a replica, one at a time for each user.
A post that waits 20 seconds gets "Carl is busy reading other files" and the api logs "a large body waited 20000 ms
for its turn and got the busy response". That line is the reading that `app` needs another replica.

A Worker's slots are fixed when the worker starts, so during a wave the way to add scan or recording capacity is to
add `temporal-worker` replicas, the way to add film capacity is to add `temporal-films` replicas, and the way to add
Inspection capacity is to add `temporal-inspections` replicas. Each replica
adds the slots below on each of its service's queues. Changing a setting means a restart. A restart costs a film
render the shot in progress and none of its three attempts: the render is scheduled again and downloads the shots it
had stored. It costs a review one of its three attempts, and the next attempt skips the pages already scored. Three
restarts inside one review fail that Scan.

| Queue | Service | Slots on a replica | Setting |
|---|---|---|---|
| `topic-scans` | `temporal-worker` | 16 | `SCAN_CONCURRENCY` |
| `topic-scans-scheduled` | `temporal-worker` | 8 | `SCHEDULED_SCAN_CONCURRENCY` |
| `scan-closing` | `temporal-worker` | 8 | fixed |
| `scan-emails`, `personal-sources-email` | `temporal-worker` | 4 each | fixed |
| `push-notifications` | `temporal-worker` | 4 | fixed |
| `source-screening`, `attachment-processing`, `personal-sources`, `topic-images`, `topic-posts` | `temporal-worker` | 8 each | `SCREEN_CONCURRENCY` |
| `episode-recordings` | `temporal-worker` | 16 | `PODCAST_RECORDING_CONCURRENCY` |
| `episode-writes` | `temporal-worker` | 4 | fixed |
| `episode-standard-chapters` | `temporal-worker` | 6 | up to `PODCAST_RECORDING_CONCURRENCY` |
| `discussion-recordings` | `temporal-worker` | 4 | fixed |
| `recent-updates-bookends` | `temporal-worker` | 4 | fixed |
| `episode-scheduled-chapters` | `temporal-worker` | 32 | `PODCAST_SCHEDULED_CHAPTER_CONCURRENCY` |
| `episode-encodes` | `temporal-worker` | 2, one for each of the replica's cores | `PODCAST_ENCODE_CONCURRENCY` |
| `topic-memories` | `temporal-worker` | 2 | `TOPIC_MEMORY_CONCURRENCY` |
| `skill-extractions` | `temporal-worker` | 3 | fixed |
| `dashboard-snapshots` | `temporal-worker` | 2 | fixed |
| `inspections` | `temporal-inspections` | 2 | `INSPECTION_CONCURRENCY` |
| `inspection-previews` | `temporal-inspections` | 2 | fixed |
| `inspection-large-previews` | `temporal-inspections` | 1 | fixed |
| `inspection-writes` | `temporal-worker` | 8 | fixed |
| `inspection-enrichment` | `temporal-worker` | 4 | fixed |
| `episode-video-writes` | `temporal-worker` | 8 | fixed |
| `episode-videos` | `temporal-films` | 1, and 2 once `TOPIC_VIDEO_CONCURRENCY=2` is set | `TOPIC_VIDEO_CONCURRENCY` |
| `episode-video-rebuilds` | `temporal-films` | 1 | fixed |
| `episode-video-backfill` | `temporal-film-backfill` | 1 | `TOPIC_VIDEO_BACKFILL_CONCURRENCY` |

Before installing the release workflow, provision `temporal-film-backfill` from the worker image with the same
worker configuration as `temporal-films`, one slot and its own CPU and disk. Start it first. Verify the
`episode-video-backfill` poller before replacing `temporal-films`. The new service reports
`carlnotes_film_backfill_demand`. Disable it by setting `TOPIC_VIDEO_BACKFILL_CONCURRENCY=0`.

A film replica renders `TOPIC_VIDEO_CONCURRENCY` new films at once. A render is about two cores wide, so two fill the service's four cores. A render gives
its slot back while it waits on a provider for an image, a chapter's plan, or a clip. The backfill starts no render
while a new film waits in `episode-videos` for a film Worker, so the first step for a film backlog is to leave the
backfill alone, and the second is another `temporal-films` replica. Each attempt may use 1 GiB of the replica's
disk, and a replica holds three attempts at once, two renders and a rebuild.

Each worker replica serves its demand for the platform's autoscaling at `/metrics` on `WORKER_METRICS_PORT`, 9464 by
default. A film replica serves `carlnotes_film_demand`: the renders its film Workers have taken plus the film queue's
backlog divided by its pollers. Each replica takes an equal share of the backlog, so the replicas' average is the
whole demand divided by the replicas, and a target of 2 is one replica's render slots in use and nothing waiting. A
main worker serves `carlnotes_scan_demand` the same way over both scan queues. Its target is 16, the slots of a
person's Scans, not 24, all the replica's scan slots. At 24, a replica with its 8 scheduled slots idle reads at most
26 while 10 of a person's Scans wait, which is under the 26.4 that a 10% tolerance needs to add a replica. At 16, a
person's Scans that fill their slots scale the service as soon as more wait, and scheduled Scans running beside them
add replicas sooner. A replica that cannot read its queue answers 503 with no number.

A person's first Scan and a Scan started by hand run on `topic-scans`, and the sweep's scheduled Scans on
`topic-scans-scheduled`, so a wave of scheduled Scans never holds a slot that a person waits for. The sweep sizes
its scheduled starts from the scheduled queue's backlog. A podcast episode's audio is joined on `episode-encodes`,
where encodes that arrive together wait for a core. A container reports its host's cores, so the worker cannot count
its own: if `temporal-worker` moves to a plan with another vCPU count, set `PODCAST_ENCODE_CONCURRENCY` to it.

Deploy the `inspection-enrichment` worker first with `INSPECTION_ENRICHMENT_QUEUE_ENABLED` unset.
Once the main replicas poll it and the inspection replicas understand the new input, enable the setting
with `true` for `app` and `scan-sweep` in a later release. Each new Inspection records that choice for
its field notes, titles and ranks. To roll back, disable routing and keep both workers until those runs drain.

An Inspection's long steps run on `inspections`, which only `temporal-inspections` polls: a finding pass holds its
slot for up to 8 hours an attempt, so a replica runs `INSPECTION_CONCURRENCY` passes at once, 2 by default, and the
next Inspection waits in the queue. Its stage writes, its comparison, and its email run on `inspection-writes` on
`temporal-worker`, so none waits behind a finding pass. A restart cuts a finding pass short, and the workflow schedules
it again from its checkpoint without counting an attempt. An inspection replica serves `carlnotes_inspection_demand`:
the Inspection steps it runs plus its share of the inspection queue's backlog, so a target of 2 is one replica's slots
in use and nothing waiting. A replica in the middle of a pass counts its own pass, which keeps the average up until
the backlog is gone. Northflank has no scale-in delay to set: it lowers the replica count only once every check in its
fixed five-minute window allows the lower count, and a replica it stops mid-pass resumes that pass from its checkpoint
on another replica. If `INSPECTION_CONCURRENCY` changes, set the autoscaling target to the new slot count and the disk
from the formula below.

Before enabling `INSPECTION_LARGE_PREVIEW_QUEUE_ENABLED=true` in `app` and `scan-sweep`, deploy the inspection
workers, verify a poller on `inspection-large-previews` and resize each replica as below. A later release can
enable the flag. Selections above 50,000,000 bytes then use one dedicated slot. Keep the activity on `inspections`
until older runs finish. A preview has five minutes and the api waits up to 90 seconds. The preview keeps running, and asking again joins it. A scheduled Inspection whose preview fails
waits for a later sweep. A waiting preview counts in `carlnotes_inspection_demand`. List the previews with
`temporal workflow list --query 'WorkflowType="previewInspectionReadWorkflow"'`.

The disk is `slots × (345 MB + 1 GiB + measured peak) × 1.5`, rounded up to the next whole GB: the inspection size
limit (`INSPECTION_SIZE_LIMIT_BYTES`), the unpacked tree's limit, and the child processes' own files for each slot. On
2026-12-17, two slots at once read CarlNotes and VS Code repeated to 345 MB in the production image: the snapshot
child, the reader child with the source reader, the static check children and the duplicate search. The files under
the container's `/tmp`, sampled five times a second, peaked at 12 KB, because the archive and the snapshot stream move
over pipes and the tree stays in memory. So the measured peak is 0, two slots give 4.3 GB, and three full slots need 6.4 GB. Reserve 8 GB for those and the two small previews.

Budget 12 GB for three full reads and two small previews. With two slots at the limit, the container peaked at 4,231 MB of its 8,590 MB in the highest
of 60 runs, 49.3%, counting 450 MB for the idle worker, and each process of a read stayed under half of its 768 MiB
limit. The size limit is the largest size that keeps every one of those under half, so a higher `INSPECTION_CONCURRENCY`
needs a new measurement with `bun run benchmark:inspection-reader --scaled --slots <count>` and not only more memory.
The old peak implies roughly 1.9 GB per full read above idle. Allowing that much for each of five slots
gives 9.9 GB including idle. Verify the mixed load at the 345 MB limit before enabling the new slot.

A large Inspection also costs memory on `temporal-worker` and storage in the database. The comparison and the fallback
publication on `inspection-writes` read the stored selection back and hold it while they compare: up to about 0.35 GB
each at the size limit. The inspections replicas end a few passes at once and two to four main workers share the queue,
so two or three publications on one main worker is the expected most. A main worker runs at most 3 comparisons and,
apart from them, 1 fallback publication at once, so a fallback never waits behind a slow comparison. That is about
1.4 GB of its 4 GB at most, and the rest wait. If `temporal-worker` is killed for memory while large Inspections finish,
lower `COMPARISON_CONCURRENCY` in `apps/worker/workflows/runInspectionActivities.ts` or give the service more
memory. Each Inspection stores its selection as encrypted pages in `inspection_steps`, about 1.33 times its size, so
about 460 MB at the limit. Its read evidence at the limit is under 30 MB for TypeScript, about 27 MB for C#, about
32 MB for PHP, about 42 MB for Java and Kotlin and about 43 MB for Ruby, in the Inspection's row and again in the
repository's. The [measurement record](telemetry-coverage.md#comparing-readers) has all five.

Deploy the new recording workers first. After checking their pollers, enable `PODCAST_RECORDING_QUEUES_ENABLED=true`
on the api, sweep and recording starters in a later release. New Scan and Inspection recordings send their plan,
save, publish, failure and render version calls to `episode-writes` and standard speech to `episode-standard-chapters`.
New Topic Post Discussions start on `discussion-recordings`. Keep all activities on `episode-recordings` so earlier recordings can finish. On each replica a single limit of
`PODCAST_RECORDING_CONCURRENCY` covers standard speech, discussions and video bookends across all these queues.
At defaults that allows 16 alongside 32 scheduled calls. Verify the provider quota across replicas before activation.

An Inspection's podcast episode records as a child workflow on `inspections`, and its activities run on the podcast
episode queues: its script on `episode-recordings`, a scheduled Inspection's chapters on
`episode-scheduled-chapters`, and its encode of up to 50 minutes on `episode-encodes`.

### Switches, as a last resort

The **Limits** permissions are on by default. Each process caches the shared settings row for up to 60 seconds.
Changes from the admin console take effect within a minute without a restart. If reading the row fails, the process
reports the failure and uses the default permissions. For Doppler changes, restart `app` and `temporal-worker`.
The sweep reads Doppler settings on its next run.

To stop new podcast episodes, turn off **Allow new podcast episodes**.

| Switch | Set in | Restart | What it stops | What keeps working | What a person sees | Undo | Test |
|---|---|---|---|---|---|---|---|
| Podcast episodes daily cutoff, `PODCAST_EPISODES_DAILY_SPEND_CUTOFF_USD`, $65 | Limits, with the Doppler default | none | a free user's podcast episodes after a Topic's first, once the day's free-plan spend passes it | the Scan and its Findings, and paid users | nothing: the Scan succeeds with no new podcast episode | raise or clear the override; the day ends at midnight UTC | `packages/pipeline/podcast/planPodcastEpisode.test.ts` |
| Scheduled scans daily cutoff, `SCHEDULED_SCANS_DAILY_SPEND_CUTOFF_USD`, $100 | Limits, with the Doppler default | none | free owners' scheduled Scans for the day; their first and manual Scans wait for the first scan limit | paid users, and Scans already under way | a Scan under way, with no word about waiting | raise or clear the override | `apps/worker/schedule.test.ts` |
| Chat daily cutoff, `CHAT_DAILY_SPEND_CUTOFF_USD`, $150 | Limits, with the Doppler default | none | a free user's chat turn, voice request, and message to Carl | paid users, and every page | "Carl is taking a break until midnight UTC. Ask him again then." | raise or clear the override | `apps/api/chat/chatTurnAuthorization.test.ts` |
| First scan limit, `FIRST_SCAN_DISPATCH_LIMIT`, 5 | Limits, with the Doppler default | none | nothing by itself: it paces the waiting Scans, and 0 starts none | every Scan that is not waiting | a Scan under way for as long as it waits | raise or clear the override | `apps/worker/scanQueue.test.ts` |
| Unverified accounts, the unchecked "Allow unverified email sign-ups to scan and chat" | Limits only | none | for a free account that signed up with a password and has not verified its email: its first and manual Scans wait for the first scan limit whatever the day's spend, and chat and voice do not answer | verified accounts, provider sign-ins, and paid accounts | a Scan under way for as long as it waits, and in chat "Carl will answer once your email is verified. Check your inbox." | check the box again; a Scan that was waiting starts on the next sweep | `packages/db/dailySpendCutoffs.test.ts`, `apps/api/chat/chatTurnAuthorization.test.ts`, `apps/api/chat/voiceAuthorization.test.ts` |
| Allow new podcast episodes, turned off | Limits only | none | every new podcast episode and recording, whoever it bills | the Scan, its Findings, and its email; a recording under way; every published podcast episode, the feeds, and voice | a Scan with no new podcast episode | turn it back on; a skipped podcast episode is not recorded later | `packages/pipeline/podcast/planPodcastEpisode.test.ts` |
| Allow new films, turned off | Limits only | none | the film of a podcast episode that publishes while the permission is off | the podcast episode as audio; a render under way; ready films; a film's rebuild; the backfill | a podcast episode with no film | turn it back on; only the backfill renders a skipped film, for each Topic's latest podcast episode | `apps/worker/workflows/recordPodcastEpisodeActivities.test.ts` |
| Generated image limit, over `TOPIC_VIDEO_GENERATED_CHAPTER_IMAGE_LIMIT`, 40 | Limits, with the Doppler default | none for Limits, the worker for Doppler | at 0, every generated chapter image in the films rendered meanwhile | the film renders with its Resource Images, the podcast card, and its own image | a film with fewer generated images, for good | clear the override | `packages/pipeline/topicVideo/videoChapterImages.test.ts` |
| Allow unfeatured items on the home page, turned off | Limits only | none | every unfeatured card in the home's seven sections, within a minute for a signed-in user and about three for a visitor | featured items, Your topics, the news, every item at its own url, and the Topics directory | fewer cards on the home page | turn it back on | `apps/api/home/homeCardIds.test.ts` |
| `SCAN_DISPATCH_LIMIT`, 100 | Doppler | none: the sweep's next run | at 0, every scheduled Scan and every Scan that was opened and never started | waiting Scans within the first scan limit; Scans the api starts; every Topic stays scheduled | a scheduled Scan that comes later | remove the value | `apps/worker/scanQueue.test.ts`, `packages/server/scanSettings.test.ts` |
| `TOPIC_VIDEO_BACKFILL_CONCURRENCY`, 1 | Doppler | the worker | at 0, the film backfill's start and its Worker; a backfill under way waits at its next step | a new podcast episode's film, and rebuilds | nothing | remove the value and restart the worker | `packages/server/podcastEpisodeSettings.test.ts` |
| `TOPIC_VIDEO_CONCURRENCY`, 1 | Doppler | the worker | at 0, both film Workers, the backfill, and a new podcast episode's film. The api still queues a rebuild, which waits until films are on again | recording, and ready films play | a new podcast episode with no film | remove the value and restart the worker | `packages/server/podcastEpisodeSettings.test.ts`, `apps/worker/workflows/recordPodcastEpisodeActivities.test.ts` |
| Mobile minimum version | the admin console's **Mobile apps** section | none, within 60 seconds | every api request from an older build, with a 426 | the web, and newer builds | "Carl needs a newer app" with the store link | lower the minimum | `apps/api/appVersionGate.test.ts` |
| Edge purge | `bun run edge:purge`, and every release | none | nothing. It empties the edge, so every visitor page reaches the origin until the edge fills again | everything | nothing | none needed | `apps/api/edgeCache.purge.test.ts` |
| `SUGGESTED_REPLY_CHATS`, unset or `all` for every private chat | Doppler | `app` | at `new-topic`, the suggested reply's call in the Topic, team, and Topic Post private chats; at `off`, every suggested reply's call and the new-topic chat's example topic. Any other value fails the start of `app` | every chat reply, the agreement check, and what was already said | an empty chat box with its usual placeholder | remove the value and restart `app` | `packages/server/suggestedReplySettings.test.ts`, `apps/api/chat/chatTurnStream.suggestedReply.test.ts` |
| `PODCAST_SPEECH_MODEL` set empty | Doppler | `app` and the worker | far more than recording: it hides every published podcast episode from its Topic's page and its own page, the public and listener feeds respond 404, podcast episodes leave the sitemap, voice chat and spoken replies turn off, and a podcast episode being recorded fails at its next chapter. A Topic Post Discussion still starts and pays for its script, then fails at the speech call | Scans, chat in text, and Topic Posts | no podcast section, a missing page, and a feed that is gone | set the model again and restart both | `packages/pipeline/podcast/planPodcastEpisode.test.ts` |

### Rollback

- **Roll a request-serving service back by itself.** In Northflank, open the `app` service, pick the previous build
  from its list of builds, and deploy it to that service alone. The database stays at the new release's schema,
  because the release migrates before any service deploys and no migration is undone.
- **Never roll the worker back past a `patched` workflow change.** `patched` lets an old workflow history replay on
  new code, never a new history on old code. A workflow that recorded the patch would no longer replay on the older
  worker, and it would stay stuck until the worker moves forward again. Fix the worker forward.
- **A worker from before a queue was added does not poll it.** The api and the sweep start a scheduled Scan on
  `topic-scans-scheduled`, and a recording schedules its encode on `episode-encodes`. Both wait there with no error
  until a worker that polls the queue runs again, so a worker rolled back past this release leaves them waiting.
  The sweep reports a scan queue with no poller as "no temporal worker is polling the scan queue".
- **A migration adds in one release and removes in a later one.** That keeps the previous build running against the
  schema. A test in `packages/db/schema.test.ts` fails a migration that holds `DROP COLUMN`, `DROP TABLE`, or
  `RENAME` unless its first comment says the previous release no longer reads what it removes.
- **Freeze deploys with the `RELEASE_FREEZE` repository variable.** Every push to `main` releases, a docs commit
  included. To freeze, run `gh variable set RELEASE_FREEZE --body true`, and CI skips `start-release`. To deploy
  again, run `gh variable delete RELEASE_FREEZE`, then push or run `release-main` by hand. During a freeze
  `release-main` still runs by hand from the console.
- **Every deploy purges the edge.** After a deploy or a rollback of `app` every visitor page reaches the origin until
  the edge fills again, so a deploy during a wave adds load at the worst time.

## Recovery

What each store holds, what losing it costs, and how the data comes back. A fact that only a dashboard knows is
marked **Owner** and is not stated here.

### Postgres

Neon holds every row: accounts, Topics, Findings, chat, and the pointers to every stored object, in the Neon project
`carlnotes`. Read from the Neon console on 2026-11-19 and 2026-11-20:

- **Plan:** Launch, which autoscales to 16 CU. The compute runs from 0.25 to 8 CU.
- **Branch `production`:** the default branch, 2.86 GB. Its restore window is 7 days, and a snapshot is taken daily at
  00:00 UTC and kept 14 days.
- **Branch `dev`:** a child of `production`.

The privacy page promises that deleted data leaves backups within 90 days, so the restore window and the snapshots'
14 days have to stay at 90 days or less.

To restore:

1. Pause `app`, `temporal-worker`, the sweep, and the monthly budget reset in Northflank, so nothing reads or writes
   the database while it is restored.
2. Restore to a point in time in the Neon console, on a new branch or in place.
3. Set `DATABASE_URL` in Doppler to the restored database if its address changed.
4. Run the migration job, so the schema matches the deployed code. As in a release, the code starts only after the
   migrations, so it never meets an older schema.
5. Resume `app` and `temporal-worker`, then the sweep and the monthly budget reset. Each reads `DATABASE_URL` at its
   start.

A restore also brings back what it should not, and leaves out what it cannot hold:

- **Rows that people deleted after the restore time come back.** Delete them again by hand, inside the privacy
  page's 90 days: closed accounts, deleted Topics, and removed content.
- **Stored objects are not restored with it.** A row restored after its object was deleted points at nothing.
- **A user's LiteLLM key may be one the proxy has retired.** The app returns a stored key without asking the proxy
  (`packages/models/litellm.ts`), so those users' model calls fail until their keys are replaced.
- **Stripe is mirrored by webhook alone.** Send again, from the Stripe dashboard, the events since the restore time.
- **Encrypted rows need the keys that encrypted them.** A restored row names its key, so `ENCRYPTION_KEYS` must still
  hold every key that was in it at the restore time.

### Object storage

One R2 bucket holds every file, through one client (`packages/db/store.ts`): `carlnotes-prod`, in Western North
America. On 2026-11-19 it had no versioning and no bucket lock, and its one lifecycle rule aborts an unfinished upload
after 7 days. So a deleted object cannot be recovered.

- **Gone for good if deleted:** an avatar, a Topic's attachments, chat and chat room attachments, a Topic Post's
  body images, an uploaded Topic image, and a published podcast episode's audio, which no code records again.
- **Comes back for a cost:** a generated image (one image call, and the new image differs), a film (a render, which
  nothing starts for a film already marked ready), and a Topic Post Discussion (a regenerate, on that person's
  bill).
- **Comes back by itself:** share cards, podcast covers, Dashboard share images, a Resource's content and images,
  link previews, and favicons.

### Redis

Redis holds what can be built again, and a few things that cannot. The `redis` addon ran Redis 8.10.1 on one
instance with 0.2 vCPU, 512 MB of memory, and a 6 GB NVMe disk on 2026-11-20, with the eviction policy `allkeys-lru`
and no backups. A restart on 2026-11-14 lost the buffered view counts, so treat its data as not persistent.

A loss of Redis's data costs:

- the buffered daily counts that had not reached Postgres
- the day's view claims, so a repeat view that day counts again
- every day-long count: suggestions, social writes, reports, and Dashboard AI summaries
- the sign-up tokens signed in the last five minutes, so those people pass the challenge again
- the day's recap, and the open spend reservations
- chat room messages published while the subscriber was down
- every cache, which loads again from Postgres

Nobody is signed out: a session is read from Postgres until its next refresh. After Redis returns, the next sweep
builds the unique viewer counters again from Postgres with no step from the owner.

While Redis is unreachable every other request still succeeds, and these fail:

- **Closing an account responds 503**, by design, so a closed account's session cannot survive in Redis.
- **The nightly Dashboard build fails**, because its viewer counts are unions that Redis computes. A Topic Post's
  publish leaves its owner's Specials pages showing their last snapshots. A Topic made private, deleted, or moved to
  another team still deletes its Dashboards' snapshots at once, and those pages stay empty until the next good build.
- **Related reads rank from each process's own copy of the embedding centroid**, kept for an hour. A process with no
  copy computes it once.
- **Not confirmed by a test:** a sign-out during the outage cannot delete the session's Redis copy. If Redis returns
  with its data, the old cookie may work until that session's next refresh, up to a day.

### Temporal

Temporal's store holds the running workflows: Scans, recordings, renders, and the steps after a publish. The
`temporal-db` addon runs a replica with automatic failover, and it is backed up daily at 3 am Pacific with each backup
kept 7 days (read 2026-11-19).

**Start a lost store empty. Never restore it from an older copy**, those daily backups included, because old workflows
would run again against rows that have moved on. No schedule has to be made again: the sweep starts the nightly
Dashboard build, the worker's start begins the film backfill, and the sweep and the monthly reset are Northflank cron
jobs.

A lost workflow leaves its row behind. The sweep handles these:

- **A Scan** that was running is marked failed after 48 hours and 21 minutes, and one that never reached a worker
  after 24 hours and 15 minutes. A Scan that was opened and never started is started again on the next sweep.
- **A Source's screen** starts again on every sweep.
- **Personal sources work** is recovered by the sweep.
- **A podcast episode at `recording`, a film at `rendering`, a Topic Post Discussion at `recording`, a Topic image
  render at `pending`, and an attachment at `pending`** are each started again once on the same row, after the
  workflow's longest run and 15 minutes: 9 hours 9 minutes for a podcast episode. A row that was already started
  again is marked failed.

Nothing closes out a Topic Post's steps after its publish (its summary, image, and first discussion), so each stays
as it is until someone acts on it by hand.

### LiteLLM's database

LiteLLM's own Postgres holds every virtual key and its budget. If it is lost, every stored key in
`users.litellm_virtual_key` names a key the proxy no longer knows, and those users' model calls fail until each key
is made again. It runs in its own Neon project, `carlnotes-litellm-prd`, whose restore window is 1 day, with no
snapshot schedule (read 2026-11-19).

The proxy encrypts the provider credentials it stores with `LITELLM_SALT_KEY`, or with `LITELLM_MASTER_KEY` if no
salt is set (`.env.example`). Production's `litellm` service sets `LITELLM_SALT_KEY`, so its stored credentials are
encrypted with it, not with the master key. A restored database is unreadable to a proxy that holds another salt, so
keep a copy of `LITELLM_SALT_KEY` with the two secrets below.

### The two secrets

Doppler holds two secrets that cannot be made again without losing data. Keep a copy of each outside Doppler.

- **`ENCRYPTION_KEYS`** encrypts chat text, Personal sources content, inspection text, podcast episode scripts,
  inspection snapshots and checkpoints, chat room summaries, attachment text, Topic files, private Inspection WebVTT
  and Temporal payloads. Each value names the key that encrypted it, and without
  that key the row, object, or running workflow is unreadable for good. It replaced `CHAT_TEXT_KEY`, whose key is key
  `1`. Keep a retired key in the ring and in the copy until no backup needs it.
- **`BETTER_AUTH_SECRET`** signs session cookies, unsubscribe links, podcast cover keys, sign-up tokens, the
  person hashes in the daily counts, and the placeholders that a model reads in place of a private repository's package
  servers. A new secret signs everyone out, breaks every unsubscribe link already sent, makes each person count as new
  in the daily counts, and gives each package server a new placeholder.

Cloudflare's rules, Northflank's cron schedules and service sizes, and the Sentry alerts live in no config file. The
[Edge cache](#edge-cache) section, the Services table above, and the Deploy alerts section are their only record.

### Deploying stored data encryption in two releases

1. **Release one** ships `close-stored-data-encryption-gaps`. Check the same ordered key ring on cold starts of the
   API, web, workers, sweep and migration job. Stop if any key is missing. The job encrypts existing plaintext before
   Drizzle runs, then clears content from Inspections with no Topic. It keeps the SQL defaults and adds no ciphertext
   checks. All new writers encrypt. Readers accept both formats on the converted stores. Drain older replicas promptly,
   including film and Inspection workers. Older readers cannot interpret new ciphertext. Check the proxy deployment
   separately as described above.
2. Run `bun run encryption:rotate:prd` from release one with the R2 ETag fix (`852afa46`) after the last old writer
   drains. Repeat until a full pass succeeds with zero rewrites, zero orphan repairs and zero skipped objects.
   Confirm pending deletions drain. Compare authorized and denied reads for a Team chat room, Topic download and private
   standalone captions. Check grades and spend after Topic deletion. Check account close on a disposable account.
3. **Release two** ships `close-stored-data-encryption-gaps-enforce`. Rehearse the migration and rollback on a
   disposable database first. Immediately before deploying, confirm all writers still encrypt and repeat step 2 with
   release one. Stop on any error, rewrite, orphan repair or skip. Keep release one serving until a full pass is clean.
4. The release-two migration authenticates every non-null value in the five converted columns before Drizzle runs.
   It removes the three context defaults and validates ciphertext checks on `room_summaries.summary`,
   `attachments.context`, `chat_attachments.context`, `chat_attachments.raw_text` and `room_attachments.context`.
   Each table blocks reads and writes until the transaction commits. The three-second timeout limits lock acquisition only.
   Schedule this step during low traffic. Repeat the timed rehearsal if the volume has grown substantially since the
   25-value production check. If a lock times out, let the transaction roll back and retry after writes drain.
5. Verify the migration succeeded and all replicas run release two. Repeat the access checks. Run rotation with
   release two and confirm another clean pass. Readers and rotation now reject plaintext in the five columns,
   Topic files and protected standalone WebVTT. They still accept authenticated values under retained keys.

For rollback, redeploy release one with the full key ring. Keep validated constraints in place. Never restore
plaintext writers. On an ambiguous marker or failed authentication, verify the complete ring and original source
before repairing a row or file. Use release one to finish any missed conversions. A rollback cannot restore deleted
Inspection content.
Audio, video, embedded mobile captions and images stay under R2 encryption behind the existing access check.

Rehearse on a fresh disposable pgvector database named `carlnotes_encryption_canary` in the Smoke service network.
Use the `postgres:5432` host with `sslmode=disable`, a dedicated `DATABASE_WS_PROXY=127.0.0.1:25487/v1`, an empty disposable Redis at
`REDIS_URL=redis://127.0.0.1:25489` and no configured S3 credentials or bucket. Run `bun packages/db/migrate.ts` and then
`bun test ./apps/api/inspection/storageEncryption.smoke.ts` without Doppler. The test creates its own local bucket.
Use the read-only `bun run smoke:inspection-encryption` separately in development.

### Rotating the encryption key

`bun run encryption:rotate:prd` covers encrypted rows, inspection snapshots and checkpoints, Topic attachment files
and standalone captions for non-public repositories. It uses each saved key, including replacements. A busy checkpoint,
missing file, missing ETag or changed version requires another pass. Check pending deletes and retry after active
Inspections finish. Request identity encoding on the object GET so a compressed response cannot weaken the ETag.
Investigate persistent missing files before retiring a key.

1. Make a key with `openssl rand -base64 32`, and put it first under a new id, as `2:<new key>,1:<old key>`, in the
   prd config and in the copy outside Doppler.
2. Deploy, so every service encrypts under the new key while the old key still reads everything.
3. Run `bun run encryption:rotate:prd` until a complete pass reports no rewrites, orphan repairs or skips across all stores.
4. Keep the old key until all workflows that used it have finished and their histories have passed Temporal’s
   retention period. Check any archived histories you still need to replay and backups in Neon’s restore window too.
   Rotation leaves Temporal history unchanged. Remove the key only when those records no longer need it, then deploy again.

For a first deployment from `CHAT_TEXT_KEY`, set `ENCRYPTION_KEYS` to `1:<the CHAT_TEXT_KEY value>` in every config.
Follow the deployment and rotation steps above. Remove `CHAT_TEXT_KEY` only after the clean pass. Keep key `1` in the ring.

### Animated film chapters

The [film worker guide](film-rendering.md) covers admission, resource limits, measured compute costs and selected upgrades.

### Checking telemetry

Use the [telemetry coverage table](telemetry-coverage.md) to check each release.

1. Apply the nullable Inspection migration before starting new workers. Retain the columns on rollback. Check a completed and interrupted read in the admin console, including the denominator and bytes.
2. For production server processes set `DOPPLER_ENVIRONMENT=prd`, `SENTRY_DSN` and optionally `SENTRY_TRACES_SAMPLE_RATE` (default 0.1). With no DSN the process skips monitoring. In Logs filter for `operation` and check its outcome and duration against the request trace. Confirm that no statement, body, path, search text or user context appears.
3. The public web build arguments are `VITE_DEPLOYMENT_ENVIRONMENT=prd`, `VITE_SENTRY_DSN`, `VITE_SENTRY_RELEASE` (7 to 40 lowercase hexadecimal Git SHA characters) and `VITE_SENTRY_TRACES_SAMPLE_RATE` (default 0.1). Use a browser project DSN. Only the production CarlNotes origin starts Sentry. Inspect an embed and an external navigation for absent trace headers. Check a normal API request for the same trace as the page. A build with no browser keys skips the document entry.
4. The production web build writes private, sanitized maps under `logs/client-maps/<release>` and decodes a position in each map. The public asset contains a debug ID. The private upload contains opaque references and maps with no source bodies or symbol names. Use a clean deployment build for each SHA. If a tokenless build already used the same SHA, rebuild the Docker `build` stage with `--no-cache-filter build`. Set build arguments `SENTRY_ORG` and `SENTRY_PROJECT` and pass `--secret id=SENTRY_AUTH_TOKEN,env=SENTRY_AUTH_TOKEN` only to the deployment Docker builder. Never set a Vite upload token. Without the secret the upload step is skipped. A failed verification or configured upload fails the build. Before promotion, match a synthetic exception to its release and opaque source position. Confirm a request for the adjacent `.map` returns no map.
5. Use public repository variables `SENTRY_DSN` and `POSTHOG_PROJECT_KEY` for the scheduled UI tests, CodeQL and evals. Check `ci-ui-tests`, `ci-codeql` and `ci-evals` for one start and matching finish in UTC. Check failure and missed-run alerts alongside `scan-sweep` and `reset-monthly-budgets`. Confirm the notification goes to the existing monitor owner. A push or pull request skips these check-ins.
6. Query `workflow_finished` by workflow and outcome. Compare one Inspection trace with its stage intervals and attempts. The sweep revisits up to 200 externally closed runs with an overlapping UTC window, at most 24 hours back. A Redis claim normally suppresses duplicate delivery for 48 hours. During an outage totals can include duplicates. Roll back to compatible client and worker images, or remove the relevant DSN and rebuild the client. Keep unrelated PostHog and Langfuse settings unchanged.

## Skill publisher

1. Deploy the additive database migration and compatible API, worker and clients. Leave the publisher disabled during setup.
2. Push the trusted bootstrap from the separate skills clone to [carlnotes/skills](https://github.com/carlnotes/skills). Wait for **Verify package skills** on main. Enable squash merging, Allow auto-merge and automatic branch deletion in [General](https://github.com/carlnotes/skills/settings).
3. Create an active [branch ruleset](https://github.com/carlnotes/skills/settings/rules) for the default branch with no bypass. Require a pull request, zero approvals and **Verify package skills** from GitHub Actions. Leave **Require branches to be up to date** off. Block force pushes. Keep Evan as the only human writer.
4. Create a separate [GitHub App](https://github.com/organizations/carlnotes/settings/apps/new). Disable webhooks. Grant Contents and Pull requests read/write, Actions read for reports, Metadata read, and nothing else. Install it on the selected public repository only. Generate its private key.
5. In [Doppler](https://dashboard.doppler.com/) create a dedicated publisher config with production database, monitoring and cache invalidation settings. Include the worker’s `LITELLM_BASE_URL` and `LITELLM_MASTER_KEY` for bounded repairs. Verify the Inspection full-read alias `health-inspection-security-full` resolves only to `anthropic/claude-opus-5-6` and advertises all four token prices. Keep the job suspended until the entry suite meets the recall target. Set `SKILLS_REPOSITORY=carlnotes/skills`, `SKILLS_GITHUB_APP_CLIENT_ID` to the new client ID and `SKILLS_GITHUB_APP_PRIVATE_KEY` to its multiline PEM. Keep these keys out of shared configs. Bind a config-scoped service token to the new job only.
6. Create the [Northflank](https://app.northflank.com/) cron job `skills-publish` from the worker image. Use `bun run skills:publish`, UTC `*/5 * * * *`, one concurrent run and a four-minute timeout. Add the job to worker releases. After the first Sentry check-in add `skills-publish` to **prd: monitors (uptime + error spike)**. Verify notification routing and an idle run before assigning packages.
7. Edit Hono and Zod through the ordinary Topic form. Review the resulting PRs, failed entries and readback. Disable the job and revoke the dedicated App token to stop publication. That stops no guide that a worker is reading, and neither does pausing `scan-sweep`. Clear the package from its Topic to stop its guide. To stop every guide, pause `scan-sweep` and terminate the `skills-guide:` workflows in Temporal, which takes up to a minute to reach a running guide. Keep the additive data for recovery.

## Open Source Releases and new Skills

Only an admin makes these Topics.

**Open Source Releases** lists the new major versions of widely used packages. Choose **New topic**, then
**Inspection**, then **Releases**. That makes the Topic, starts its first Scan and opens it. An installation has one, so
afterwards the same choice opens it. Its Scan needs `GITHUB_PUBLIC_TOKEN`.

**A Skill** follows one package. Press **Make a Skill** at the end of a release's row in Open Source Releases, then
confirm. The server fills in every field and starts the first Scan. If it can't confirm the package, or you lead no Team
for its language, the form opens with that field marked. To start from the form, choose **Skill** in the same menu and
fill in **Language** and **Package**:

| Language | Package |
|---|---|
| JavaScript, TypeScript, Vue, Svelte | The name on npm, such as `hono` |
| Go | The module's full path with its major suffix, such as `github.com/redis/go-redis/v9` |
| Java, Kotlin | The Maven group and artifact with a colon between them, such as `com.google.guava:guava` |
| Swift | `owner/repository` or the public GitHub address. A fork has its own Skill |
| Python, Rust, .NET, PHP, Ruby | The name in the language's registry |

For Swift only a stable release tag such as `v2.0.0` names a version. The verifier compiles Swift examples offline on
Linux. A package that needs Xcode, an Apple framework, a simulator or a dependency that the verifier can't pin gets a
coverage note in place of an entry.

**The article about Inspections** is a Topic Post. Once it is public, set its path as `EXPLAINER_ARTICLE.path` in
`packages/contracts/inspectionsExplainer.ts` and link it from the docs page about Inspections in the same change. After
the deploy, each Skill and Open Source Releases publishes it as a link Topic Post at the next Scan.

## Offer an Inspection to another account

Only an admin who owns an Inspection can offer it, for example to the company whose public repository we inspected. The
person who accepts needs no admin rights. [Take over an
inspection](src/content/docs/inspections/take-over-an-inspection.md) tells them what they get.

1. Sign in with the account that owns the Inspection and wait until its report, podcast episode and film are finished.
   Nobody can take an Inspection over while it runs. A report from the last day also has to finish its podcast episode,
   its film and its email first.
2. Turn **Pause** on under **Edit inspection**, so that no run starts while the offer is open.
3. Choose **Transfer inspection** in the actions menu. Find the person by username or email. For somebody without an
   account, type the full email address.
4. Every Inspection of the same repository that you own is switched on. Switch off what you keep. The dialog says who
   can still read each one and until when its first full read counts.
5. Press **Send offer**. The person gets one email. It holds no issue, no grade of Security, and nothing about a private
   repository.

| Limit | Value |
|---|---|
| Offers of one admin in a day | 20 |
| Open offers for one Inspection | One. **Withdraw** in the same dialog ends it |
| End of an offer | After 30 days, or earlier on the day when the first full read is 90 days old |

You get an email when the person accepts. Activity also shows when they decline or the offer ends. After a takeover:

- Your earlier costs stay on your account. No run of the new owner is billed to you, and your API key, your model
  provider and your GitHub access are never used for it again.
- You still read Performance, Code Quality and Tech Stack of a public repository, as a follower. Security and every
  Inspection of a private repository close for you and for all followers. Being an admin doesn't open them.
- The Inspection leaves your Teams and keeps its address, its history and its README badge.

An offer needs `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. Without them the dialog says that the email didn't go out, and
nothing is offered.
