# Proposal

## Why

A change to one product rule can require edits in three packages, two screens and a test fixture. The Quality inspection will show readers where that work comes from, which fixes matter most and how to make them safely.

## What Changes

- Add `quality` as the fourth planned Health Code Inspection kind. Cover 34 checks in seven subjects across languages. Follow the repository’s own written rules and exclude Performance, Security, formatting, lint and test coverage.
- Use the pinned snapshot, Repository map, permitted Codebase Takeaways and a JavaScript and TypeScript pre-pass. Verify each issue against the code and prepare its fix guidance during the Inspection.
- Keep every verified issue. Show Carl’s top 30 first, grade all seven subjects and let readers export up to 500 open fixes from the latest read in rank order. Pair a rule prompt with a sweep prompt for each module’s Naming and comments issue.
- Give every signed-in account one extra public Quality topic. Check it monthly, starting with a full read, then reading changes and skipping unchanged commits. Apply the same schedule to free public Tech Stack when it ships.
- Schedule paid Quality monthly on Enterprise and weekly on Growth and Scale. Carry the kind through web, mobile, MCP, plan cards, Feature windows, the podcast and film.
- Measure quality, cost and margins before launch. Keep current prices and Stripe settings.

## Capabilities

### New Capabilities

- `quality-inspections` defines the 34 checks, rulebook precedence, evidence thresholds and severity rubric.

### Modified Capabilities

- `repository-inspections` adds kind selection, Quality snapshot scope and monthly inspections of public repositories.
- `authorization` separates free public eligibility from paid inspection rights.
- `domain-schema` records the kind and enforces the account allowance.
- `daily-spend-cutoffs` gates free public work across plans.
- `monthly-budget-cutoffs` separates free inspection work from the owner’s monthly fund.
- `subscription-billing` covers frequency, plan copy, cost attribution and the private repository offer.
- `inspection-findings` defines Quality verification, ordering, filtering and grouping.
- `repository-memories` adds cited Quality facts to the permitted pool.
- `inspection-report-cards` applies Quality severity limits and ranked Fix all.
- `fix-prompts` adds Quality guidance, paired prompts and ranked exports.
- `inspection-podcast-episodes` covers the ranked show and one pattern worth keeping.
- `mcp-server` extends the existing inspection tools and their permission checks.
- `eval-harness` adds an independently scored Quality suite and release evidence.

## Impact

The change touches shared contracts, database constraints, the reader and worker, LiteLLM, API and MCP reads, both apps, plan copy, docs and evaluation fixtures. It adds a pinned parser to the reader. Existing installations, model access, read planning, grading and film rendering remain shared.

Approved for implementation without commits, pushes or Stripe changes.
