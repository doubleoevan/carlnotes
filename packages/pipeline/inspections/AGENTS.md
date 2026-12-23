# Inspection reports

- An Inspection reports what Carl found. Fix Prompts are the product. The episode and film show the evidence.
- Performance, Quality, Security and Tech Stack share one publication rule. Never fail closed or fast. A gap lowers coverage and carries a reason. Keep every finding and Fix Prompt, the report card and partial score, the podcast episode, film and one report email.
- Grade finished areas only. If no area finished, store the card with no numeric score or trend and show the issue count and coverage on the report. The badge shows the score, or the issue count with no grade, and never says partial. Label the rest incomplete. Compare scores only across like coverage and keep the last complete read as the incremental baseline.
- The quote is an estimate. Finish the read and report even when the cost exceeds it. Keep one Run action. Show any overage against the soft Budget in one line. Retain the runaway guard.
- Use “Carl” in customer copy when naming who reads the repository or reports a finding. In code, name the role or operation, such as `reader`, `finder` or `inspection`. Keep the brand out of identifiers, variables, types, components, routes, copy keys and test names.
- Health Code customer copy never says “audit”. An inspection Topic’s list of Inspections is the “Inspection log” on web and mobile, in accessible labels, emails, docs and MCP descriptions, and in code, tests and specs. Keep “inspection note” in the Binder.
- Never call an Inspection, a finding or a report an audit, a certification or a guarantee.
- Once an Inspection spends model money, it ends with a report.
- Reuse finished steps across retries, resumes and reruns. Charge each step exactly once.
- Retry errors with backoff, try a compatible fallback, then pause and resume automatically before recording a gap. Continue independent work. An optional cache or archive failure never blocks publication.
- Persist each reported issue immediately with its step charge. Losing a checkpoint can cost conversation context, never a finding.
- Keep the checkpoint through an outage. Notify the owner once, publish an interim report with media promptly and update it in place. Name fallback models and keep customer keys and code inside the chosen provider. Never send backfill mail.

## Scope, cost and Stop

- Lower the cost by reading less. Keep every finding type covered. If a scope loses a finding, restore that subject’s whole eligible selection. Run the affected suites and keep the version 19 gate at 39/39 planted issues and 97/97 labels.
- Share the groups in `inspectableFiles.ts`. Apply shared exclusions and Git attributes before measurement and snapshots. Reserve tests for Quality and the Security secret scan. Keep test-only package manifests and configuration for Tech Stack. Keep the per-kind snapshot identity independent of the coverage a previous complete read proves. Read only additions to a compatible baseline. Changing the model requires a new full baseline.
- `inspectionScopes.ts` owns the versioned subject paths. Its `rustOperationPatternsBySubject` names what only Rust calls an operation and matches `.rs` files alone. `rustScreenLibraryPattern` alone decides whether a Rust file is frontend code, because a folder named `web` or `client` usually holds server code. Settings, schemas and scripts in such a folder count only beside frontend code. `inspectionAgentReadiness.ts` counts distinct manifest targets and repository roots for both scope selection and the layout. Use those paths for the prompt, tools, evidence verification, continuation and recovery. Empty scopes receive no grade or Budget share. Keep scanner inputs as inert text in the isolated reader. Never load repository configs, plugins or tools.
- The source reader in `crates/source-reader/` is the only parser. Take syntax from its `InspectionSourceRead` and never parse a file or guess at a declaration in TypeScript. A map of fewer files is `limitInspectionMap` of the read's map, never a new read. Raise `INSPECTION_MAP_VERSION` if a map entry changes its meaning, which gives every Topic one full read.
- A file that the source reader cannot read is split off on every attempt of a durable Inspection, recorded as unread
  and named in the report. An estimate and an Inspection on the older workflow make one read. A time limit or a killed
  child on the whole selection reads it once more before the split, and a reader that fails on a one-line check file is
  not split. The split ends once eight files alone pass what is left of the output budget, and each batch that still
  waits is read once. A reader that is missing, rejects its request, fails the check file or reads no file is tried
  three times, then gives a degraded read: a map of paths, hashes and sizes with no symbols, imports or calls, one
  reader gap for the whole selection, and no static checks. `readerFailure` marks it. Carl still reads the files and
  the report publishes as partial, so the Topic keeps its last complete baseline and inspected commit, and the next
  read plans against them. `recordSourceReaderGap` records the gap of a degraded plan read or snapshot read and reports
  it to Sentry once per Inspection. `recordInspectionGap` writes a gap only until the comparison writes the findings. A
  degraded attempt keeps its Inspection's pinned read mode and the selection that an earlier attempt pinned. A file the
  reader reads as lines is mapped and never unread.
- A pass that a deploy interrupts never fails and never pays twice. A full read continues from its checkpoint. An
  incremental read pins its paths and excerpts in the `read-selection` step before its first finding step. If its
  baseline is later on an earlier map version, unreadable or without the syntax language of a selected file, it
  finishes on that pinned selection, records the `baseline` gap, stores no read evidence, and the next read is full.
  With no pinned selection it re-plans as full with reason `baseline` and continues before its first charge.
  `loadFindingReadInputs` in `inspectionReadBinding.ts` decides it, and `decodeReadEvidence` in
  `inspectionReadHistory.ts` decodes and checks a stored baseline without throwing.
- Bump `SOURCE_READER_RULES_VERSION` when changing a rule of the source reader. Bump the corresponding scanner version
  when changing credential recognition, reachability and dependencies, cycle and boundary rules, or clone matching.
  `qualityInspectionFindingCandidates.ts` uses the map, manifests, rulebook and literal Knip JSON or JSONC.
  `inspectionClonePairs.ts` verifies both spans. `incrementalClonePaths.ts` indexes changed files and searches the
  remaining selection in a time-limited child, `incrementalCloneReaderChild.ts`. A reader child takes the files from its
  standard input through `snapshotStream.ts`, which writes and reads the frames that hold files between processes, one
  file at a time. Keep facts about a file, never its text, so the size limit can stay where
  `INSPECTION_SIZE_LIMIT_BYTES` sets it. The duplicate search reads every file in each round, so it holds them
  compressed and hashes only the windows that start a row of 50 tokens whose neighboring pairs the changed files also
  have. These leads come first in a whole Quality read. Only Agent readiness narrows. Restore the full eligible
  selection for an unguided module with at least two entry points and 25 source files or 5,000 lines. A missing or
  incomplete scanner never suppresses a subject.
- `inspectionSubjectUsage.ts` keeps numeric counters by subject. Only the encrypted cursor holds paths, distinct reads and source intervals. Persist these with the findings and the step debit.
- Allocate finding work by scope bytes, preserve verification funds and carry unspent shares forward. Subtract inherited work and pending charges once.
- Stop closes finder dispatch. Settle the current turn, finish the report and continue into recording and single email delivery. Publish coverage and open issues. Grade only finished applicable areas on the card and badge. Keep the complete baseline.

`inspectionCandidates.ts` groups the scanner leads for the quote and the finding pass. `inspectionFileRules.ts`
classifies paths. Its `isRustTest` matches a Rust file under a `benches/` folder, a `tests.rs` module file and a file
named with a `_test` or `_tests` suffix. `test.rs` is production code. `readInspectionTree.ts` lists a commit's tree
and applies the Linguist attributes of its `.gitattributes` files. Once its limit of 4,000,000 checks is spent, it keeps
each checked file and names each other file as omitted. `inspectionReadDependencies.ts` adds an incremental read's
Performance and Security dependencies from the old and new edges and settings. `pythonJobDispatch.ts` links Python
handlers to their dispatchers and producers. `inspectionReadBinding.ts` saves the model binding and an incremental
read's pinned selection, and `inspectionReadHistory.ts` saves coverage and the baseline. Its read evidence lists the
`syntaxLanguages` that the read's reader parsed as syntax. The list replaced
the Python marker `hasPythonSyntax`, which a read never writes. Evidence stored before the list has the base
languages, and Python too if it has the marker. `needsSyntaxBaseline` checks whether a selected `.py` or `.rs` path
names a language that the list lacks, and the plan then makes a full read with reason `baseline`.
`inspectionRollout.ts` recognizes rollout commands as text.

`inspectionReadDecision.ts` chooses the read mode and widens an incremental read with the neighbors that
`inspectionReadNeighbors.ts` finds. An expansion over the allowance needs a full read. Each changed or removed file adds
its imports and its direct callers in the previous and the current map: its importers and the files whose calls reach
one of its exported names through re-exports, within fixed limits per call and per map. A file that exports a symbol or
has queries also adds the current callers of those callers. A neighbor is always a file of the current map, so a file
that the selection policy leaves out is never selected. The read baseline keeps each file's calls through re-exports,
once and without their lines, because the next read compares only those calls.
`inspectionMapTestFixtures.ts` builds a source file as the source reader lists it and plans the incremental read
between two maps. `inspectionReadPlanTestFixtures.ts` plans a read of the next commit against a stored baseline.

`inspectionReadPreview.ts` estimates a read. It measures the selection from the tree first. A selection above 50,000,000
bytes is estimated by `runInspectionReadPreviewWorkflow` on the inspections worker, because the api and the sweep have
neither the memory nor the cores to read it, and a smaller one is estimated in the calling process. A person's request
waits 90 seconds for the worker and a scheduled preview 5 minutes, and a repeated request joins the preview under way.
`previewInspectionReadHere` is what the worker's activity calls. `planInspectionRead` loads the read baseline after the
source read, keeps each file's hash in `prior.hashes`, and collects the baseline's map before it returns. Select an
Inspection with `inspectionColumnsWithoutReadEvidence` and a repository with `authorizedRepositoryColumns` unless the
code uses the evidence, which is megabytes for a large selection.

`inspectionSubjectSessions.ts` freezes paths and eligibility. `inspectionFinder.ts` runs the shared finding pass for
Performance, Quality and Security. `inspectionSubjectPool.ts` warms one real turn and admits up to three areas, merging
each area's counters through one checkpoint queue. `inspectionFindingAnswers.ts` verifies answers and
`inspectionPassEnding.ts` closes or suspends a pass. `inspectionGuidanceEvidence.ts` and `inspectionRecheckEvidence.ts`
prepare cited context. `inspectionRecheckTestFixtures.ts` shares test data and stubs.

## Add a language

Follow Go, Python and Rust through one complete read before enabling incremental reuse.

1. Start with the shared exclusions, test classification, metadata paths and workspace eligibility. Compare measurement,
   quote, pin, archived source and expanded paths. Raise each affected file-rule version. Keep test dependencies.
2. Add the grammar, scope and import resolver, package facts, signals, symbol ranges and rules to
   `crates/source-reader/`. Use existing check names. Keep the Rust and contract rule versions and digest in sync.
   CI builds the crate and publishes the binary image. The service images copy it. Then teach the language to the
   code that reads text beside the reader: the operation patterns in `inspectionScopes.ts`, the control paths in
   `inspectionStaticChecks.ts`, the declaration lines in `verifyInspectionFinding.ts`, the syntax words in
   `inspectionFindingLocations.ts` and the declaration forms in `secretValues.ts`. Run one ordinary file for each
   subject through `inspectionSubjectPaths`. A file outside every scope is never read, however good its map is.
3. Emit imports and calls against the whole selected tree even in a split batch. Only a link that needs another file's
   text can end at its batch, as Rust's renamed re-exports do. State that limit in the language's spec. Follow
   re-exports through both maps. Keep only the distinct calls needed for the stored walk. Mark a completed baseline
   capable of the new syntax: add the language to `SYNTAX_LANGUAGES` in the source reader's contract and its path
   pattern to `LATER_SYNTAX_LANGUAGE_PATH_PATTERNS` in `inspectionReadHistory.ts`.
   Rebuild obsolete evidence for affected selections with reason `baseline`. Keep the map version for compatible
   languages. With a lost baseline, finish a pinned selection with a gap. Rebind an unpinned read to full before spend.
4. Add direct declarations, compatible lock resolutions, version rules and verified package uses. Keep registry reads
   behind `readRegistryDocument` and the public-name check, and look packages up through `createRegistryLookup`.
   Isolate failures by dependency, publish verified work and cite each action in a Fix Prompt. Never install
   dependencies, apply patches or verify patches.
5. Check controls and planted candidates, malformed input, split reads, caller changes, outages and report delivery.
   Update the expected source-reader results, run the release fixtures on one priced ledger and measure all kinds at the current byte limit in
   two worker slots. Update the language table and measurements. Leave real repository Inspections to the owner.

Use `pythonLockfiles.ts` for uv, Poetry and Pipenv pins. Preserve each Poetry group’s marker separately.
`pythonProjects.ts` keeps interpreter constraints and environment markers separate for `pythonDependencies.ts`.

Parse a repository's TOML only through `parseRepositoryToml.ts`. It refuses a file with so many keys in one table that
the parse would stop the worker's heartbeat.

The source reader parses the repository's `Cargo.toml` files. `rustDependencies.ts` takes their facts from the read
and parses the toolchain files itself, and `cargoLock.ts` parses `Cargo.lock`. `rustPackageFacts.ts` gives the Quality
checks and the Tech Stack dependency read each Cargo package's root files, the crates that its files name and what
stayed unknown. `rustRegistry.ts` reads crates.io, and each of its requests takes the Redis slot that every worker
process shares. `rustReleaseTags.ts` decides which release tags name a crate's versions and `rustPackageChanges.ts`
finds the changes with one lookup for each crate.
`redactInspectionModelFiles.ts` builds a model's view of the files. For the Cargo files, `dependencyAddresses.ts`
masks every registry and git address except on Cargo's public hosts and, for a public repository, on `github.com`.
`rustPackageTestFixtures.ts` shares the Cargo files, a written `Cargo.lock`, a crates.io stub and the saved report
of one finder run with the Tech Stack tests. `rustQualityChecks.test.ts` covers the Rust Cleanup and structure leads.
`rustUsedCode.test.ts` holds programs that use their every function and crate in a way which no plain import or call
shows. Add a program there before you change how the reader lists a Rust use.

## Shared evidence

Use plain words and keep the full name of the thing. For example, use `keptInspectionFindings` for findings the report keeps.
A model can refuse a request. Verification can reject a finding or correct a citation. Use `refusal`, `rejection`
and `correction` for those three outcomes. Keep stored keys and provider fields unchanged.

- Exercise dispatch locations and trailing ranges in `inspectionFindingLocations.test.ts` with the shared
  reports in `verifyInspectionFindingTestFixtures.ts`. Use `inspectionFindingChangeTestFixtures.ts` for
  both the comparison transitions and the cross-subject cases in `mergeInspectionEvidence.test.ts`.

- `inspectionFindingLocations.ts` checks the submitted span and focus against pinned text. Only a trailing
  overrun with matching text can move the end. Keep the original width limit. Record the submitted and
  corrected ends in the private decisions. Verify supporting sites with the same rules.
- `verifyQualityInspectionFinding.ts` groups qualifying naming evidence in one module under `<module>`.
  Keep every distinct-site minimum. Name paths outside the module, empty citations and missing evidence in the rejection reason.
- `mergeInspectionEvidence.ts` compares original citations across subjects, including different primary files.
  Match an inline file and line only against a verified site in the other report. Never chain a merge through
  inherited sites. `inspectionMechanisms.ts` compares the explanations and preserves distinct causes.
  Keep the stronger severity, then impact, then direct code evidence. Keep related subjects with the encrypted
  citations. Record why overlapping reports stayed separate and count each merged issue once.
- Keep the shared worker’s `workerQueue` dispatch observation on the full and incremental selections. Retain
  the affected registration and the adjacent worker's source location within the ordinary neighbor allowance.
  Keep handler branches, process commands and shutdown controls together within the existing evidence limits.
  On incremental reads, `workerDispatchRechecks.ts` checks selected dispatches without an open finding.
  Require independent confirmation and local verification. Never reopen an explicit rejection on resume.
- Use `inspectionDecisions.ts` to record the stage, outcome, location and short reason when verification,
  guidance or a recheck rejects a proposal or disputes an issue. Save decisions with the private checkpoint.
  For a verified finding, require a specific contradiction and match the cited source line against the pinned
  evidence the model saw. Preserve the issue on unsupported doubt. An unconfirmed static observation still
  needs independent verification. Keep source quotes out of receipts and analytics.
- Record every partial read's reason in the report and fixture result, including an unresolved earlier recheck
  after every subject finished. Use `error` only when an interrupted read has no more specific evidence.

## Recovery and publication

`inspectionReportCoverage.ts` combines saved gaps and usage. `inspectionMediaAccess.ts` checks repository access and the
pinned payer before `inspectionReportMedia.ts` submits pending work. The production migration marks historical media
for the updated worker's sweep. It starts no workflow itself.

`inspectionScopeEvidence.test.ts` covers selected evidence. The disposable database tests include
`inspectionDelivery.integration.test.ts`, `inspectionCheckpointRecovery.integration.test.ts`,
`inspectionMediaRecovery.integration.test.ts` and `inspectionResultRecovery.integration.test.ts`.

`backfillInspectionReports.ts` restores December reports using `recoverInspectionEvidence.ts`. Run `bun run inspection-reports:backfill` under Doppler to preview. Only `--apply` writes. Only production with `--media` may queue missing recordings.

`inspectionCursor.ts` stores the scope order, ordered file references and private coverage in encrypted Postgres steps.
`inspectionResumeSource.ts` checks which prior read a retry can continue, `restoreInspectionCheckpoint.ts` restores the
pass, its deadlines and inherited spend, and `restartInspection.ts` renews the reservation for the current stage.
`writeInspectionComparison.ts` writes changes and report status inside the publication transaction.

`inspectableFiles.ts` applies the kind’s selection as a pure function over a tree listing and the picked module paths,
and returns the inspectable files, their total size, the omitted paths and the tree size. It uses the same path
exclusions as stored package evidence and applies Git attributes before measuring. Include only the kind’s relevant
production code, manifests, configuration, rulebooks and tests. Prioritize manifests, rules, runtime paths and relevant
tests, and sort by UTF-8 path order inside a group. A file selection change raises the affected kind’s entry in
`INSPECTABLE_FILE_RULES_VERSION`. The Rust rules raised Performance, Security and Quality to 7 and Tech Stack to 10.
Performance and Tech Stack leave out the files that `isRustTest` matches, and Quality and Security keep them behind
production code. For Tech Stack a picked Cargo member also reads the `Cargo.toml` of each folder above it, because
any of them can be its workspace root. Performance v2 adds Dockerfiles, Procfiles, Jenkinsfiles and Terraform to the
source and config selection, with worker setup, CI and releases, Northflank, Kubernetes, Fly and Render within the
same module, file and inspection size limits. Mask config with the shared secret redaction before caching it. The
quote and the pinned snapshot use the same selection.

`inspectionProgress.ts` commits the pass cursor, reports, tool measurements and charge together, with the active
conversation in the latest encrypted Postgres cursor. In a sequential read the next subject replaces that context. Keep
it out of activity results. `inspectionCommitPages.ts` stores and reads the encrypted Postgres evidence pages.
`inspectionCheckpointWriter.ts` keeps the latest conversation for each 30-second interval and drains at exit. A matching
Full rerun can inherit completed work from a failed or error-partial predecessor, including a named legacy checkpoint.
Against a $30 Budget a predecessor that spent $23 leaves $7. If the new read spends $4, record $4 on the new row, $27
total and $3 remaining.

`inspectionPublication.ts` reconciles interruptions and report delivery. Post-pass activities read Postgres. A partial
read shows completion on the card, and the badge shows the score or the issue count alone. A grade appears once at least
one applicable area finishes. The report is available while the podcast episode records.
`inspectionApplicableSubjects.ts` finds the subjects a report card can grade while the finding pass holds its source
read, and the checkpoint keeps them, so that the comparison reads no source. A subject with a static candidate is never
empty.

`inspectionReportChapters.ts` keeps the original chapter membership and the enriched titles and ranks with the
published evidence. `inspectionScriptInput.ts` gathers that evidence for each draft and identifies reusable editions. A
later recording gives only exhausted parts fresh draft numbers, and accepted parts keep theirs.
`inspectionSpokenTokens.ts` checks the names a host may say and the text the hosts must skip.
`inspectionMediaAccess.ts` queues written replacements and delays repeated retries.
`inspectionEpisodeRevision.integration.test.ts` covers the swap from interim audio to the written edition and film.

`inspectionRecoveryFixtures.ts` creates a disposable owner, pinned Topic and deliberately repeated fingerprint for the
database and worker tests. `inspectionRecoveryTestFixtures.ts` sets up the isolated suites in
`inspectionRecovery.integration.test.ts`, `inspectionSettlement.integration.test.ts`,
`inspectionMedia.integration.test.ts` and `inspectionPublication.integration.test.ts`, and in the worker's
`inspectionFindingActivity.integration.test.ts`. `bun run test:inspection-integration` migrates a disposable Postgres
and runs every isolated suite but the worker's chaos suite, and CI's `inspection-integration` job runs it on each push
and pull request. The validated results of structured calls live encrypted with their charges in private steps. A replay
uses the same result without paying for another call. A finding turn retains a single pending transaction on database
interruption so the final drain can retry persistence under the original charge.
