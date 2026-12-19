# Proposal

## Why

Northflank's build of release `35d43c51` was evicted for disk. The Rust stage added about 1.6 GB of toolchain, crates
and cargo output on top of the Bun stages, which were already near the 16 GB ephemeral disk of the `build` service. The
disk is now 32 GB, but every release still compiles a crate that rarely changes, and every image still builds the web
app, Storybook and the docs site, even for the workers, which run none of them.

## What Changes

- CI's new `source-reader` job builds the crate in release mode for linux/amd64 on a glibc no newer than the runtime's,
  runs its tests and the binary in the runtime's base image, and hands the binary to a `publish-source-reader` job,
  which publishes an image that holds only the binary to `ghcr.io/doubleoevan/carlnotes/source-reader`. Only that job,
  which runs none of the crate's code, holds a token that writes packages. The tag is a sha256 of the crate's files,
  `Cargo.lock` and `rust-toolchain.toml` among them. On a push the job builds only if GHCR lacks the tag, so it passes
  when it skips. On a pull request it builds and tests a Rust change and publishes nothing.
- The Dockerfile's `source-reader` stage works out the same tag from the same files, pulls the image, checks the
  layer's digest and the binary's version, and copies the binary in. A missing or unreadable image compiles the crate in
  the stage instead, so a deploy never fails on the image.
- The Dockerfile has one target per kind of service: `web` for `app` and `web`, which builds the web app, Storybook and
  the docs, and `worker` for the workers and jobs, which builds none of them. Both hold the binary, because the api
  estimates a small Inspection read itself. `all-services`, the default target, holds both, so a build service with no
  target keeps working during the move.
- **BREAKING** for operations: CI starts each release. Once the source reader's jobs have published or skipped, the
  `start-release` job starts Northflank's `release-main` through its API with a token kept as a secret of the
  `production` environment, which only `main` deploys to.
  `release-main` loses its push trigger, and the build services stop building on push. `release-main` builds the
  `worker` target on `build` and the `web` target on the new `build-web` service, and deploys `app` and `web` from the
  web build. The repository variable `RELEASE_FREEZE` replaces taking the push trigger off as the deploy freeze.
- The dependency pin check drops its Rust rule, because the Dockerfile no longer names a Rust version.
  `rust-toolchain.toml` is the one Rust pin.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `deploy-mechanics`: CI publishes the source reader's binary and starts the release; the Dockerfile pulls the binary
  by the crate's hash with a compile fallback; each service runs an image built for it; the image smoke checks both
  images.
- `emergency-switches`: the Rollback part names the `RELEASE_FREEZE` variable as the deploy freeze.

## Impact

- `Dockerfile`, `.github/workflows/ci.yml`, `infra/northflank/release-main.json`, `scripts/image-smoke.sh`, and the new
  `scripts/sourceReaderImage.ts` and `scripts/compile-source-reader.sh`.
- `scripts/dependencyPins.ts` and `scripts/check-dependency-pins.ts` lose the Rust rule.
- Northflank, by the owner: a new `build-web` build service, `build`'s target set to `worker`, build on push off on
  both, the workflow applied, and an API token stored as the `production` environment's `NORTHFLANK_API_TOKEN` secret,
  with the environment limited to `main`. GitHub: the GHCR package made public after its first publish.
- The inspection worker hash covers the Dockerfile, so the first release after this change deploys
  `temporal-inspections` once.
