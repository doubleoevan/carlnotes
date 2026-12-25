# Proposal

## Why

Carl reads Vue and Svelte components as text today. A request made once per rendered row can sit in a template,
while its implementation lives in a script or a separate module. An incremental read can miss the caller, and
Tech Stack can miss the only place a package is used.

## What Changes

- Give Vue and Svelte full support. Read all scripts and the template as one file. Keep original source lines in
  symbols, checks, evidence, links and Fix Prompts. Read a damaged block as lines and keep parsing its neighbors.
- Follow component tags, event handlers and expressions into the code they use. Resolve selected files through
  static aliases, workspace packages, re-exports, Nuxt auto-imports and SvelteKit routes. Keep uncertain files
  in scope. Never run the repository's configuration.
- Keep the JavaScript and TypeScript checks and their names. Look for requests per row, unbounded rendering,
  deep watches over growing data and independent requests that delay a page. Require evidence for each issue.
- Extend the shared file rules, caller planning and npm package checks. Refresh only selections missing Vue or
  Svelte syntax evidence. Keep map version 2 and continue interrupted Inspections without charging twice.
- Prove both frameworks on local fixtures and at the existing 345 MB limit. Price only new suites and changed requests and use
  one $60 spend record. Evan runs real-repository Inspections after deployment.

## Capabilities

### New Capabilities

None. The existing Inspection capabilities cover the change.

### Modified Capabilities

- `source-reader` reads scripts, templates, declarations, calls and framework conventions at original locations.
- `repository-inspections` applies common exclusions, per-kind test rules and component subject selection.
- `inspection-read-planning` follows component callers in both maps and refreshes older baselines selectively.
- `inspection-findings` verifies component evidence and adds two precise Performance finding types for deep
  watches and sequential page requests. The static check names stay the same.
- `quality-inspections` counts framework entry points and template uses before suggesting removal.
- `security-inspections` checks executable expressions and credentials within the existing subject boundaries.
- `inspection-upgrades` connects verified component uses to npm releases and Fix Prompts.
- `inspection-source-metrics` measures both frameworks and the mixed tree at the current limit.
- `eval-harness` adds Nuxt, SvelteKit and npm component cases with separate scores and a priced release order.
- `docs-site` explains full support, the first read and the limits of static resolution.

## Impact

The change reaches the Rust reader, shared contracts, Inspection pipeline, versioned Performance prompt, tests,
benchmarks, evals and guides. Verify compatibility with released clients before enabling the two new finding
types. Keep the existing report, storage, CI image route and npm registry client. No new service, UI, repository
execution, dependency patching or Dockerfile build step is planned.
