# Tasks

## 1. Establish the baseline and contracts

- [x] 1.1 Confirm the implementation branch contains the multi-kind interfaces described in the design. Check that Performance has five subjects, four types and file policy 1 before widening it.
- [ ] 1.2 Start `bun run eval:inspection-findings` before any inspection prompt, finding pass or model change. Preserve the baseline commit, models, costs, duration, per-suite scores and coverage for comparison.
- [x] 1.3 Update the canonical domain vocabulary, then `packages/contracts/inspectionKinds.ts` and re-exports. Test seven ordered Performance subjects, exact labels, thirteen distinct types, defaults, legacy subject flexibility and cross-kind rejection.
- [x] 1.4 Add optional ungraded subject metadata to the stored and public report contracts. Verify legacy five-row samples, new graded and ungraded samples, display enums and `bun scripts/check-contract-freeze.ts`.
- [x] 1.5 Check the Drizzle text enums and encrypted cited sites against the contract. Test that new types, evidence, report metadata and historical rows round-trip without rewriting stored reports.

## 2. Select the snapshot and invalidate only affected work

- [x] 2.1 Extend Performance path selection in `inspectableFiles.ts` and bump `INSPECTABLE_FILE_RULES_VERSION.performance` to 2. Add table tests for every named file family, variants, excluded paths, module boundaries and the byte limit.
- [x] 2.2 Use the same rules in measurement, module sizes, preview, pin and snapshot creation. Test identical paths and byte totals, stable ordering, root selection and single counting of existing JSON, YAML and TOML inputs.
- [x] 2.3 Pass the effective policy through snapshot, checkpoint, read baseline and quote checks. Test old-quote rejection, fresh full pricing, same-Inspection resume and unchanged keys for the other kinds.
- [x] 2.4 Document the eligible files and workspace limits in `apps/docs/src/content/docs/topics/health-code-inspections.md` and the pipeline guide. Check the examples against the selection tests.

## 3. Find the calls and worker definitions

- [x] 3.1 Extend the Performance checks in `inspectionStaticChecks.ts`. Test direct, wrapped and aliased model calls, provider endpoints, worker and queue registration, release targets, decoys and deterministic per-subject bounds.
- [x] 3.2 Feed the candidates into their own sessions and combined incremental reads. Test candidate-first ordering, fresh partitions, continuation after an early ending, failed checks, seven-way Budget sharing and retry progress.
- [x] 3.3 Determine both subjects from capped candidates on the full selected snapshot. Test noEvidence, guarded clean calls and unfinished sessions without any additional stored coverage.
- [x] 3.4 Expand incremental paths through current and previous callers, helpers, proxy settings, queue signals and releases. Test config-only additions, edits, deletions, unrelated changes, removal of the last candidate and escalation at the byte limit.
- [x] 3.5 Update the pipeline and worker guides for candidate checks, coverage and changed evidence. Verify the documented scope and checkpoint fields against the session tests.

## 4. Verify, confirm and recheck

- [x] 4.1 Extend the Performance report and tool schemas and `verifyInspectionFinding.ts`. Test exact call-site focus, symbols, top-level config, the 200-line limit, supporting file, range and symbol checks, missing controls and invalid type-to-subject pairs.
- [x] 4.2 Update the versioned Performance findings and task prompts, subject instructions and existing shared control wording. Test every mechanism, counterexample, task restatement, untrusted input fence, cacheable prefix and absence of unresolved placeholders.
- [x] 4.3 Bind the guidance digest and independent confirmation to the current control path. Test inherited guards, a bypassing caller, unknown caching support, rate-limit recovery and incomplete evidence in `inspectionGuidance.test.ts`.
- [x] 4.4 Extend the versioned recheck prompt and current evidence builder. Test added guards and isolated workers with unchanged primary lines, moved code, present, absent and uncertain outcomes, severity, hot path and stale guidance invalidation.
- [x] 4.5 Prefer model-specific fan-out in the prompt and test repeated fingerprints, comparison, historical dismissals and independent causes with no identity mapping.
- [x] 4.6 Register any new fragments in the fallback registry and prompt smoke checks. Update `packages/models/AGENTS.md` and the pipeline guide. Verify the changed versions and dates, registry inputs, fallback builders and redaction with synthetic markers.

## 5. Grade and display the subjects

- [x] 5.1 Pass existing session completion through the worker and transaction into `toInspectionReportCard`. Test the 10,000-line example in the report-card delta, status exclusions, partial reads, no applicable work and full versus incremental equivalence.
- [x] 5.2 Update the report API, MCP report and findings reads, filters and subject exports. Test identical grades, coverage, permissions, open counts and trend across a five-row to seven-row transition.
- [x] 5.3 Reuse existing muted rows only. Start with the web report and Nightshift components. Adapt the shared `InspectionReportCard` rows, info popup and issue links for both apps. Test that “Not inspected” has no score or actions and that inspected clean rows show 100%.
- [ ] 5.4 Add shared stories and compare rendered web and mobile reports, filters and Fix controls in graded, missing, partial, loading, empty, error and restricted states. Record accessibility, wrapping, reuse, necessary native adaptations and remaining gaps.
- [ ] 5.5 Update the inspection docs and relevant contract, API and core guides. Run `bun run docs:embed` and check both subject names, the worked score, missing coverage and the effect on the overall percentage.

## 6. Explain the result and prepare the fix

- [x] 6.1 Update evidence passed to the architecture, field notes, titles and ranking prompts. Test durable facts, obsolete or rejected notes, subject names, existing top-30 order and the absence of unsupported claims.
- [x] 6.2 Carry verified measurements through both `measureFirst` formats, the dialog, MCP and exports. Test all nine types, guard revalidation, small, medium and large fix effort, current recommendations, export thresholds and missing rows.
- [x] 6.3 Supply the subject and permitted evidence to the episode outline and segment builders and their versioned prompts. Test both subjects together, the quiet fallback, rank, chapter ids, duration limits and the script check.
- [x] 6.4 Reuse existing secret redaction. Exercise redacted config through issue details, Fix Prompts, notes, email, episode and film. Test that synthetic sensitive values never reach reader-facing text or visuals.
- [x] 6.5 Document the measurements, recommendations and episode examples in the inspection docs. Verify the rendered page and update affected workspace guides and prompt checks.
- [x] 6.6 Apply the revised openings, escaping, range agreement, default decisions, local measurements, grouping and results table across every shape. Verify both formats, grouped exports and all existing guidance prompts.

## 7. Add regression cases and the pinned CarlNotes evaluation

- [x] 7.1 Add `model-calls` and `worker-deploys` under `evals/inspection-findings/repositories/`. Include six and three planted mechanisms respectively, guarded counterparts, a shared queue and out-of-selection decoys. Verify tree hashes, fingerprints, subjects, focus lines and fix effort labels without model calls.
- [x] 7.2 Exercise production selection, finder, verification and independent guidance in the new fixtures. Prove the scorer fails each miss, wrong site, duplicate or protected flag and cannot dilute the original 9-of-10 bar or other suites.
- [ ] 7.3 Add paired commits for a changed proxy guard and worker isolation. Check fixture plans without model calls, then compare full and incremental findings, coverage, scores and cost under the existing paired-read bar.
- [x] 7.4 Export the pinned commit with `git archive` to a temporary tree for the existing fixture reader. Add an explicit `--dogfood-carlnotes` mode to the existing evaluation script using the design’s pinned commit. Test local tree selection, positive worker evidence, guarded-site coverage, missing commit, partial coverage, no publication and exclusion of labels from finder inputs.
- [x] 7.5 Update `evals/README.md`, fixture guidance and affected module maps. Verify the documented commands and expected evidence, including the distinction between a shared process and one queue. Keep paid calls out of `bun test`.

## 8. Verify the integrated change

- [ ] 8.1 Rerun `bun run eval:inspection-findings` with the updated bundled prompts. Compare coverage, cost and duration with the baseline. Require the original bar, both new fixture suites and unchanged independent bars. Review unlabelled results and include `evals/results/inspection-findings.json` with the implementation.
- [ ] 8.2 Run `bun run eval:inspection-findings --dogfood-carlnotes`. Record the evaluator and inspected commits, actual model, effort, duration, cost and coverage. Require the verified shared worker at `createMainWorkers` and zero guarded model-call flags.
- [x] 8.3 Exercise an old report, a new full read and a config-only incremental read end to end. Compare UI, API, MCP, Fix Prompts and the episode with the same stored evidence and verify the rollback reader preserves both report shapes.
- [ ] 8.4 Run `bun run check` and `openspec validate widen-performance-inspection --strict`. Verify both pass and review the diff for unrelated changes before hand-off.

## Verification record for December 14, 2026

The implementation is in the local `widen-performance-inspection` checkout based on `588ad289144faa6cfe423b3e36fab3f2e05bf41d`. The pre-split input stays pinned to `8cd417dd119cd248a5e4966e0bc768099d32e9af`. The evaluator includes the uncommitted changes. The original checkout at `e84da41d` predates the multi-kind contracts. The managed workspace could not update its Git metadata, so only the OpenSpec change is mirrored there.

### Verified locally

- Strict OpenSpec validation passed before application and again after implementation. All four planning artifacts are complete. The patch applies to the current review base, including the fixtures and all seven spec deltas.
- The focused run passed **692 tests across 76 files** and all **105 bundled prompt checks**. The type build, boundaries for 14 workspaces, component and client parity, frozen mobile contract, workflow bundles, documentation build and web Storybook build passed.
- Regression tests cover calls after the hundredth hint, unrelated callers of a shared helper, masked multiline config, incomplete confirmations, explicit subjects that differ from type defaults and paid five-subject checkpoints.
- The seven fixture repositories loaded with their expected hashes. The two new suites ran through the production finder, verification, independent guidance and scoring with scripted model responses. Tests rejected wrong locations, duplicate or missing reports, flags on guarded sites and incomplete dogfood coverage. Scripted responses test the pipeline. They supply no live recall, cost or false-positive measurement.
- The dogfood plan exported the pinned commit with `git archive` and the existing fixture reader selected 3,960 files. All required paths were present. The checks returned 87 AI guardrails candidates and the capped 100 Worker reliability candidates. These counts are hints only.
- The paired plan changed 956 bytes, remained incremental and selected all eight expected paths, including the unchanged call and worker. A separate config-only check changed 192 bytes, selected both unchanged operations and both configurations, and exercised the comparison with two scripted absent verdicts. The 10,000-line example went from 65.92% to 100%. The old mobile reader kept the overall score and five known rows. The current reader retained the new coverage metadata.
- For 8.3, the API and MCP read matching report data from a test pool across a five-row report, both new grades, and a proxy-only recovery to 76.59%. Both issue locations appeared in the Fix Prompt export and their mechanisms reached the episode outline. No customer Inspection, publication or recording was started.

### Evidence still needed

| Tasks | Attempt and remaining check |
| --- | --- |
| 1.2, 7.3, 8.1, 8.2 | Started the baseline before changing the prompts or pass. The baseline, updated model eval, paired reads and pinned dogfood run all stopped before inference. Doppler could not find its token in the system keyring. No new score, paid receipts, model, effort, duration or comparative cost is available. The previous result file is unchanged. The shared-worker detection and absence of guarded model flags still require live verification. |
| 5.4 | Rendered the shared rows with both apps’ existing adapters and stand-ins for platform controls. The report and info popup agreed on text, link labels and Fix actions for member, visitor, restricted, legacy, graded and partial cases. The existing native sheet, press targets and web dialog remain. The Storybook server could not bind a port and the MCP smoke test could not launch Chrome. Native wrapping, touch and accessibility behavior, loading, empty and error states still need visual verification. |
| 5.5 | Built all 30 documentation pages. The updated inspection guide includes the new subjects, worked percentages, coverage, measurements and episode examples. `bun run docs:embed` stopped at the same Doppler keyring error. |
| 8.4 | `bun run check` and the final `bash scripts/preflight.sh` both reached the test suite. The final run had 7,816 passed, 46 skipped and 38 failed. Local listeners failed to bind, Temporal could not start ephemeral servers, and the environment denied process inspection for film tests. The same 38 failures recurred across 18 files. The full gate remains open. |
