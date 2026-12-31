# Proposal

## Why

An owner can choose the reader on a new Inspection but cannot change it on an existing Topic. The form prices Opus as a whole-code read even when the worker shares file notes. A fixed $500 ceiling can also cut short a read the owner already funded.

## What Changes

- Let the owner change the next reader in Edit inspection on web and mobile. Keep Security on Opus and connected models under the customer's control.
- Show the measured selection's price as the owner switches models. Use the same estimate and range for confirmation.
- Keep work in progress on its original model. Retire previous quotes and explain the next full read.
- Allow up to twice the confirmed estimate for finding issues, with separate finishing funds and a $500 fallback for an unknown estimate. Refuse an underfunded start.
- Let readers collapse Skill and Episode transcript. Put the AI-CPU icon after Skill and keep Copy available.
- Approve the reviewed screenshots changed by the preceding release.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-model-access` covers the owner’s choice and model restrictions.
- `repository-inspections` covers editing and starting a saved selection.
- `inspection-read-planning` covers the full read and model-aware prices.
- `inspection-findings` covers the finding pass and recovered spend.
- `spend-reservations` covers funding and the runaway guard.
- `monthly-budget-cutoffs` covers refusal before spending.
- `topic-detail-page` and `podcast-episode-pages` cover collapsible Skill and Episode transcript sections.

## Impact

The shared form, client, API, repository settings and worker use the stored platform model, pinned running model and admitted finding Budget. The existing columns cover these changes. Models, prompts and provider rates stay the same.
