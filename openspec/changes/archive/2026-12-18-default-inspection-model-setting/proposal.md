# Proposal

## Why

Development spends on Claude Fable 5.2 because every inspection kind but Security defaults to it. A development default
of Claude Opus 5.5 lowers that spend, and production keeps the evaluated default.

## What Changes

- A server setting, `DEFAULT_INSPECTION_MODEL`, names the default model of Performance, Quality and Tech Stack. Unset,
  the evaluated default applies, so production runs as before. Doppler `dev` sets `anthropicStandard`, and
  `dev_personal` inherits it.
- The api, the estimates, the worker's unbound model calls and the podcast episode script resolve the default through
  the setting. A Topic's saved model and an eval's named model still win.
- A preview, the workspace picker's read and a platform short refusal name the default, so web and mobile preselect it
  and estimate a pick as the server does.
- The findings eval saves a run on another default under that model's name, so the badge result stays production's.
- An Inspection whose podcast episode is deleted while its topic video renders ends its rendering stage at the next
  status read.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-model-access`: the default of Performance, Quality and Tech Stack can come from the server setting.
- `eval-harness`: a findings eval on another default saves its result under that model's name.
- `inspection-podcast-episodes`: a deleted podcast episode ends the Inspection's rendering stage.

## Impact

`packages/server/inspectionSettings.ts`, the estimates and the preview, refusal and modules responses in
`packages/contracts`, `apps/api/inspection`, `packages/db`, `packages/models`, `packages/pipeline/inspections`,
`packages/core`, `apps/worker/workflows/runInspection.ts`, `evals/inspection-findings` and their docs. Doppler `dev`
gains one value. LiteLLM and Northflank are unchanged.
