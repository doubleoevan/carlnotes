# Design

## Context

The production image starts from `oven/bun:1.4.4`, pinned by digest: Debian 13 with glibc 2.41. Northflank builds it
for linux/amd64. Every service runs one image built by the `build` service, which `release-main` builds once per
release after its push trigger fires. The image included a Rust stage, the web app, Storybook and the docs site whatever
service ran it. `apps/worker/inspectionWorkerHash.ts` hashes the binary's bytes and the Dockerfile, so a different
binary or Dockerfile deploys `temporal-inspections`.

## Goals / Non-Goals

**Goals:**

- No Rust compile on Northflank in the normal path, and no deploy that fails because the binary's image is missing.
- A release that never builds before the binary it needs is published.
- Each image builds only what its services run.

**Non-Goals:**

- An arm64 image of the binary. Northflank builds amd64; a local arm64 build compiles the crate through the fallback.
- Signing the binary's image. The pull checks the layer's sha256 against the manifest and the binary's version.
- A separate film image without Chromium. The film service runs the worker image as it ran the shared one.

## Decisions

- **The tag is a hash of every file in `crates/source-reader/` but `target/`.** `Cargo.lock` and
  `rust-toolchain.toml` sit in the crate, so one walk covers all three the story names. CI and the Dockerfile run the
  same function, `toSourceReaderTag` in `scripts/sourceReaderImage.ts`, so the two cannot differ. The Docker context
  holds the same files, because `.dockerignore` drops only the crate's `target/`. A doc edit in the crate's folder
  publishes a new tag, which costs one CI build of about two minutes; listing files to skip would be a second rule to
  keep true.
- **The registry decides on a push; the paths filter decides on a pull request.** A pull request has nothing to
  publish, so a git diff against the base decides whether it builds and tests. On a push, `docker buildx imagetools
  inspect` decides, which also covers a push whose earlier run was cancelled before it published, and a filter that
  misses a path. A skipped job is a passing job, so it blocks no required check.
- **The binary builds on `ubuntu-24.04` and is checked in the runtime's base.** Its glibc 2.39 is older than Debian
  13's 2.41, so the binary links against symbols the runtime has. `ubuntu-latest` would move on its own. CI runs the
  binary with `--version` in the exact base image the Dockerfile names before it publishes.
- **The image is `FROM scratch` with the binary as its one layer, without provenance or an SBOM.** The pull then reads
  one manifest and one layer. `pullSourceReader` reads an index or a single manifest, picks `linux/<arch>`, and
  follows GHCR's redirect to storage without sending the token.
- **The pull is a Bun script, not `docker pull` or `crane`.** The build stage runs on the Bun base image, which has
  neither tool. GHCR serves a public package to an anonymous token, which the script requests from the challenge.
  Every request of one pull shares a 60 second deadline, so a slow registry reaches the fallback within a minute.
- **The publish runs in its own job.** The `source-reader` job, which runs the crate's tests, build scripts and
  dependencies, holds a token that only reads packages and logs out of GHCR before cargo runs. It hands the binary to
  `publish-source-reader` as an artifact, and that job, which runs none of the crate's code, alone writes the tag. So a
  compromised dependency cannot write a tag that a later release pulls.
- **The fallback compiles in one `RUN` step.** `scripts/compile-source-reader.sh` installs a pinned rustup-init
  checked by sha256, then the toolchain from `rust-toolchain.toml` with `--no-self-update`, builds with `--locked`, and
  deletes the toolchain, the registry and cargo's output in the same step, so none reaches a layer. The script logs a
  line that says the build took this path. `rust-toolchain.toml` becomes the one Rust pin, so the pin check drops its
  rule for the Dockerfile's Rust version.
- **CI starts the release through Northflank's run API.** `start-release` needs the source reader's two jobs and runs on
  `!cancelled()`, so it starts after a publish, a skip or a failure, and waits for no other job, as the push trigger
  did. The token is a secret of the `production` environment, which only `main` deploys to, so a workflow on another
  branch cannot read it. A missing secret warns and passes, so CI stays green until the owner adds it. `RELEASE_FREEZE`
  replaces taking the trigger off as the freeze, because the trigger is gone.
- **Two build services, one workflow.** `build` keeps its id and builds the `worker` target, so `inspectionsRelease.ts`,
  the job runs and the cron jobs keep reading it. The new `build-web` builds `web`, and `release-main` builds it beside
  `build` in one parallel step and deploys `app` and `web` from it. Both builds start at once, so they read the newest
  commit of `main` at the same moment, and the release waits only for the slower one. The default target,
  `all-services`, lets the change ship before the owner sets any target.

## Risks / Trade-offs

- The two builds read `main` separately, so a push that reaches it between the two reads gives a release two commits.
  Pinning `$GITHUB_SHA` would close that window, but Northflank's run api documents no commit field for a build node,
  and a wrong field would fail every release once the push trigger is gone. The next push's release builds both images
  again.
- A private GHCR package rejects the anonymous token, and every build compiles. The owner makes the package public
  after its first publish. The compile log line shows the path in the build log.
- Two builds per release use two builders at once. Each is smaller, and the worker build skips the web app, Storybook
  and the docs.
- The web build still copies the whole repository, so a change to the crate or the worker misses its layer cache.
  Narrowing that copy would need a file list for the web build, and a file it missed would fail only at deploy time.
- A release whose source reader jobs failed compiles the crate in both builds on Northflank. Those builds measured
  4.70 GB for the worker image and 8.53 GB for the web image, and both build services keep 32 GB.
- The first release after the change deploys `temporal-inspections`, because the Dockerfile is in its hash.
