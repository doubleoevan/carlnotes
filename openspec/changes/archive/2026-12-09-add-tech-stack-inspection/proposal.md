# Proposal

## Why

The Tech Stack inspection shows a team which new library features could improve its product, where to use them and how to verify each change.

## What Changes

- Add the planned third inspection kind, `upgrades`. Introduce it as **Health Code Inspection** and call it the **Tech Stack inspection**. Use “What's new in your stack, and where your code can use it.”
- Refresh the list on the owner’s schedule for JavaScript and TypeScript repositories. Rank useful changes, cite their release notes and link the affected code.
- Give each adoption a Fix Prompt to copy into a coding agent. Keep all GitHub links read-only. Require an OpenSpec migration plan for major upgrades, widespread changes and every replacement. Count Replace issues under Stack health.
- Let everyone signed in complete setup. Check for Enterprise or admin access when they start an inspection. Show the inspection type on home cards and info popups, and the inspection icon on compact topic images.
- Bring the same list, report card and actions to web, mobile and the Model Context Protocol (MCP). Carl and Vienna cover the changes that matter to the product.

## Capabilities

### New Capabilities

- `inspection-upgrades` covers dependency evidence, compatibility, release matching, ranking, replacements and the list.

### Modified Capabilities

- `repository-inspections` and `inspection-read-planning` cover eligibility and scheduled refreshes.
- `authorization` and `subscription-billing` cover inspection access, owner budgets and plan copy.
- `inspection-findings`, `fix-prompts` and `inspection-report-cards` cover actionable issues, adoption guidance and scoring.
- `repository-memories`, `inspection-podcast-episodes` and `inspection-topic-videos` cover evidence, publication rights and scheduled stories.
- `mcp-server`, `eval-harness` and `docs-site` cover agent reads, release criteria and customer guidance.

## Impact

Extend the existing Inspection workflow, pinned GitHub readers, stored evidence, plan gates, shared components and model routing. Read public npm metadata and upstream release notes. Keep private data within its authorized scope. The team runs its checks in continuous integration (CI). CarlNotes never installs packages, executes repository code or uses Runta.
