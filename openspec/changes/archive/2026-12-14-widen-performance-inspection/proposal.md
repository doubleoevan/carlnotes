# Proposal

## Why

On December 13, 2026, CarlNotes could start two eight-hour Inspection passes per replica beside Scans, but only Scan demand drove autoscaling. Performance missed that shared worker and cannot yet identify costly, unguarded model calls.

## What Changes

- Extend Performance from five subjects to seven and from four finding types to thirteen. Keep the existing inspection kind, schedule, permissions and spending limits.
- Grade **AI guardrails** (`aiCalls`) for missing spend limits, deadlines, concurrency bounds, resumable progress, prompt caching and context limits. Trace each call through its callers, helpers, provider configuration and SDK options before reporting it.
- Grade **Worker reliability** (`capacityAndDeploys`) for shared workers, unwatched queues and deploys that interrupt long work without recovery. Read worker registration alongside container, infrastructure and release files at the same commit.
- Let static checks direct the finder to evidence. Require verified lines, independent confirmation and a current recheck before changing a previous judgment. Count each mechanism once.
- Apply the existing score to each inspected subject and the repository overall. Show **Not inspected** without a grade or controls when the static checks find no applicable candidate or the subject session is incomplete.
- Extend the existing report rows and pipeline. Use simple capped static patterns for coverage, the existing verifier for citations, and the current fingerprint and comparison for overlap.
- Apply the revised Fix Prompt instructions to every shape. Merge shared fixes, order by file, measure locally and require one final results table.
- Carry the evidence into field notes, issue filters, Fix Prompts, model and effort recommendations, and Carl and Vienna’s episode outline. Explain the checks and the limits of a repository read in the inspection docs.
- Test guarded and unguarded paths in fixture repositories. On CarlNotes at `8cd417dd`, require the shared worker and reject reports against guarded calls.

## Capabilities

### New Capabilities

None. Both subjects belong to Performance.

### Modified Capabilities

- `repository-inspections` — Select deployment and infrastructure files under the Performance file rules.
- `inspection-read-planning` — Revisit unchanged callers and workers when a guard, queue, or release definition changes.
- `inspection-findings` — Extend the closed list, subject sessions, candidate checks, evidence verification, rechecks and field notes.
- `inspection-report-cards` — Score both subjects and distinguish missing coverage from a clean inspection across web, mobile and MCP.
- `fix-prompts` — Give one actionable default, consistent locations and a local verification plan across all shapes. Preserve model recommendations.
- `inspection-podcast-episodes` — Explain verified costs, safeguards and fixes in the planned chapters.
- `eval-harness` — Score the new fixtures and pinned CarlNotes case separately from the original detection bar.

## Impact

The change touches shared contracts, the snapshot and finder in `packages/pipeline/inspections/`, versioned prompts, worker activities, stored evidence and report reads. The web and mobile apps share the report rows. The API and MCP tools keep the current access checks.

Existing reports keep their scores. The first eligible Performance read under the new file rules needs a fresh snapshot and full-read estimate. The proposal changes no worker deployment or live provider settings.
