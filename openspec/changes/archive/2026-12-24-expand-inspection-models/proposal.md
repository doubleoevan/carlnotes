# Proposal

## Why

Claude Opus 5.6 has lower input and output prices than Fable, the default for Performance, Quality and Tech Stack. The picker should show only the models each kind can use.

## What Changes

- Make Claude Opus 5.6 the default reader and podcast script writer after verifying both read modes against the existing accuracy requirements. Keep Fable 5.2 selectable and use it for platform guidance and rechecks.
- Keep every existing Topic’s model and baseline. Apply the new default only when creating a Topic without an explicit selection.
- Reuse the web and mobile AI model select. Show only eligible choices for each kind and restore the earlier choice after Security.
- Test GPT-6.3 Astra as the replacement for GPT-6.2 Astra, including stored Fix Prompt recommendations. Keep GPT-6.2 Sol. Test Gemini 4 Carbon, Grok 4.7, Grok 4.6 and GLM 5.3 as platform readers.
- Release each new provider only after it passes the fixture and routing checks. Keep GPT-6.2 Astra after the proposed upgrade missed a planted issue and reported a false positive. Spend at most $60 across this change’s evaluations.
- Price whole calls at each model’s threshold and use measured token mixes for estimates. Keep retries on the chosen provider and preserve spending limits.
- Explain which providers receive code, the owner’s choice and each provider’s retention and training terms. Publish only the new uses that ship. Add no consent step or notice.

## Capabilities

### New Capabilities

None. The change extends existing Inspection and trust policies.

### Modified Capabilities

- `inspection-model-access` governs the default, eligible choices, Security, same-provider fallback, rates and estimates.
- `repository-inspections` aligns the Security dialog with the allowlist.
- `inspection-findings` separates discovery from judgments and verifies multi-step calls.
- `inspection-podcast-episodes` binds script routing, fallback and pricing to the kind’s default.
- `eval-harness` specifies evidence reuse, per-model acceptance and the shared spending cap.
- `monthly-budget-cutoffs` ties first estimates to recorded usage and keeps the minimum.
- `deploy-mechanics` sets provider credentials and role effort on the proxy.
- `domain-schema` covers the new default, preservation of existing Topics and stored model recommendations.
- `fix-prompts` shows the released Astra recommendation while preserving admin edits.
- `customer-trust` aligns Privacy, Trust, subprocessors and the security FAQ.
- `docs-site` explains selection, code recipients and estimates in the inspection guide.

## Impact

The change touches shared contracts, the dialog’s existing adapters, API admission, scheduled starts, the worker, Drizzle, LiteLLM and the fixture harness. It needs an isolated migration replay and separate proxy. It adds no provider SDK, customer credential type or UI component. Published model choices, documentation, telemetry coverage and actual deployments must agree.
