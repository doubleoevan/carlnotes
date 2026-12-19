# Tasks

## 1. Publish the binary from CI

- [x] 1.1 Add `scripts/sourceReaderImage.ts`: the crate's tag, the anonymous GHCR pull with its digest and
  architecture checks, the version check, and the `tag` and `pull` commands, with tests over a fake registry
- [x] 1.2 Add CI's `source-reader` job: the paths filter on pull requests, the registry check on pushes, the tests and
  release build on `ubuntu-24.04`, the run in the runtime's base, and the `publish-source-reader` job that publishes the
  binary-only image

## 2. Pull the binary in the Dockerfile

- [x] 2.1 Replace the Rust stage with a Bun stage that pulls the crate's tag and falls back to
  `scripts/compile-source-reader.sh`
- [x] 2.2 Remove the pin check's Rust rule and its tests

## 3. One image per service

- [x] 3.1 Split the runtime into the `web`, `worker` and `all-services` targets
- [x] 3.2 Build both targets in CI's image smoke and pass both to `scripts/image-smoke.sh`
- [x] 3.3 Add the `build-web` build step to `release-main.json`, deploy `app` and `web` from it, and drop the push
  trigger, with the release workflow test updated

## 4. Start the release from CI

- [x] 4.1 Add CI's `start-release` job, its missing-secret warning and the `RELEASE_FREEZE` skip

## 5. Docs and measurements

- [x] 5.1 Document the flow in the crate's and the root AGENTS.md, the deployment guide, the runtime architecture
  table, the README and the stale references list
- [x] 5.2 Measure each image's builder disk peak and build time before and after, and record them in the deployment
  guide
