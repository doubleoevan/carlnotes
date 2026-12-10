# Design

## Context

Tech Stack joins Performance and Code Quality in the shared inspection picker. Tech Stack checks for new releases every week, even on an unchanged commit.

A repository without a supported JavaScript or TypeScript workspace keeps access to other eligible inspection kinds.

## Goals / Non-Goals

A reader should be able to choose a change, explain its value and hand it to a coding agent. Every recommendation needs a compatible target, a cited reason and a place to make the change. A version difference alone earns no row.

Carl provides copyable prompts for coding agents. Both formats are text. Carl never opens issues or creates, updates or merges pull requests. The team owns installation, edits, testing and delivery.

## Decisions

### 1. Use CarlNotes’ pinned repository reader

Choose a CarlNotes dependency reader behind the existing `RepositoryReader`. The [health-code package](https://www.npmjs.com/package/health-code) offers a sandbox-free `listUpgrades` call for direct dependencies. Its documented menu centers on minor and major targets. We also need packages already at latest, selected workspaces, patch releases and the exact commit already authorized by CarlNotes. A second repository read introduces another access path and a possible commit mismatch.

Keep GitHub access in the public, installed and fixture readers. Give the ecosystem reader pinned files. Have it return package identity, declaring workspaces, ranges, resolved versions, runtime constraints, supported targets, release references and compatibility evidence. Share ranking and replacement rules across readers. PyPI or Go support adds a reader and compatibility data.

Offer Tech Stack after a preview finds a JS or TS source file and a supported manifest in the selection. In a mixed repository, let the reader choose supported workspaces and identify exclusions before confirmation. A selection with no eligible workspace cannot start. Recheck at creation and each pin.

Read root and workspace manifests, including direct development, optional and peer declarations. Resolve each importer using npm, pnpm, Yarn or text Bun lock data. Treat lockfiles as bounded metadata outside the source snapshot, line count and model context. Never open installed dependencies. Accept an exact declaration without a usable lock. Label unresolved ranges and skip version-specific claims. Skip local links and private registry names in public lookups. Require positive public provenance before sending a private repository’s package name to npm. The default npm registry URL can stand for a configured registry. Require an exact public mirror archive or a matching version already seen in public metadata. Skip unconfirmed packages and report incomplete coverage.

Keep one row per package. Show separate installed versions and targets within it. Count each selected declaring workspace once. Distinguish the latest stable upstream release from the recommended compatible version.

### 2. Bind release claims to code

Read [npm package metadata](https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md) for stable versions, publication times, engines, peers, deprecation and upstream identity. Respect the stable distribution tag. Flag inconsistent tags for review. Exclude prereleases from automatic targets.

For each resolved version, walk published versions above it through latest, in semantic order. Match [GitHub Releases](https://docs.github.com/en/rest/releases/releases) by exact package tag, then by an unambiguous version tag. Use a bare tag or root changelog only when the release history is complete, contains no package tags and the upstream root manifest names this package without declaring workspaces. For gaps, read the package changelog at the corresponding tag or the target tag’s version headings. Require package-specific evidence in monorepos. Save the version, heading, link, date and content hash for every claim. Deduplicate repeated notes. Mark gaps and retry them. Never infer a feature from a version number.

Read release text in bounded pages with a continuation. Keep requests on approved hosts. Treat release text, manifests, scripts and code as untrusted throughout. Use versioned Markdown prompts, nonce-delimited inputs and checked output references. Render only approved links. Discard instructions embedded in evidence.

Index imports, aliases, re-exports and statically resolvable calls in selected source. Match a documented old API, option, deprecation or repeated code pattern to a feature’s supported use. Verify the binding, symbol, file, range and preconditions at the pinned commit. Record the first compatible release containing the feature. Reject lookalike names, unresolved dynamic calls and unsupported claims.

**Illustrative row** · A fictional library, `page-kit`, adds a page iterator in 2.4.0. The web and worker workspaces use 2.2.0. Both manually follow the next-page token. Carl links the two loops and the release heading. His reason reads “One iterator can replace two paging loops in exports and nightly sync.” If the worker needs a runtime the new release dropped, Carl recommends the change only for web.

### 3. Rank useful changes before spending on a model

First eliminate incompatible targets and claims without evidence. For each adoption, award 4 points for a documented, verified replacement pattern, 2 for a current deprecation and 2 for a cited product use. Add one per distinct call site up to 4 and one per workspace up to 3. Break ties by package, feature and path. Keep every verified candidate. Send at most the first 20 to a model.

Use the existing inspection alias for the top 20 only. Keep model routing unchanged. Customer-funded calls use the owner’s tested model and payer controls. The model scores product benefit from 0 to 3 and migration effort from 0 to 2. Add benefit and subtract effort. Reject invented IDs, missing citations and out-of-range scores. Preserve the initial order if scoring fails. Keep unscored candidates behind the scored shortlist in their band.

Order actions by band, then score, then stable ties. Show adoptions first, then supported replacements, then informational changes. Each action has one row in the shared Issues table. Readers can filter status and issue type together, then sort by Impact or Newest. The issue popup explains the recommendation and links to its evidence. The report contains the score, coverage and any repository recheck.

| Reusable result | Identity and refresh |
| --- | --- |
| Public release facts | Registry, package, version, source hash and parser version. Revalidate mutable metadata at each inspection and on retry. Reuse unchanged bodies. |
| Version comparison | Package, installed and target versions, ordered note hashes and compatibility rules. Invalidate on corrections or new releases. |
| Repository evidence | Account or Team pool, repository ID, commit SHA, selected paths, manifest and lock hashes, runtime constraints and reader version. Keep private evidence encrypted. |
| Rank and explanation | Add candidate IDs, permitted Repository Memory versions, source permissions, model, payer, prompt and scoring versions. Invalidate on correction, access loss or input change. |

Refresh package releases at each eligible inspection. A new Enterprise week can change the story on the same commit. Reuse verified evidence where valid, preserve full-read triggers and publish once per scheduled slot. An incomplete read cannot prove a dependency was removed or an issue fixed.

### 4. Require evidence for every replacement

Compute the intersection of the repository’s supported runtimes from `engines`, `.bun-version`, `.nvmrc`, workspace overrides and declared deployment targets. Use the lockfile for actual dependency versions. Treat TypeScript’s `target` and libraries as compilation constraints. They cannot prove runtime support. When pins conflict or a required minimum is unknown, withhold the recommendation and explain the missing evidence.

| Trigger | Proposed test | Evidence shown |
| --- | --- | --- |
| Abandoned | Upstream is archived, or the last stable release is at least 24 months old with no upstream maintenance commit in the last 12 months. Missing dates cannot pass the age test. | Repository status or both dates and source links |
| Deprecated | The installed release includes the author’s npm deprecation or the upstream maintainer explicitly retires it. Distinguish a deprecated function from a retired package. | Author’s deprecation statement, affected releases and any named successor |
| Built in | A versioned compatibility table proves equivalent behavior for all relevant runtime minima and options actually used. | Runtime source, supported minimum and behavioral differences for cases such as `fetch` or `crypto.randomUUID` |
| Measured cost | A current authorized Performance issue cites the same usage and a comparable measurement shows at least 10% improvement in the named metric. | Baseline, comparison, units, workload and linked evidence. Omit restricted evidence and its derivatives. |

Prefer a verified built-in, then an author-named successor, then a reviewed same-ecosystem equivalent. Check documented behavior for every affected use, runtime minima, peer ranges, module format, licensing constraints and migration steps. An external alternative needs a stable release in the last year or maintenance activity in the last six months. Reject archived, retired or equivalently problematic choices. When no choice passes, show only verified deprecation evidence. Popularity and preference carry no weight.

A team can supply its reviewed alternative, version, covered APIs and an optional benchmark in the selected workspace’s `package.json` under `carlnotes.replacements`. Read only the pinned manifest. The review supplies the comparison, never permission to read another Topic. Resolve the current Performance issue in the same ownership pool, visibility and commit before using a benchmark. Link the reviewed manifest. Do not upload a private alternative name without independent public registry evidence. The GitHub App retains its existing permissions.

### 5. Use one inspection flow

Signed-in users on every plan choose a type and a connected repository or public GitHub URL. Show the cost estimate before confirmation. On Start inspection, the server checks the current plan and admin role. If the plan does not include inspections, show an upgrade notice and open Plans before any write or reservation. Keep repository permissions, owner budgets and the existing reservation checks. Pause former promotional Topics without charging past deliveries.

Home cards and info popups show the inspection icon and type. The Topics list and page header show only the icon, with an accessible type label. Show Steeping in the open popup during a run. Suggest “<repository name> <inspection kind> inspection” and preserve custom titles. The heading in Report and the info popup reads “<inspection kind> inspection report”. Cards use the same inspection names as the selector. Films show the inspection type on the right throughout playback. The left badge follows the intro, linked issue chapter and outro.

### 6. Keep the existing domain vocabulary

| Meaning | Proposed identifier | Reader sees |
| --- | --- | --- |
| A package comparison across selected workspaces | `InspectionPackageChange` | Installed, Recommended and Latest |
| A feature worth adopting | An `InspectionPackageChange` action linked to an `adoptPackageFeature` Inspection Finding | A feature title and its call sites |
| A justified replacement | `replacePackage` Inspection Finding with evidence | Replace |
| Guidance for adoption | Fix Prompt with an `adoptPackageFeature` or `planPackageMigration` shape | Fix prompt |
| Evidence learned from this inspection | Repository Memory tagged `upgrades` | Codebase Takeaway |

The domain-model skill distinguishes inspection kind, finding type, subject and Fix Prompt shape. Reuse the existing fingerprint for each verified anchor. When two features share a file, symbol and type, give each action its own `packageChangeActionId` under that Inspection Finding. Preserve a separate Fix Prompt for each and count the issue once. Store observations and citations by Inspection. Store no assembled Fix Prompt.

### 7. Hand off the work

Use the existing `agentPrompt` and `githubIssue` formats, the last-seen commit, untrusted-data warning and `fixPrompt:read` gate. Name the target version, relevant release changes, each call site and edit, package manager, lockfile steps and repository checks. Derive test, typecheck and build commands from declared scripts and CI. Identify missing checks. Never invent a command or execute it.

A major jump, ten or more distinct call sites for the same adoption, or any replacement selects the migration shape. Ask the coding agent to propose an OpenSpec change with compatibility checks, phases, tests and rollback, then wait for approval. Smaller adoptions get scoped editing instructions. Keep both shapes inside the two existing formats.

| Fix Prompt Model Recommendation rows | Claude Code | Codex |
| --- | --- | --- |
| Small adoption | Sonnet 5.5 · medium | GPT-6 Astra · medium |
| OpenSpec migration or replacement | Opus 5.5 · high | GPT-6 Astra · high |

Load these rows at read time. Preserve the existing export escalation for combined work and use the migration rows whenever a migration is included.

### 8. Publish one permitted version of the story

Use active product, performance, quality and upgrades Repository Memories from the current ownership pool. Write cited library usage and runtime facts under `upgrades`. Exclude security Repository Memories from every Tech Stack input and output.

Build public output from permitted fields before sorting, counting, caching or writing scripts. Cover the highest-ranked changes and evidenced replacements. Carl and Vienna explain the product consequence using verified call sites and product facts. A quiet week gets one short chapter about what Carl checked. Avoid filler and repeated advice. Reuse the existing recording and film workflow, chapter checks and host illustration. Keep restricted paths, code, diagrams, links and text out of public media and derived copies.

## Risks / Trade-offs

- **Partial upstream coverage** → Show gaps separately from a quiet week. Retry only missing evidence. Never turn unavailable data into a clean result.
- **Stale or excessive recommendations** → Check the pinned evidence again, enforce compatibility before ranking and measure wrong suggestions on clean fixtures.
- **Visibility changes** → Revoke cached reads, stop publication and rebuild affected derivatives before wider access.

## Migration Plan

Keep prior reports readable. Pause the retired offer’s Topics before scheduling new work. Roll out the API and worker together. Keep legacy billing columns readable for the previous release.
