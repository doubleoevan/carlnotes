# Tasks

## 1. The setting

- [x] 1.1 Read `DEFAULT_INSPECTION_MODEL` in `packages/server/inspectionSettings.ts`, with Claude Fable 5.2 if it is
  unset and an error for a name that is not an inspection model
- [x] 1.2 Resolve the default through the setting in the api's preview and creation, the estimates, the worker's
  unbound model calls and the podcast episode script
- [x] 1.3 Name the default in the preview, the workspace picker's read and a platform short refusal, and preselect and
  estimate it on web and mobile

## 2. The findings eval and the rendering stage

- [x] 2.1 Record the findings eval's model, and save a run on another default under that model's name
- [x] 2.2 End the rendering stage once the Inspection's podcast episode is deleted

## 3. Docs and checks

- [x] 3.1 Document the setting in `.env.example`, the development services guide, telemetry coverage and the AGENTS.md
  files
- [x] 3.2 Run a development Inspection and a Carl chat on Claude Opus, and pass preflight
