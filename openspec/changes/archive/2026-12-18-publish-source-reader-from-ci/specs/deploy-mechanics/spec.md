# Spec Delta

## ADDED Requirements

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

- **WHEN** the `app` service estimates a read of a selection of up to 50 MB
- **THEN** it runs the source reader's binary from the web image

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

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: A push to main starts the release

**Reason**: Northflank built a push before CI had published the source reader's binary, so a crate change could
release with the previous binary or compile Rust on Northflank. CI now starts each release once the binary is ready.

**Migration**: "CI starts the release after the source reader's image is ready" replaces it. The owner applies
`release-main.json`, which has no trigger, turns off build on push on both build services, and stores the Northflank
API token as the `NORTHFLANK_API_TOKEN` GitHub secret.
