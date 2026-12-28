# Proposal

## Why

A Security Fix Prompt asks for one failing example. A narrow fix can pass that example, and a test can stay green after someone removes its assertions. Readers currently cannot see which confirmed fixes have tests for the intended behavior.

## What Changes

- During a Security Inspection, ask the existing Opus guidance call for an optional public-safe sentence and two to six observable cases. Include both behavior to refuse and behavior to preserve. Exempt types where that check would mislead.
- Store expected behavior encrypted with the Inspection Finding. Select a test form from verified, local package evidence during the Inspection. Give eligible existing open and reopened issues the same treatment within the guidance allowance.
- Include the sentence, cases and proof test instruction in both Fix Prompt formats and every export. Keep the five steps, access checks and free reads. Preserve the original text when expected behavior is absent.
- Ask the existing recheck which cases the tests assert. Check credited tests locally by normalized digest and ask Opus only about changed tests within allowance. Carl reads source only. A test never decides whether the fix holds.
- Show a quiet mark for full coverage on fixed issues and count them among the report's confirmed fixes. Extend the corresponding private MCP responses. Keep scores, badges and public surfaces unchanged.
- Record enrichment attempts by evidence and prompt revision. Preserve the decision when adding behavior to unchanged evidence. Judge changed evidence normally. Keep dependency metadata outside model input, selection, scoring and estimates.
- Measure assertion quality and safe wording on planted fixtures before rerunning affected Security evaluations. Preserve the existing bars and spending controls.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `fix-prompts` covers guidance reuse, the stored test form and assembly for one or many issues.
- `inspection-findings` covers encrypted evidence, rechecks, retention, access and the row and popup mark.
- `inspection-report-cards` covers the private count of confirmed fixes with all cases asserted.
- `eval-harness` covers the proof suite and corrects the description of the Security fixture runner.

## Impact

The implementation touches shared contracts, one additive Drizzle migration, Inspection checkpoints and comparison, two versioned prompts, API and MCP reads, shared web and mobile components, docs and fixture evaluations. Existing Security conduct and Opus restrictions apply. It adds no service, runtime test dependency, customer CI step, prover, notification or public data. Other inspection kinds keep their current behavior.
