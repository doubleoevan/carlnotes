## Why

Inspections read projects outside npm. An administrator needs to tie a public Skill to an exact registry package and be able to tell what a release actually broke. A package name alone is ambiguous.

## What Changes

- Carry registry and canonical name through Topics, storage, search, MCP, evidence, checks and publication. Preserve existing npm references and folders.
- Reuse Inspection metadata, release ordering and package sources for PyPI, Go modules, crates.io, Maven Central, NuGet, Packagist and RubyGems.
- Put a language selector next to Package. Expose a language only after its isolated checks, hostile fixtures and guide comparisons qualify.
- Give the writer the language. Parse proposals without executing them. Fetch artifacts without executing package code, and verify changed packages in constrained offline runners behind one required check.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `topic-editing` — let admins select a qualified language and preserve npm defaults.
- `package-skills` — preserve the registry in each read, mutation, evidence reference, version comparison and package identity.
- `skill-publication` — select an isolated runner by package, maintain one required result and qualify each language independently.

## Impact

Both repositories change. The existing identity columns retain npm records. Only the earlier coverage migration is needed. Package selection stays admin-only. No publisher, job, credentials or production assignment will be enabled. Claude reviews the local changes before release.

Discover the official guide from the package and public Topic Sources. Start a new Skill at the highest available Findings choice.

Use Lucide’s `cpu-ai` for Skill across web and mobile. Show it in the existing Inspection pill on thumbnails and videos.
