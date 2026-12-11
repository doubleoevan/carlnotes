# Tasks

## 1. Approval and baseline

- [x] 1.1 Record design approval in apply-notes.md: the six subjects and 26 types, the severity rubric and ceilings, a public create becoming private, no Security-specific filter on members' surfaces, secret-only redaction in code stills, the platform speech route, the own-key Opus fallback, deterministic ranking, the Opus titles alias, Claude-only Fix Prompt rows and Growth weekly. Verify each decision is listed with its approval date.
- [x] 1.2 Start `bun run eval:inspection-findings` before changing any inspection prompt, alias, finder or model. Record the baseline commit, scores, call costs and settings in apply-notes.md. Verify the Performance, Quality and Tech Stack labels are unchanged.

## 2. Contracts, vocabulary and storage

- [x] 2.1 Add the `security` kind, its six subjects, 26 finding types and the `testFirst` Fix Prompt shape to the domain-model skill. Verify `bun test scripts/scheduleTerminology.test.ts` passes and a grep for each subject identifier finds the skill entry.
- [x] 2.2 Register `security` in `packages/contracts/enums.ts` and `inspectionKinds.ts`: types, subjects, `FINDING_TYPE_SUBJECTS`, names, constants from decision 13, the `testFirst` shape and `SECURITY_INSPECTIONS_ENABLED = false`. Test all 26 type-to-subject mappings, refusal of a cross-kind report and `isInspectionEnabled("security") === false`.
- [x] 2.3 Add the `inspection_kind` value `security` and the `topics` check constraint, compared as text, in one migration with `bun run db:generate`, with a marker that `migrate.ts` seeds Security's rows from after commit. On an isolated database, verify it applies after 0230, existing rows pass and a public Security row is rejected.
- [x] 2.4 Run `bun scripts/check-contract-freeze.ts`. Verify released mobile snapshots still read the new kind, subjects, finding types and the `securityModelUnavailable` refusal reason, and record any snapshot impact in apply-notes.md.
- [x] 2.5 Make the plan card suffix in `packages/core/lib/planCards.ts` read the Security flag and drop the `plannedInspectionNames.security` special case. Test that every Enterprise, Growth and Scale line keeps “(soon)” with the flag off and loses it with the flag on, for both billing intervals.
- [x] 2.6 Make Security follow its plan's frequency in `inspectionOwnerFrequency`, whatever choice was saved, and offer the weekly choice through `canScheduleWeeklyInspections` only for the other kinds, in the preview and on the Topic page. Test that a saved monthly choice leaves a Growth Security Topic weekly and that its preview starts weekly with no choice.

## 3. Never public

- [x] 3.1 Make `toInspectionVisibility` turn a public Security create into private, as it does for a private repository. Test that a create naming `public` writes a private Topic.
- [x] 3.2 Add the refusal text and `isSecurityVisibilityRefused` to the contracts. Call it in `saveTopic.ts`, `apps/api/tool/topicTools.ts` (MCP `edit_topic`, chat and room proposals, the podcast switch), Team moves and admin topic edits. Route-test each path, the admin override included, for the refusal and an unchanged visibility.
- [x] 3.3 Refuse Security on the free public repository path in preview and create. Test that a Premium account gets the existing plan refusal and no free choice.

## 4. Access

- [x] 4.1 Record in apply-notes.md, as a follow-up for every kind, that pending team invitees see every Topic row on the team page and admins see invite and private profile cards without a repository grant check. Change neither.
- [x] 4.2 Give Security the `security` README badge label, with badge tests for its label and its score.

## 5. Model allowlist

- [x] 5.1 Export the Security allowlist from the contracts: `anthropicStandard`, the `anthropic`, `bedrock` and `vertex` providers and the Opus model ID test. Unit-test the accepted ID forms in decision 7 and the refusal of Fable, Sonnet, Haiku and every OpenAI ID.
- [x] 5.2 Add the four `health-inspection-security*` aliases to `litellm-config.yaml` and a config test that each names `anthropic/claude-opus-*`. Run `bun run litellm:restart` and verify each alias answers through the local proxy.
- [x] 5.3 Map every Security role in `toInspectionModelAliases` and `inspectionScriptModel` to the Security aliases, and throw if the bound model is not `anthropicStandard`. Test that the full read, incremental read, recheck, guidance, titles, field notes and script calls each resolve to an allowed alias.
- [x] 5.4 Refuse a disallowed model for Security in `checkInspectionTopic.ts` preview and create with status 400, without `toPlatformInspectionModel`'s substitution. Route-test Fable, OpenAI and an admin override.
- [x] 5.5 Apply the allowlist in `customerInspectionGrant` and check the provider and model again in `inspectionDispatch` before any body is sent. Test Anthropic, Bedrock and Vertex grants, the account's Opus fallback, the `securityModelUnavailable` OpenAI refusal, a paused run after lost access and an alias the proxy reports as another model.
- [x] 5.6 Refuse a Security recommendation outside the allowlist in `managePlatformInventory` and in the Fix Prompt model rows. Test both admin actions.

## 6. Reading, verification and redaction

- [x] 6.1 Add the Security finder, recheck, `prepare-security-guidance.md` and episode wording prompts under `packages/models/prompts/` with thin builders, and `inspection-security-conduct.md`, the fragment that the Security finding pass splices and that the shared titles and field notes prompts splice only for Security. Verify frontmatter, interpolation, nonce fencing, registration, the prompt smoke test, and that the other kinds' finding pass, titles and field notes prompts read the same text as before.
- [x] 6.2 Add the isolated candidate pre-pass: the JS and TS sink list and the secret text pass, emitting `InspectionFindingCandidate` only. Test each sink, entropy names, placeholders that emit nothing and a marker-writing config that never runs.
- [x] 6.3 Accept Security reports through the shared finder with closed types, severity ceilings and the exposed `isOnHotPath` rule on first reports and rechecks. Test each ceiling, an unread control and an unknown reachability that yield no finding.
- [x] 6.4 Redact `hardcodedSecret` and `secretExposure` literals in code before storing every finding field, field notes and guidance. Test that a unique key marker appears in no stored or assembled text.
- [x] 6.5 Update the Inspection row of the root routing table and the affected workspace AGENTS.md files for the new prompts and the candidate module. Verify each documented path exists.

## 7. Codebase Takeaways

- [x] 7.1 Give Security its own branch in `publishRepositoryTakeaways` that writes only `security` facts. Test a Security read on a repository Performance also inspects writes no `product` or `performance` fact.
- [x] 7.2 Admit security facts, with their corrections and `rejectedPaths`, only for Security readers in `eligibleFacts`, leave a Security Topic's votes on shared facts to the pool like any other Topic's, compare only readable facts in the identity check and show security facts in a Security Topic's Codebase checklist. Test each scenario in the repository-memories spec.

## 8. Ranking, report card and Fix Prompts

- [x] 8.1 Rank open and reopened Security issues in code by severity, hot path, reopened, distinct sites and fingerprint, and persist the order. Test ties, the first 30, filter stability, chapter order and export order, and that no ranking call is made.
- [x] 8.2 Score the six Security subjects with the existing report card formula and multipliers. Test the overall and subject rows, the hot path multiplier and that the report card stays inside the Topic.
- [x] 8.3 Add the `testFirst` steps, the rotation line for `hardcodedSecret` and the private tracking line to `assembleFixPrompt.ts`, and seed the Claude Code recommendation rows. Test both formats, the export limit and order, redacted text and zero new model calls on read.
- [x] 8.4 Verify Fix all keeps the Security order and subject subsets, and counts each issue once.

## 9. Episodes and films

- [x] 9.1 Record Security episodes and films through the existing inspection workflow with the Security wording rules. Test a quiet week and an incremental run, authorized media requests and no public feed entry.
- [x] 9.2 Replace secret values in Security code stills, the issue's literal and any key, token or password the secret text pass recognizes, and leave every other line unchanged. Test a committed key still and an injection still.

## 10. Reader experience

- [x] 10.1 Remove the preview-only guards in `packages/core/lib/newInspection.ts`, carry `security` through preview and create and gate the option on the flag. Name a customer's Opus model in the preview. Update the Security story and compare the web and mobile dialogs with the flag off and on.
- [x] 10.2 List `security` in MCP `create_inspection` only while the flag is on, create the Topic invite only and name the Security inspection in the tool overview. Test the flag-off tool list, a non-member read and `edit_topic` with `public`.
- [x] 10.3 Add a Security section to `apps/docs/src/content/docs/topics/health-code-inspections.md` covering scope, subjects, severity, privacy, models, Fix Prompts and schedules. Verify `bun run build:docs` and run `bun run docs:embed`.
- [x] 10.4 Show an own key's `securityModelUnavailable` refusal in the new inspection dialog as a toast through `onWarning`, turn Security off in the kind picker without “(soon)” until the dialog closes, and preview Performance in its place with the url and the picks kept. Test the state changes and drive the web story through the refusal.

## 11. Evaluation and release

- [x] 11.1 Add `evals/inspection-findings/repositories/security-portal` with the ten planted weaknesses, ten look-alikes and the excluded `legacy/` workspace, and its labels. Verify manifest hashes, fingerprints and exclusions with the offline fixture tests, and update `evals/README.md`.
- [x] 11.2 Run the evaluation until Security reaches at least 9/10 planted, zero look-alike or excluded hits and at most two extras, each classified by a person. Verify the alias and marker assertions pass and commit `evals/results/inspection-findings.json`.
- [x] 11.3 Measure a full and an incremental Security read on CarlNotes. Record tokens, cost, duration and the Opus titles difference in apply-notes.md.
- [x] 11.4 In one change, turn `SECURITY_INSPECTIONS_ENABLED` on with the passing result, and drop “(soon)” from the plan cards, the Feature windows and `apps/docs/src/content/docs/account/plans-and-limits.md`. Verify the card lines, the dialog and the MCP enum offer Security.
- [x] 11.5 Run `openspec validate add-security-inspection --strict` and `bun run check`. Verify the disabled and enabled states, the flag-off rollback and unchanged Performance, Quality and Tech Stack Topics.

## 12. Ship review decisions

- [x] 12.1 Run chat on a Security Topic on a Claude Opus alias: the reply, the podcast player's questions and a team room's reply, with no question or finding embeddings, no suggested reply, and the turn priced at Opus rates. Test that each call resolves to the Security alias, check the three call shapes live, and test that other Topics keep their models.
- [x] 12.2 Add the files that an incremental Security read's selected files import, from the planner's allowance, or turn the read full. Test a changed helper behind a route and its middleware.
- [x] 12.3 Keep a Security finding's local result if the planner counts its file unchanged, and give a Security recheck on an incremental read the changed files beside the finding's file. Update the Security recheck prompt and test both paths.
- [x] 12.4 Narrow the finder prompt's source and reach lines to Injection, Access control and Input handling.
- [x] 12.5 Raise the subject combine limit to 64 KiB for every kind. Test a 40 KiB and a 70 KiB incremental read.
- [x] 12.6 Run `bun run eval:inspection-findings` and commit its result with the per-kind `suites` rows.

## Workflow follow-up

- Archive the change with `openspec archive add-security-inspection --yes` through `/ship` after review.
