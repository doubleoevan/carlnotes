# CarlNotes agent guide

## Working in this repository

- Use Bun as the only runtime and package manager. Use `bun install`, `bun run <script>`, `bunx <pkg>` and
  `bun test`. Never use npm, npx or Node.
- Use the Bun workspaces in the module map. Run the TanStack Start web app on Vite with `bun run dev:ui`
  and `bun run build:ui`. The api serves public pages through the web server build. Never use Bun's full-stack
  server pattern (`Bun.serve` with HTML imports or `bun --hot`).
- Access Postgres through Drizzle in `packages/db/`. Do not use `Bun.sql`, `pg` or a raw client.
- Follow the project skills in `.agents/skills/`. Use the [agent setup guide](apps/docs/ai-scaffolding.md)
  to connect an agent or diagnose a missing workflow.
- Use OpenSpec for features. Propose, apply and verify in order using the agent's generated workflows
  (`/opsx:propose`, `/opsx:apply`, `/opsx:verify` in Claude Code). Keep changes in `openspec/`.
  Archive only through the project `ship` skill (`/ship`) with `openspec archive <name> --yes`. Never run `/opsx:archive`.
- Run `bun run check` before any handoff. The pre-push hook and CI run the same `scripts/preflight.sh` gate.

## Module map

Workspaces are `apps/*` and `packages/*`. An app imports packages and never another app, except that `@carlnotes/client`
and `apps/web` import `AppType` and the auth type from `@carlnotes/api` as types only. A package imports only the
packages before it in its chain: `contracts` → `client` → `core` (universal, with `nightshift` standing apart as the
design system) and `server` → `db` → `emails` → `models` → `pipeline` (server). A server package may import a universal
one.
`scripts/check-package-boundaries.ts` enforces the order in preflight.

Apps, the deployable entry points:

- `apps/web/` — the TanStack Start app: the file routes under `apps/web/src/routes/`, the pages they render, components,
  providers, and the DOM-bound hooks, lib, and stores. A public page renders on the server for a visitor and a crawler.
  The sign-in pages, a route behind sign-in, and every route when the request brings a session cookie render in the
  browser. Its Storybook, the Nightshift component browser, builds to static files the api serves at `/nightshift`,
  and its MCP Apps views build to two scripts and one stylesheet, which the api writes into each MCP view's html.
- `apps/api/` — the Hono server: routes, authorization, billing, chat rooms, tasting notes, teams, invites, share cards,
	  sender-only Personal sources and account-scoped agent routes under `personalSources/`, Topic Posts under
	  `topicPost/`, the Topic Widget's page and resize script under `topicWidget/`, the news under `news/`, a podcast
	  episode's film beside it under `podcast/`, the Dashboard pages' reads under `dashboard/`, the Scan Calendar's reads
	  and writes and its feed under `scanCalendar/`, inspection Topics, their Inspection Findings, and Fix Prompts under
	  `inspection/`, the site search, page head data, viewer and listener counts, the MCP server and its MCP Apps views,
	  and the document routes (public inspection badges, the sitemap, the feeds, the llms files, the IndexNow key, and
	  security.txt). Two services start its one entry: `app`, and `web` under the process name `web` (`bun run web`), which
	  the public domain's path routes send the pages, documents, and public images to.
- `apps/worker/` — the Temporal worker, its workflows and their activities under `workflows/`, an Inspection's
  among them, the scheduled sweep, the monthly budget reset, the docs embed, the nightly dashboard
  snapshots, and the modules only the sweep reads.
- `apps/docs/` — the Starlight docs site, built to static files the api serves at `/docs`, with the architecture, development services, deployment, design, and release notes guides beside it.
- `apps/mobile/` — the Expo app: CarlNotes for iOS and Android on a development build, with the routes under
  `apps/mobile/app/`, the Nightshift theme through Uniwind, its implementations of the Nightshift component contracts
  with an on-device Storybook in development builds, and EAS Build and Update. It depends on the universal packages
  alone, stays out of the production image, and its native Topic-note routes and account-owned drafts, and its accessibility bar live in its AGENTS.md.

Packages, private `@carlnotes/<name>` workspaces that export source, in dependency order:

- `packages/contracts/` — the zod contracts and request payloads, enums, plans, Source definitions, and the other
  universal modules every workspace may import.
- `packages/client/` — the typed api clients. An app configures the base url and how an error shows.
- `packages/core/` — the DOM-free lib, stores, hooks, and React components that web and mobile share. Portable
  components compose platform adapters; DOM elements and native controls stay in their apps.
- `packages/nightshift/` — Nightshift, the design system: every color token, the radius scale, the elevation, the
  fonts, and the type roles in TypeScript, the email values, the `cn` class merge, Carl and Vienna's shared portraits,
  the coffee mug and the sign-in
  providers' icons both apps draw, the component contracts under `components/` that each app's implementation builds
  on, and the `tokens.css`, `mcpViewTokens.css`, `uniwind.css`, and Figma files written from the tokens.
- `packages/server/` — env settings, monitoring, analytics, hmac, retry, concurrency, and the public fetch: everything
  that reads `Bun.env` or a server SDK.
- `packages/db/` — Drizzle schema, migrations, quotas, the Redis store, object storage, and the job lease. Neon
  Postgres, Redis, and R2.
- `packages/emails/` — the react-email templates, the send every email goes through, and unsubscribe.
- `packages/models/` — LiteLLM, `writingModels.ts` for routes and prices, `inspectionKeyResponse.ts`, budgets, moderation, telemetry, speech, transcription,
  ffmpeg, and the prompts under `prompts/`.
- `packages/pipeline/` — the scan pipeline: ingesters, review, chat replies and retrieval, attachments, link previews,
	  private Personal sources confirmation and Topic matching under `personalSources/`,
  the new major versions of packages under `majorReleases/`,
  the podcast episode, its film render, offline video scenes and fixed-input benchmark under `topicVideo/`, the images of a Resource's page that its
  films show under `resourceImages/`, what follows a Topic Post's publish under
  `topicPosts/`, an Inspection's repository reader, snapshot, finder, rechecks, and comparison under `inspections/`,
  the topic image render, the card and cover drawing with its fonts under `assets/fonts/`, and the
  Temporal client.

Beside them at the root:

- `crates/source-reader/` — the source reader, the Rust binary that parses source files and package manifests for an
  Inspection: the repository map, the static check candidates, and the package call sites.
  `packages/pipeline/inspections/sourceReader.ts` runs it in the reader child, and `packages/contracts/sourceReader.ts`
  defines its request and result. CI's `source-reader` job builds and tests it on linux/amd64, and its
  `publish-source-reader` job publishes an image of the binary alone to `ghcr.io/carlnotes/carlnotes/source-reader`,
  tagged with the sha256 of the crate's files from `scripts/sourceReaderImage.ts`. The Dockerfile pulls the binary by
  the same tag and compiles the crate with `scripts/compile-source-reader.sh` only if the pull fails. No Northflank
  build compiles Rust.
- `scripts/write-nuget-package-tables.ts` — `bun run nuget:package-tables` reads the listed NuGet packages from
  nuget.org and writes the packed tables that tie a type in C# code to its package, for the source reader, and the list
  of the packages' versions, for the pipeline. `--show <name>` prints one package. `scripts/dotnetAssembly.ts`,
  `dotnetMetadata.ts`, `dotnetMethods.ts` and `dotnetSignatures.ts` read an assembly. `nugetPackageFile.ts`,
  `nugetPackageTypes.ts`, `nugetShippedTypes.ts`, `nugetMemberTexts.ts`, `nugetMembersTable.ts` and
  `nugetPackageTables.ts` read a package and write the tables. Their tests read `scripts/fixtures/AcmeKettle.dll`, whose
  source is beside it.
- `packages/pipeline/inspections/swift-package-modules.json` records the public Swift Package Index packages and
  their modules. The Inspection guide documents the source, ownership rules and privacy checks.
  `bun run eval:inspection-findings:swift-release --plan` prices the Swift release suites.
- `scripts/write-gem-contents.ts` — `bun run gem:contents` reads the listed gems from RubyGems.org and writes the
  constants, the `require` paths and the methods that tell each gem apart, for the source reader, and the gems that each
  one brings in, for the pipeline. `gemFile.ts` reads a gem, `gemDeclarations.ts` runs the source reader on its files,
  `gemNameOwners.ts` chooses the gem that a name belongs to and `gemContentsTable.ts` writes the lists.
- `Dockerfile` — one target per kind of service: `web` for `app` and `web`, `worker` for the workers and jobs, and
  `all-services` for both. A push to `main` releases through CI: once migration replay passes and the source reader jobs finish,
  the `start-release` job starts Northflank's `release-main` workflow through its API, which builds both
  images at once and deploys them. Neither Northflank build service builds on push. The
  [deployment guide](apps/docs/deployment.md#release-jobs) has the order and the owner's setup.
- `scripts/inspectionPublicationMatrix.test.ts` runs the 52 publication cases through a local workflow with recording and delivery stubs.
- `bun run inspections:calibrate ID` reads finished Inspection usage and prints the quote, actual cost and complete-read projection. It never starts a read or changes the database.
- `bun run inspection-reports:backfill` previews report recovery. The migration job applies it without sending email.
- `bun run db:worktree` isolates schema work through Neon and a directory-scoped Doppler configuration.
  `bun run db:replay BASE_SHA` compares local installs with the model from `scripts/drizzleModel.ts`.
  `bun run db:drift` checks shared dev against its ledger. See `packages/db/AGENTS.md` for the migration guard.
- `scripts/prepare-smoke-database.ts` — `bun run db:prepare:smoke` migrates the Smoke workflow's isolated database
  and seeds the Topic Findings and vectors used by chat and search checks. With `--migrate-only` it seeds nothing, which
  `bun run test:inspection-integration` starts with.
- `server.json` — the remote MCP Registry manifest for `com.carlnotes/carlnotes` at `https://carlnotes.com/mcp`.
  Validate it with the official `mcp-publisher validate server.json`. Namespace proof and publication stay manual.
- `infra/` — the service configs the app runs beside: litellm, the Northflank pipelines, and the cloudflared
  dev tunnel for Sign in with Apple's callback and Resend's inbound webhook.
- `content/blog/` — the blog posts `apps/api/content.ts` serves.
- `dependency-advisories.json` — the reviewed allowlist of high and critical advisories that do not apply, each with
  its GHSA id, package or crate, reason, and review date. `bun run check:advisories` reads it in CI's `advisories` job.
- `patches/` — the dependency patches `bun install` applies, named in the root package.json's `patchedDependencies`.
- `evals/` — the evals that measure the model-facing prompts, their graders, and the review pipeline, one folder each,
  the inspection findings eval under `inspection-findings/` with `inspectionFindingsEval.ts` as the entry and
  `inspectionEvalPlan.ts` for selection. `techStackFixtures.ts` holds the frozen Tech Stack digests and expected scores. `securityProofEval.ts` runs the Security proof suite. `proofOffline.ts`
  checks its fixtures offline. The fixture repositories include `model-calls`,
  `worker-deploys`, the Python `inventory-service` and `tech-stack-python.json` fixtures, the Rust `parcel-tracker` and
  `tech-stack-rust.json` fixtures, the Java and Kotlin `order-fulfillment` and `tech-stack-jvm.json` fixtures, the PHP
  `recipe-marketplace` and `tech-stack-php.json` fixtures, the C# `clinic-scheduling` and `tech-stack-dotnet.json`
  fixtures, the Swift `harbor-orders` and `tech-stack-swift.json` fixtures,
  the Ruby `bike-rental` and `tech-stack-ruby.json` fixtures, the Go `freight-gateway`, and the Vue and
  Svelte `event-tickets` and `library-loans`.
  The eval has the ordered `python-release`, `rust-release`, `jvm-release`, `php-release`, `csharp-release`,
  `ruby-release`, `swift-release` and `component-release` plans in `releasePlans.ts`, their runner in `pythonRelease.ts`, their scores in
  `releaseScores.ts`, fixture revision checks in `inspectionReleaseSuite.ts`, repeat rules in `reliabilityRules.ts`,
  request comparisons in `componentRelease.ts`, component evidence in `componentCandidates.ts`, repeated fixture checks
  in `inspectionReliability.ts`, the guidance gate in
  `decisionRelease.ts`, the fresh Opus gate in `opusRelease.ts`, a pinned `--dogfood-carlnotes` check and model and
  read-mode comparisons in `evals/results/scoped-reads/`.
  Evals share `evalHarness.ts` and `evalResults.ts`. See `review-pipeline/fireworks-selection.md` and `reviewWriterControls.ts`. Register templates in `promptCoverage.ts`
  and dependencies in `evalFingerprint.ts`. `bun run check:eval-coverage` checks them offline.
  `bun run eval:status` estimates changes. Its paid `--run` uses `evalMeter.ts` and `evalSpend.ts`.
  `text-moderation/` and `topic-memory-search/` check safety and privacy. The latter and both suites under
  `personal-sources-context/` require isolated fixtures. `evalPrivate.ts` guards the destination and private files.
  `bun run eval:labels` starts `labels/review.ts`. The Nightshift page under `apps/web/src/evalReview/` builds with
  `build:review` and `vite.review.config.ts`. See [the eval guide](evals/README.md). Paid runs stay out of `bun test`.
  The Evals workflow runs the promptfoo evals in CI, report-only.
- `contracts/` — the frozen api contracts: `<app-version>.json`, every route the mobile app reaches at that version as
  standalone JSON Schema, written by `bun run contract:freeze`, and `releases.json`, the app versions submitted,
  released, or retired. `scripts/check-contract-freeze.ts` fails preflight on an api change an unretired snapshot
  could not read or send.
- `ui-tests/` — the visual UI checks: the selection of the stories that a push reaches, the web stories' image captures
  in the pinned capture container, their comparison with the approved baselines, the report, and the approval command,
  which writes the baselines to `ui-tests/baselines/`. The UI tests workflow runs them after a push, nightly, and by
  hand, report-only. Its unit tests run in `bun test`, and none of them captures a story.

Each app and package has its own AGENTS.md with entry points, layout, and commands.

## Routing table

Use [the routing table](apps/docs/agent-routing.md) to choose the files and skills for your task and see which
modules to skip. Read the relevant module's AGENTS.md before editing it.

## Never read

Generated or archived paths that burn context:

- `packages/db/migrations/` — generated SQL and snapshots; the schema is `packages/db/schema/`
- `apps/web/src/routeTree.gen.ts` — the route tree Vite generates from `apps/web/src/routes/`; the routes are the files
- `apps/web/dist/`, `apps/docs/dist/` — built web app, component browser, and docs output
- `packages/nightshift/tokens.css`, `packages/nightshift/mcpViewTokens.css`, `packages/nightshift/uniwind.css`,
  `packages/nightshift/figma/` — generated from the Nightshift TypeScript source
- `crates/source-reader/data/nuget-package-tables.bin`, `packages/pipeline/inspections/nugetPackageVersions.json` — the
  tables of NuGet packages that `bun run nuget:package-tables` writes
- `crates/source-reader/data/gem-contents.json`, `packages/pipeline/inspections/gemDependencies.json` — the lists of
  gems that `bun run gem:contents` writes
- `apps/mobile/uniwind-types.d.ts` — the class-name declarations Uniwind generates from the theme; the source is
  `packages/nightshift/uniwindCss.ts`
- `apps/mobile/.rnstorybook/storybook.requires.ts` — the stories index Storybook's Metro wrapper writes; the sources are
  the `*.stories.tsx` files
- `coverage/` — test coverage output
- `ui-tests/baselines/` — approved image captures, stored in Git LFS, and their manifests; `ui-tests/AGENTS.md`
  describes them
- `ui-tests/output/` — a UI test run's image captures, diffs, and reports
- `openspec/changes/archive/` — archived OpenSpec changes
- `.agents/skills/{ai-sdk,vercel-react-best-practices,web-design-guidelines,impeccable,ponytail,ponytail-review}/` — vendored skills,
  loaded on demand
- `.agents/skills/{eval-audit,validate-evaluator,write-judge-prompt,write-code-eval}/` — vendored eval skills, loaded on demand
- `.agents/skills/{ast-grep,openai-codex-rust-patterns,rust-best-practices}/` — vendored Rust skills, loaded on demand
- `bun.lock`, `skills-lock.json` — lockfiles
- `node_modules/`

## Verification

The [agent edit hooks](apps/docs/ai-scaffolding.md#edit-checks-for-coding-agents) in `.claude/settings.json`,
`.codex/hooks.json`, `.gemini/settings.json` and `.opencode/plugin/guardrails.mjs` run `bash scripts/check-edits.sh`.
Git selects tracked changes since the merge base with `origin/main` or local `main` when no remote ref exists.
Include untracked files that Git has not ignored. CI supplies the pull request base or the commit before the push
for the changed-manifest check.

Preflight and CI run `bash scripts/check-edits.sh --all` and `bun scripts/check-agent-parity.ts` first.
The parity check uses `scripts/agentParity.ts` to check agent settings, skill discovery and workflow shortcuts.
`scripts/check-comment-groups.sh` calls `scripts/check-comment-groups.ts` for the counter in `scripts/commentGroups.ts`.
The counter's `isCommentGroupSource` skips the Rust files of the eval fixtures under
`evals/inspection-findings/repositories/`.
`scripts/verify-comment-sweep.ts` checks the original sweep's source and compilation against its recorded baseline.

CI's `inspection-integration` job runs `bun run test:inspection-integration`. The script migrates the job's own
Postgres and runs every `*.integration.test.ts` suite but the chaos suite. The gate skips those suites because it has
no database.

`bun run check` also runs Biome, adopted component conventions, the package boundary check, the dependency pin
check (`scripts/check-dependency-pins.ts`), the dead-code check (`bunx knip`), the component parity check against the
contracts and `apps/mobile/parity.md`, the client parity check against `apps/mobile/parity.md`, the purchase path
check (`scripts/check-purchase-paths.ts`) that keeps checkout and the portal out of the mobile app's reach, the
contract freeze check against `contracts/`, `tsc -b`, the Temporal workflow bundle check, the source reader's
`cargo fmt --check`, clippy, tests and release build, the test suite, the MCP view tests and the browser telemetry
tests in Chrome. The gate needs `cargo`: rustup installs the toolchain that `crates/source-reader/rust-toolchain.toml`
pins.

The dependency pin check fails if `.bun-version` differs from the tag of the Dockerfile's `oven/bun` stages, or if a
root `patchedDependencies` key names a package version the lockfile does not install. It also fails if
`docker-compose.yml` runs another LiteLLM image, by tag or digest, than `infra/litellm/Dockerfile` starts from.
`bun run check:advisories` is not part of the gate: it asks the npm registry and GitHub about `bun.lock` and the source
reader's `Cargo.lock`, so CI runs it in the `advisories` job. Its rules are in `scripts/dependencyAdvisories.ts`, the
pin check's are in `scripts/dependencyPins.ts`, and both checks read the lockfile through `scripts/lockfile.ts`.

`scripts/check-component-conventions.ts` runs the focused convention in
[jsx-conventions](.agents/skills/jsx-conventions/SKILL.md). `componentConventionFiles.ts` owns the feature roots,
Nightshift mapping, exact compound exceptions, and six adopted files. `componentSyntax.ts` parses module-local TSX;
`componentConventions.ts` checks primary count/name and local props names. `componentConventionReport.ts` delegates
export purity, filename matching, and stable nested component identities to Biome through `biome.components.json`.
This syntax check does not resolve project types or arbitrary wrappers: unresolved identities require review and
fail strict selection. `bun run report:components` inventories legacy files without failing on findings;
`bun run check:components` enforces only the adopted set in preflight. Both fail on operational errors. Fixtures in
`componentConventions.test.ts` and `componentConventionsCli.test.ts` exercise syntax, real Biome rules, and exit codes.

Knip fails on a file, an export, a type, or a declared dependency that nothing uses. A file that only a script, a
`new URL(...)`, or a string loads is an entry point in `knip.jsonc`, with a comment that names its loader. An exception
names one item, never a glob, and an exception that matches nothing fails the check.

The component parity check also fails when both apps define a component file of one name, outside their primitives,
and either file does not import from `packages/core/components/<Name>.tsx` a value it renders or an `…Elements` adapter
type it implements. It fails on a primitive both apps keep without a Nightshift contract too. Either passes once the
`## Separately built components` table in `apps/mobile/parity.md` lists it with a kind (`platform API`,
`platform difference`, or `not yet shared`) and a reason, and a row fails once its pair is shared or its name is gone.

The package boundary check also fails on a third-party import its workspace does not declare, a value import of a dev
dependency in code the production image runs, and a package that the web app's `@carlnotes` packages import but
`apps/web` does not declare. The Docker build runs `bun run check:built-dependencies` after `build:ui`. It fails on a
package that the web server build leaves external but `apps/web` does not declare in `dependencies`.

## Rules (always-on)

- Mobile changes start with the matching web implementation and its Nightshift components. Reuse the existing
  component first; matching its appearance with separately maintained code is not component reuse. Extract portable
  components into universal packages so both apps consume one implementation; app-to-app imports remain forbidden.
  Before adding a mobile renderer, identify the concrete platform dependency that prevents reuse and check whether
  a small platform adapter resolves it. When a mobile renderer is necessary, keep it thin, compose existing mobile
  Nightshift components, and share the data, formatting, visibility rules, and state logic. Preserve the web's
  structure, controls, and behavior. Record actual component reuse separately from shared logic and platform replacements.
  A component both apps define under one name renders or adapts its same-name component in
  `packages/core/components/`, or `apps/mobile/parity.md` lists it under Separately built components with its kind and
  reason.
- Use the same domain terminology, component names, and filenames for corresponding web and mobile concerns.
  Keep framework-required routes and genuine platform differences. Document the reason when a counterpart needs
  a different name; avoid mobile-only synonyms for the same component or action.
- Mobile parity includes formatting, visibility, and styling. Compare rendered web and mobile states before hand-off.
  Check every section, action, badge, count, permission gate, and loading/empty/error state, plus typography, spacing,
  colors, icons, button variants, dividers, truncation, and overflow. Fix omissions without waiting for the user to
  identify them. A platform convention or accessibility need can justify an adaptation; implementation convenience
  cannot. Record the web references, necessary adaptations, and unverified gaps. Follow `apps/mobile/AGENTS.md`.
- Put a single-line `//` comment in imperative voice above each logical group of two or more statements.
  Review the comments in order for accuracy. Keep uncommented runs to eight statement lines or fewer.
  Edit hooks run `bash scripts/check-edits.sh` on changed files. Preflight and CI check every `.ts` and `.rs` file,
  including declarations and tests. In Rust, `//`, `///` and `//!` lines are comments, and `use` blocks and `#[...]`
  lines are skipped like imports. The counter exempts `.tsx` and the Rust files of the eval fixture repositories.
  Run `bash scripts/check-comment-groups.sh --all` locally.
- A `package.json` lives at the root, in `apps/<name>/`, or in `packages/<name>/`, and in the inspection eval's fixture
  trees under `evals/inspection-findings/repositories/`, which no workspace reads. The module map above has the import
  order. A universal package (`contracts`, `client`, `core`, `nightshift`) depends only on universal packages and holds
  no Bun, Node, or DOM global. A module goes to the lowest package whose dependencies it needs, among the packages that
  import it. `scripts/check-structure.sh` and `scripts/check-package-boundaries.ts` enforce it.
- State lives in module scope behind exported functions, in a `packages/core/stores/` or `apps/web/src/stores/` module,
  or in a hook. Author a class only for an `Error` subclass, or for many instances with their own lifecycle that
  something outside holds. A single-instance class is a singleton, which is a module with extra steps.
- Domain nouns and rejected terms: the `domain-model` skill is the single source, the frequency and follow rules
  included. `scripts/scheduleTerminology.test.ts` checks the frequency rule in the test suite.
- Bash runs from the repo root: relative paths only, never prefix commands with cd. Scripts and hooks assume repo-root cwd.
- Diagnostic and probe commands must be static: never `$(...)`, backticks, `${...}` expansion, or `find -exec` —
  permission rules cannot auto-allow these, so every use prompts. Read files with the Read tool; extract JSON with `jq`,
  preferred over `python3 -c`.
- Never print secret values. Check presence with `grep -c '^NAME=' .env`; the agent shell has no Doppler-injected
  secrets, so verify env wiring by running the real command under `doppler run` and reading its output.
- Check `package.json` scripts before opening the README; the README's Development section explains them.
- Per-process scripts are `dev:<module>` / `build:<module>`; bare `dev` is the multi-process orchestrator, and no bare
  `build` exists — the Dockerfile runs the `build:<module>` scripts itself. When adding or changing package.json
  scripts, update the README Development section in the same change.
- A process started from outside the repo, a Northflank service, job, or cron, runs through a root script, never a
  file path, so moving a file changes only the script. Add the script in the same change as the process. The
  exceptions are the image's `CMD`, which the `app` service starts from and `bun run api` matches, and the worker in
  `smoke.yml`, whose env override has to follow `doppler run`. The `web` service starts through `bun run web`.
- Structure changes update the docs in the same change: a new, moved, renamed, or deleted folder, entry point, or script
  is included in the workspace's AGENTS.md, and in the root module map or routing table when it changes what they say.
- Thorough beats narrow scope. A fix, a split, or a follow-up the change can do now is done in the change, never
  deferred to "its own change" or a recommendation. Only work that needs the user's decision is left out, and it is
  named with the reason.
- Commits: ask first. "go ahead" at session start pre-approves commits for that session. Never push unless explicitly asked to.
  When asked to push, push to `main` unless the user names another destination. Fetch first and preserve existing
  remote commits; never force-push `main`.
- Before any main-spec read, creation, update, or deletion, resolve the candidate path and every existing parent
  against the selected planning root's real `openspec/specs/` directory. Reject traversal and symlinks that escape
  that directory. Apply this check to generated OpenSpec workflows as well as direct file operations.

## Skills

Rules agents and reviewers must honor, source copies at `.agents/skills/`:

- ship and audit-structure run the shared pre-push review and the read-only structure audit
- domain-model: the canonical domain vocabulary and its rejected terms
- ingester-authoring: ingesters return Resources only, never Findings; idempotent by canonical URL; one failing Source
  never aborts a Scan batch
- prompt-authoring: model-facing prompts live as versioned markdown under `packages/models/prompts/` with frontmatter
  and `{{variable}}` bodies, loaded by thin builders; never inline string literals; Carl addresses a "reader" where the
  app's code says "user"
- code-style, jsx-conventions, git-discipline: shared readability and git rules
- write-docs: clear, persuasive prose for READMEs, design docs, proposals, PR descriptions, and release notes
- vendored guidance: vercel-react-best-practices, web-design-guidelines, ai-sdk, impeccable, ponytail, ponytail-review
- vendored eval guidance: `eval-audit`, `validate-evaluator`, `write-judge-prompt`, `write-code-eval`. Follow [local eval rules](evals/README.md#local-rules).
- vendored Rust guidance: ast-grep for the source reader's YAML rules, openai-codex-rust-patterns and
  rust-best-practices for the crate. Where one disagrees with code-style on comments or naming, code-style wins.
- generated OpenSpec planning: openspec-new-change, openspec-propose, openspec-ff-change,
  openspec-continue-change, openspec-update-change, openspec-explore, openspec-onboard
- generated OpenSpec delivery: openspec-apply-change, openspec-verify-change, openspec-sync-specs,
  openspec-archive-change, openspec-bulk-archive-change. The CLI owns these files; archive through `/ship`.

Personal sources items, private summaries, and annotations have no automatic expiry. Their content remains encrypted until explicit deletion. Released read contracts retain nullable expiry fields as null. Optional conversation URLs survive the MCP picker outside matching and open from the shared AI sender label; missing references remain plain labels.

Topic Memories use `packages/contracts/topicMemories.ts`, `packages/db/schema/topicMemories.ts`, and
`packages/pipeline/updateTopicMemories.ts`. The worker's `topicMemories.ts` runs the scan child and historical
backfill. The Brew diary opens the shared Journal through web and Expo adapters. The root commands are
`topic-memories:backfill`, `topic-memories:repair-dev`, `eval:topic-memories`, and `smoke:topic-memories`.

Run `bun run litellm:restart` to recreate the local model proxy after a configuration change.
`scripts/rotate-encryption-keys.ts` rotates encrypted records through `bun run encryption:rotate` in the selected
environment or `bun run encryption:rotate:prd` in production.

Every feature change updates [telemetry coverage](apps/docs/telemetry-coverage.md) with its PostHog events, error handling, traces, logs and measurements. Test each action on every supported client and its server outcome.

Inspection file notes live in `packages/db/inspectionFileNotes.ts`. The pipeline runs `discoverInspectionFiles.ts` and `inspectFileLeads.ts` under `packages/pipeline/inspections/`, and `parallelFileRequests.ts` keeps up to eight of their requests in flight. The read suite and comparison are `evals/inspection-findings/fileReadEval.ts` and `analyzerComparison.ts`.

## Skill Topics

Skill Topics use packages/pipeline/packageSkills for public evidence, extraction and publication. The worker image runs apps/worker/publishSkills.ts as the separate skills-publish job. The manual suite lives in evals/package-skills. Its skillTrialWriter.ts records bounded reads and repairs. Its gradeRegistryGuides.ts scores registry guide pairs after verification. Only the external repository runs examples.

An Inspection selects published Skills through `packages/db/packageSkills.ts`. The resolver, pair plan and review live in `packages/pipeline/inspections/inspectionSkillInputs.ts`, `inspectionSkillPlan.ts` and `reviewInspectionSkills.ts`. The offline and paid fixture suite starts in `evals/inspection-findings/skillsEval.ts`. Only the grader reads answer keys.
