# Inspection reports

- `comparisonFindings.ts` reads publication targets under the Topic lock. Resolve encrypted aliases with the same matching rules as `inspectionFindingChanges.ts`.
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

- Read selected files once for a qualified platform model. Keep every finding type covered. Verify all 39 planted issues and 97 labels, language
  gates and paired reads against the current effective prompt identities.
- `discoverInspectionFiles.ts` resolves a masked input in `inspectionFileNotes.ts` and acquires its claim in
  `packages/db/inspectionFileNotes.ts`. `readFileBatch.ts` reads disjoint ranges and retains complete answers.
  `discoverInspectionFiles.test.ts` checks retries, reuse and ordinary finder coverage. `inspectionFileNotes.test.ts`
  verifies local hints, masking and response parsing. `fileReadHints.ts` locates local checks in the file being read.
  Never hash callers, route reachability, module picks or another file's conclusions as local hints. Include the
  actual masked input in the digest. A changed mask invalidates reuse.
- `parallelFileRequests.ts` keeps up to `MAX_PARALLEL_FILE_REQUESTS` file requests of one pass in flight, for the read
  and for the judgments. The first request runs alone and writes the prompt cache. Give each request its own step number
  and save one response at a time, with its charge. An ending or a failure stops new requests and takes effect once the
  open ones have settled. If the authorized limit has no room for eight holds, the rest runs one at a time. Each file
  counts its own provider failures, and the third in a row pauses the Inspection. A lost response is one of them, and
  eight of those in a row across all files pause it at once.
  `parallelFileRequests.test.ts` compares random reply orders with one request at a time.
- `judgeInspectionFiles.ts` judges the files side by side. Each file works on its own copy of the pass, and the
  checkpoint keeps the conversation of each open file in `openFileJudgments`. Never let a file read or write the shared
  `messages`, `activeAnalysis` or `leadSession`. Before a correction or a tool session a file waits for the earlier open
  files that can report a finding at its lines. A first judgment waits only for those that can report the same repeated
  query. The findings stay in file order. `parallelFileTestFixtures.ts` holds the files, requests and replies of both
  tests.
- `inspectFileLeads.ts` runs the shared read. `dueInspectionLeads.ts` chooses the leads that a small one asks again, by
  one rule: only if the judge would be shown something else than last time. That covers the first question and the tool
  calls of a session, which `leadSessionToolCalls.ts` makes again. The price estimate uses it too, and adds the
  sessions that these leads need beyond the usual share, which the average price of a lead includes. A restarted read
  keeps the decisions of its earlier attempt. A lead that the attempt left open and that is no longer due keeps the
  decision of the last read. `leadJudgmentInstructions.ts` loads the judge's rules and what they add to a lead's
  identity, so a changed prompt makes every lead due in both. `inspectionControlFiles.ts` lists the settings files that
  can limit a worker or a model call. `inspectionLeads.ts` ranks accepted reader leads, linked checks and uncovered
  worker dispatches. Use the ordinary map for cross-file evidence before adding file observations.
  `inspectionLeadWindow.ts` supplies the masked file, facts, callers and linked sites once. `inspectionDeploymentSources.ts` resolves deployment commands to visible launchers and imported handlers. `inspectionLeadVerdicts.test.ts` covers citations, routing and the distinction between examples and supporting evidence.
  `analyzeInspectionLeads.ts` checkpoints the file judgment and at most one masked range request per unresolved
  mechanism. `inspectionRepairs.ts` joins matching verified repairs before guidance. `forwardingOwners.ts` checks calls
  and relationship reads against the cited implementation. `securityRepairs.ts` compares the original path before
  controls or merged citations. `inspectionLeadVerdicts.ts` checks rejection citations against visible lines and routes reports
  through the existing verifier. Reject accurate restatements with the matching lines. Only a verified naming evidence shortfall in a fully visible file too short to supply the required examples permits an automatic cited rejection. Retain consulted hashes, including
  helpers and query results. A full pass repeats judgments and reuses matching file notes. Unstarted work always
  leaves a gap. Retry unresolved leads first. Keep a subject complete if at most 5% of its due leads remain
  unresolved after an attempt. The coverage note still reports the count.
- `leadDecisionFiles.ts` stores the files that the lead decisions depend on once for all of them, because a saved
  position holds every decision made so far. `packLeadDecisions` converts the pass before the position, its object
  storage copy and the read's evidence are stored, and `unpackLeadDecisions` converts it back. In memory every decision
  has its `hashes` again. Decisions that depend on the same files share one object, so never change it in place. Read
  the two columns only through `restoreInspectionCursor` and `decodeReadEvidence`. A decision read another way seems to
  depend on no file, and the next Inspection asks it again.
- `leadDecisionHashes.ts` chooses the file hashes of a lead decision, and compares them with the next snapshot. A guide
  counts up to the last line that the judge's message shows, and a guide without a shown line doesn't count. Another
  file that the message only names counts by its name, as the hash of none of its lines. The identity of a Quality read
  in `inspectionReadEvidence.ts` names the guides without their text, so only an added or removed guide needs a full
  read. The digest of a second check covers what its judge can read of the 12 guides: the first 2,000 characters and the
  headings.
- `dueInspectionLeads.test.ts` and `changedGuideRead.test.ts` run the whole lead pass twice through
  `leadPassTestFixtures.ts`, in full and then after a change. `pairedDueLeads.test.ts` in
  `evals/inspection-findings/` does it for each fixture pair, and carries a lead only if its question is the same.
- `previewInspectionLeads.ts` collects the same file and map leads for warm estimates and offline scoring.
- Use `estimateFileNotes.ts` for qualified quotes and price missing bytes separately from due leads in `fileReadEstimate`. Use actual counts
  after discovery without increasing the hold. Retain the reservation and hard cutoff when a user presses Stop.
- Share the groups in `inspectionKindFiles.ts`. Apply shared exclusions and Git attributes before measurement and
  snapshots. Reserve tests for Quality and the Security secret scan. Keep test-only package manifests and configuration
  for Tech Stack. Keep the per-kind snapshot identity independent of the coverage a previous complete read proves. Read
  only additions to a compatible baseline. Another model keeps the baseline and reads only what changed since then.
- `inspectionScopes.ts` owns the versioned subject paths. `inspectionSubjectPatterns.ts` holds the words and the
  libraries that say which subject a file's code belongs to. Its `rustOperationPatternsBySubject`,
  `jvmOperationPatternsBySubject`, `phpOperationPatternsBySubject`, `csharpOperationPatternsBySubject` and
  `rubyOperationPatternsBySubject` name what only Rust, only Java and Kotlin, only PHP, only C#, or only Ruby calls an
  operation. `findScreenLibraryPattern` returns the libraries that draw a page or a screen in Rust, Go, Python, Java,
  Kotlin, PHP, C# and Ruby. They decide whether a file of these languages is frontend code, because a folder named `web`
  or `client` usually holds server code. A template, a Razor or WebForms page and a XAML window count by their own
  ending, a C# file by the page that it stands behind, an Android layout file by its `res/layout` folder, and
  `hasInlinePage` finds a whole page that a file holds as text. It asks for a script or a page folder, because an HTML
  email holds the same markup. In a PHP file a tag that follows a block of code is enough. Settings, schemas and scripts
  in a page folder count only beside frontend code. So do a mail or error template of any language and the page files of
  a new Laravel or Rails project (`isProjectFileWithoutScreen`).
  `inspectionAgentReadiness.ts` counts distinct manifest targets and repository roots for both scope selection and the
  layout. Use those paths for the prompt, tools, evidence verification, continuation and recovery. Empty scopes receive
  no grade or Budget share. Keep scanner inputs as inert text in the isolated reader. Never load repository configs,
  plugins or tools.
- The source reader in `crates/source-reader/` is the only parser. Take syntax from its `InspectionSourceRead` and never parse a file or guess at a declaration in TypeScript. A map of fewer files is `limitInspectionMap` of the read's map, never a new read. Raise `INSPECTION_MAP_VERSION` if a map entry changes its meaning, which gives every Topic one full read.
- A file that the source reader cannot read is split off on every attempt of a durable Inspection, recorded as unread
  and named in the report. An estimate and an Inspection on the older workflow make one read. A time limit or a killed
  child on the whole selection reads it once more before the split, and a reader that fails on a one-line check file is
  not split. Once the split has found the files that fail, or has read without the designer files of a .NET repository,
  all other files are read together once more, because a batch has no link that needs the text of a file in another
  batch. The batches stay if that read fails. The split ends once its failed reads have taken an hour in all, or once
  eight files alone pass what is left of the output budget, and each batch that still waits is read once, with no such
  read after it. A batch with C# files also gets the C# files of the other batches in `declarationPaths`. The reader
  only finds the types that they declare. A reader that is missing, rejects its request, fails the check file or reads
  no file is tried three times, then gives a degraded read: a map of paths, hashes and sizes with no symbols, imports or
  calls, one reader gap for the whole selection, and no static checks. `readerFailure` marks it. Carl still reads the
  files and the report publishes as partial, so the Topic keeps its last complete baseline and inspected commit, and the
  next read plans against them. `recordSourceReaderGap` records the gap of a degraded plan read or snapshot read and
  reports it to Sentry once per Inspection. `recordInspectionGap` writes a gap only until the comparison writes the
  findings. A degraded attempt keeps its Inspection's pinned read mode and the selection that an earlier attempt pinned.
  A file the reader reads as lines is mapped and never unread.
- A pass that a deploy interrupts never fails and never pays twice. A full read continues from its checkpoint. An
  incremental read pins its paths and excerpts in the `read-selection` step before its first finding step. If its
  baseline is later on an earlier map version, unreadable or without the syntax language of a selected file, it
  finishes on that pinned selection, records the `baseline` gap, stores no read evidence, and the next read is full.
  With no pinned selection it re-plans as full with reason `baseline` and continues before its first charge.
  `loadFindingReadInputs` in `inspectionReadBinding.ts` decides it, and `decodeReadEvidence` in
  `inspectionReadHistory.ts` decodes and checks a stored baseline without throwing.
- A read's evidence lists the languages that the read parsed as syntax in `syntaxLanguages`. `needsSyntaxBaseline` in
  `inspectionSyntaxLanguages.ts` counts a baseline as missing if a selected path is of a language that the list lacks.
  `planInspectionRead` and `loadInspectionFileChanges` both call it, so the preview, the read and the rechecks agree.
  Its table names the extensions of each language that gained syntax support after map version 2: `.py`, `.rs`, `.java`,
  `.kt`, `.kts`, the PHP and Drupal endings of `PHP_PATH_PATTERN`, `.cs`, `.vue`, `.svelte`, and the endings and names
  of `RUBY_PATH_PATTERN`. A lone `build.gradle.kts` therefore counts as Kotlin, and a Blade, Twig, ERB, Haml or Slim
  template or a Razor page as no language. Evidence stored before the list reads as TypeScript, TSX, JavaScript and Go,
  and as Python too if it holds `hasPythonSyntax`. A pass that started under an earlier policy key stores those four
  alone, so its Topic's next read with a later language is full.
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
- Allocate finding work by scope bytes, preserve verification funds and carry unspent shares forward. Subtract pending charges once. An Inspection that continues an earlier one counts from zero under its own limits.
- Stop closes finder dispatch. Settle the current turn, finish the report and continue into recording and single email delivery. Publish coverage and open issues. Grade only finished applicable areas on the card and badge. Keep the complete baseline.

Use `qualityComparisons.ts` in the Quality child for short implementations, sibling errors and applicable output
rules. Keep only comparison keys and coordinates between files. `inspectionMapOperations.ts` separates live operations
from settings. `mappedCalls.ts` joins a selected route to a named handler and a repeated Go call to a remote operation.
`inspectionCitations.ts` checks whole lines from completed tool results in the current conversation. Do not reuse
coverage or another subject's pages as proof that a citation was visible.

`inspectionCandidates.ts` groups the scanner leads for the quote and the finding pass. A prompt lists the first 100
leads of a subject (`MAX_PROMPT_CANDIDATES`). Up to 100 leads keep the source reader's order. Above it
`performanceCandidates.ts` puts the files that a request reaches first, then queries in loops, then the first lead of
each file. `securityStaticChecks.ts` puts production code first, then a value straight from the request
(`hasRequestData`), then the first lead of each file, and lets the checks take turns. Both use `takeCandidatesInTurns`.
A `blockingRequest` counts only in a file that a request reaches: one with `routes` in the map, or one that such a file
references. The path of a request ends at a queued job of PHP or Ruby, because no visitor waits for the job. A Ruby job
that the request runs at once, as `perform_now` does, has a call of its `perform` in the map, and the path goes on
through it.

`inspectionFileRules.ts` classifies paths. Its `isRustTest` matches a Rust file under a `benches/` folder, a `tests.rs`
module file and a file named with a `_test` or `_tests` suffix. `test.rs` is production code. `readInspectionTree.ts`
lists a commit's tree and applies the Linguist attributes of its `.gitattributes` files. Once its limit of 4,000,000
checks is spent, it keeps each checked file and names each other file as omitted. `githubRepositoryTree.ts` lists the
tree through GitHub's api. It reads a tree that GitHub cuts short folder by folder, eight at once, and keeps the walk
encrypted in Redis for ten minutes. `inspectionReadDependencies.ts` adds the Performance and Security dependencies of an
ordinary incremental read from the old and new edges and settings. `pythonJobDispatch.ts` links Python handlers to their
dispatchers and producers. `inspectionReadBinding.ts` saves the model binding and an incremental read's pinned
selection, and `inspectionReadHistory.ts` saves coverage and the baseline. `inspectionModuleNotes.ts` keeps a short note
on each file for the next read, and `earlierModelReads.ts` says which files an earlier model read last. The read
evidence lists the `syntaxLanguages`
that the read's reader parsed as syntax. The list replaced the Python marker `hasPythonSyntax`, which a read never
writes. Evidence stored before the list has the base languages, and Python too if it has the marker.
`needsSyntaxBaseline` checks whether a selected path, such as a `.py`, `.rs`, `.java`, `.kt`, `.php`, `.cs` or `.rb`
file, is of a language that the list lacks. The plan then makes a full read with reason `baseline`.
`inspectionRollout.ts` recognizes rollout commands as text.

`missedInspectionChecks.ts` decides whether a partial report keeps its read. It does if every gap is a check that
follows the read: `recheck`, `earlierRecheck`, `guidance` or `package`. An outage counts too, as `outage` or `provider`,
because only a finished pass stores a read, so the outage hit its checks. The read then becomes the baseline. Any other
gap drops the read, and so does a new gap reason until it is in that list. The next incremental Inspection reads the
last checkpoint for the checks that it missed. It rechecks an unverified finding with the callers of its file, even if
nothing changed, right after the critical ones.

Readers see a report as partial only if its read did not finish. In the same file `toShownReportCard` and
`toShownReadReasons` leave out the partial label if the stored gaps are only those checks and the report card lists no
unfinished area. An outage counts as one of them only beside a missed `recheck`. Without one it cut off the read, and a
small read then lists no unfinished area if it had opened every file. The stored report keeps `isPartial`,
`coverageLabel` and the reason `incomplete`, because the estimates and the score change read them. New code that shows
these fields to a reader calls the two functions.

A recheck calls the model only if the finding's file or a direct neighbor changed, if its evidence digest differs, or if
it is unverified or marked as fixed. `compareInspectionMaps` in `inspectionRepositoryMap.ts` returns the changed files
and the ones that no change touches. `inspectionRecheckEvidence.ts` shows a neighbor as a changed file only if it
changed.

`inspectionReadDecision.ts` chooses the read mode and widens an incremental read with the neighbors that
`inspectionReadNeighbors.ts` finds. Each changed or removed file adds its imports and its direct callers in the previous
and the current map: its importers and the files whose calls reach one of its exported names through re-exports, within
fixed limits per call and per map. A read with file notes stops there and takes them whatever their size, together with
each file whose import now finds another file. In an ordinary read a file that exports a symbol or has queries also adds
the current callers of those callers, and an expansion over the allowance needs a full read. After a read with file
notes a model without them takes the direct neighbors of any size too, so a switch of the model never needs a full read.
A neighbor is always a file of the current map, so a file that the selection policy leaves out is never selected. The
read baseline keeps each file's calls through re-exports, once and without their lines, because the next read compares
only those calls. `inspectionMapTestFixtures.ts` builds a source file as the source reader lists it and plans the
incremental read between two maps. `inspectionReadPlanTestFixtures.ts` plans a read of the next commit against a stored
baseline.

`inspectionReadPreview.ts` schedules and caches existing Topics' quotes. A quote is for the person who would pay and for
one model, the chosen one or else the saved one. `previewRepository.ts` loads the repository that a preview reads and
checks who may ask for a full read or another model. `estimateInspectionRead.ts` prices the selected files and both start
choices. A person's preview for an existing Topic runs on the inspections worker through
`runInspectionReadPreviewWorkflow`. The new Topic dialog prices a pinned archive in the API's reader child when the catalog has published entries. The sweep measures the selection from
the tree and reads one of 50,000,000 bytes or less in its own process, one at a time and with 45 seconds and 512 MiB for
the source reader. A client that sends `X-Pending-Wait` waits 4 seconds a request and polls, one that does not waits 90
seconds, and a scheduled preview waits 5 minutes. A repeated request joins the preview under way. `storedReadQuotes.ts`
keeps a person's quotes for 15 minutes under the commit, the selection, the policy, the payer and the model, so the
start that confirms an estimate reads nothing again. `previewInspectionReadHere` is what the worker's activity calls.
`planInspectionRead` loads the read baseline after the source read, keeps each file's hash in `prior.hashes`, and
collects the baseline's map before it returns. Select an Inspection with `inspectionColumnsWithoutReadEvidence` and a
repository with `authorizedRepositoryColumns` unless the code uses the evidence, which is megabytes for a large
selection.

`inspectionFinderOptions.ts` defines the permitted snapshot and checkpoint for a finder or an offline pair.
`inspectionSubjectSessions.ts` freezes paths and eligibility. `inspectionFinder.ts` runs the shared finding pass for
Performance, Quality and Security. `inspectionSubjectPool.ts` warms one real turn and admits up to three areas, merging
each area's counters through one checkpoint queue. `inspectionFindingAnswers.ts` verifies answers and
`inspectionPassEnding.ts` closes or suspends a pass. Its `sendAgainAfterLostResponse` repeats a lost request of the
finder, the Skill review, the architecture read, the checks or the titles. `lostResponses.test.ts` covers those callers
and `lostResponses.integration.test.ts` the kept holds. `inspectionGuidanceEvidence.ts` and
`inspectionRecheckEvidence.ts` prepare cited context. `inspectionRecheckTestFixtures.ts` shares test data and stubs.

## Add a language

Follow Go, Python and Rust from the source reader to a file note and then to a verified judgment.

Keep checks based on a file's text in the isolated parser. Emit only the kind, check, subject and location as a hint.
Resolve imports, clones, unused exports, reachability, callers and routes against the whole map for analysis.
Run a route-only edit, a changed selection and three kinds on the same commit. Verify the exact cache misses.
Add planted and clean symbols to the read suite. Test each fixture alone and in a filled batch. Gate both hinted
conditions and report the no-hint differences and unused checks. Test dependencies, negative searches and
retained rejections on the paired revision. Follow the existing registry and proof checks for the language.

1. Start with the shared exclusions, test classification, metadata paths and workspace eligibility. Compare measurement,
   quote, pin, archived source and expanded paths. Raise each affected file-rule version. Keep test dependencies.
2. Add the grammar, scope and import resolver, package facts, signals, symbol ranges and rules to
   `crates/source-reader/`. Use existing check names. Keep the Rust and contract rule versions and digest in sync.
   CI builds the crate and publishes the binary image. The service images copy it. Then teach the language to the
   code that reads text beside the reader: the operation patterns and the screen libraries in
   `inspectionSubjectPatterns.ts`, the control paths in `inspectionStaticChecks.ts`, the declaration lines in
   `inspectionFocusLines.ts`, the syntax words in `inspectionFindingLocations.ts` and the declaration forms in
   `namedSettings.ts`. Run one ordinary file for each subject through `inspectionSubjectPaths`. A file outside every
   scope is never read, however good its map is.
3. Emit imports and calls against the whole selected tree even in a split batch. Only a link that needs another file's
   text can end at its batch, as Rust's renamed re-exports do. State that limit in the language's spec. Follow
   re-exports through both maps. Keep only the distinct calls needed for the stored walk. Mark a completed baseline
   capable of the new syntax: add the language to `SYNTAX_LANGUAGES` in the source reader's contract and its path
   pattern to `LATER_SYNTAX_LANGUAGE_PATH_PATTERNS` in `inspectionSyntaxLanguages.ts`.
   Rebuild obsolete evidence for affected selections with reason `baseline`. Keep the map version for compatible
   languages. With a lost baseline, finish a pinned selection with a gap. Rebind an unpinned read to full before spend.
4. Add direct declarations, compatible lock resolutions, version rules and verified package uses. Keep registry reads
   behind `readRegistryDocument` and the public-name check. Look packages up through `loadRegistryPackageChanges` if the
   registry has one document for each package, and through `createRegistryLookup` if it has not. Isolate failures by
   dependency, publish verified work and cite each action in a Fix Prompt. Never install dependencies, apply patches or
   verify patches. A new registry is a new value in the app's frozen contract, so run `bun run contract:freeze` while
   that app version is not submitted.
5. Check controls and planted candidates, malformed input, split reads, caller changes, outages and report delivery.
   Update the expected source-reader results, run the release fixtures on one priced ledger and measure all kinds at the
   current byte limit in two worker slots. Measure the language's own fixture and then every fixture repository
   together, because that tree has at least 60% more files and each file takes memory. In a check child, collect the
   garbage of each step that visits every path with `createMemoryCollection`. Update the language table, the
   measurements and every list that names the language before it, such as the messages for an unsupported selection and
   the privacy page. Leave real repository Inspections to the owner.

Use `pythonLockfiles.ts` for uv, Poetry and Pipenv pins. Preserve each Poetry group’s marker separately.
`pythonProjects.ts` keeps interpreter constraints and environment markers separate for `pythonDependencies.ts`.

Parse a repository's TOML only through `parseRepositoryToml.ts`. It refuses a file with so many keys in one table that
the parse would stop the worker's heartbeat. Pass it the map of the repository's files if you parse them in a loop, so
that many short files made to be slow share one limit.

The source reader parses the repository's `Cargo.toml` files. `rustDependencies.ts` takes their facts from the read and
parses the toolchain files itself, and `cargoLock.ts` parses `Cargo.lock`. `rustPackageFacts.ts` gives the Quality
checks and the Tech Stack dependency read each Cargo package's root files, the crates that its files name and what
stayed unknown. `rustRegistry.ts` reads crates.io, and `rustReleaseTags.ts` decides which release tags name a crate's
versions. crates.io, Packagist, nuget.org and RubyGems.org share two modules. `registryPackageChanges.ts` finds the
changes with one lookup for each package, and `publicPackageRecord.ts` holds the packages that a registry proved public.
For a private repository the lookup asks that record right before each request. crates.io takes one request a second,
Packagist ten at once and RubyGems.org ten a second, so `registryRequestPace.ts` gives each of their requests a turn in
the Redis slot that every worker process shares. nuget.org names no limit and has no slot. One Inspection looks up at
most `MAX_CHECKED_PACKAGES` packages of a registry. If the registry has a slot, every other Inspection waits for it. A
stopped Inspection looks up no further package. A later registry with one document for each package adds a
`PackageRegistry` and no loop of its own.

Every registry adds its changes with `addPackageChanges` in `packageChangeList.ts`, which limits how many one Inspection
keeps, and `listReportedChanges` there limits what the report lists. Add a list of any length with `appendItems`,
because one `push` call with very many items overflows the stack.

`rustPackageTestFixtures.ts` shares the Cargo files, a written `Cargo.lock`, a crates.io stub and the saved report
of one finder run with the Tech Stack tests. `rustQualityChecks.test.ts` covers the Rust Cleanup and structure leads.
`rustUsedCode.test.ts` holds programs that use their every function and crate in a way which no plain import or call
shows. Add a program there before you change how the reader lists a Rust use.

### Java and Kotlin selection

Below `src/<set>/java/` or `src/<set>/kotlin/` a folder is a package and never a category. `toSourceRootPath` in
`packages/contracts/inspectionPackageChanges.ts` shortens a path to its source root, a folder of generated source or of
Gradle's cache, and its file name. `inspectionPathExclusion`, `isExcludedByFolder`, `supportGroup` and
`selectionPriority` read the shortened path, and so does the Security check for a test or example credential. Packages
named `out`, `build`, `target`, `demo`, `vendor` or `test` are production source. A layout with no source root keeps
every folder rule. Call the helper wherever a new rule reads a path's folders.

`isJvmTest` in `inspectionFileRules.ts` matches the test source sets directly below `src` (`test`, `androidTest`,
`testFixtures` and a name that ends in `Test`) and a `.java` or `.kt` base name that ends in `Test`, `Tests`,
`TestCase`, `IT` or `ITCase`. `IT` counts only after a lowercase letter or a digit. The shared exclusions leave out
`.gradle`, `generated-sources` and `generated-test-sources` at any depth, and `gradle.lockfile` is ordinary source for
no kind.

`packageManifestPaths.ts` names the Maven and Gradle files. `isJvmManifest` matches a `pom.xml`, `build.gradle` or
`build.gradle.kts`, which alone qualifies a workspace. `isJvmBuildFile` adds the settings files, `gradle.properties`,
`gradle/libs.versions.toml` and `gradle.lockfile`, which Tech Stack keeps as dependency metadata. `isJvmPath` matches
Java and Kotlin source, and `isGradleScript` a Gradle script, which is a build file and never the source that a build
file governs. `findPackageManifestPath` and `workspaceForFile` give a Java or Kotlin file the nearest folder with a
build file. `findRootManifestPaths` keeps the build file, the settings file, the properties and the catalog of every
folder above a selected Java or Kotlin file, because a Maven parent and a Gradle root build govern a picked module.
`selectPackageMetadata` reads the Gradle lock, properties and catalog that `gradleMetadataFolder` places beside a
selected Gradle script, within the metadata size limit. `stackSelection` in `measureRepository.ts` and
`hasSupportedWorkspace` in `pinnedPackageChangeRead.ts` apply one rule to the estimate and the pinned read: Java or
Kotlin source below a readable build file.

`jvmSelection.test.ts` covers the selection for all four kinds. `repositoryTreeTestFixtures.ts` builds and measures the
trees of the selection tests for Java, Kotlin, PHP, .NET and Ruby.

`FILE_SETTING_PATTERNS` in `fileTypeSettings.ts` holds the forms in which only one type of file holds a password or a
key: dotted and dashed names in properties and YAML files, a variable's name beside its value in YAML and JSON, and XML
elements, attributes and named properties. Pass the file's path to every `findSecretValues` call that searches a whole
file. A password in a call, an argument, an arrow or
a pair counts in every language, and `namedSettings.ts` holds those forms. It needs a digit there, because a field's
name or a translated text can take its place.

`jvmOperationPatternsBySubject` in `inspectionSubjectPatterns.ts` names the operations by which a subject finds Java and
Kotlin files. An operation that a static check finds needs no name there.

`jvmReadEdges.test.ts` covers the imports and calls of Java and Kotlin in both maps.
`inspectionSyntaxBaselineRefresh.test.ts` covers the first read after an older baseline and
`inspectionSyntaxBaselineResume.test.ts` a resumed pass, for Java, Kotlin, PHP, C#, Ruby, Vue and Svelte.
`jvmStructure.test.ts` and `jvmCleanup.test.ts` cover the Quality leads through `jvmQualityTestFixtures.ts`.

### Vue and Svelte selection

Use `componentFiles.ts` for component suffixes, entry points, script comparisons and finding types.
Exclude `.nuxt`, `.output` and `.svelte-kit` in every kind. Keep app and bundler settings, `components.d.ts`
and `auto-imports.d.ts` for resolution. Apply test rules to stories, specs, tests and companion scripts.
Security checks test secrets, Quality reads tests after application code, and Performance and Tech Stack
omit test source. A component alone can establish an npm workspace.

Use the selected repository's file names for the Performance prompt even when a small session omits the
directory. Include the extra types and the component fragment together.

The file reader can name `sequentialPageRequests` and `deepWatchOnGrowingData` in every project, so the verifier accepts
both everywhere. If the shared rules leave a lead's type out, as in a React project, `collectLeads` gives the lead
`inspection-page-findings.md` and adds that text to the lead's id. `judgmentInstructions` puts it in front of the lead's
requests. It is not part of the policy digest, so a change of the prompt judges only those leads again.

An older baseline without the matching syntax needs a full read with reason `baseline` only on a selected component
path. Resume before pinning with that full plan. After pinning finish the selection, record the gap and keep the last good
baseline. A successful refresh retains the existing distinct calls through re-exports. Recheck component
names against the file's map entry because the filename can supply the name.

### PHP selection

`isPhpPath` in `inspectionFileRules.ts` matches the files that the source reader parses as PHP. The reader takes a Blade
or Twig template as text. It checks the template's loops and raw output, but the template has no symbols, no package
uses and no place in `syntaxLanguages`.

In a PHP path a folder that starts with a capital letter is part of a namespace and never a category, so `app/Build/`,
`src/Vendor/` and `app/Docs/` are production source. `NAMESPACE_FOLDER_RULES` in
`packages/contracts/inspectionPackageChanges.ts` lists the names that stay categories in any letter case: `Generated`,
`Fixtures`, `Snapshots` and `Tests`. The rule is one function for every language with such folders, so a new one adds a
row.

`phpTreeRules.ts` reads the rules that depend on the files beside a folder. It needs the whole tree, so pass the rules
of the tree to a selection of one module.

| Left out | Only if |
| --- | --- |
| `storage/` | `artisan` is beside it |
| `var/cache/` and `auth.json` | `composer.json` is beside it |
| the folders that WordPress, CodeIgniter 2 to 4, Yii 1, CakePHP 2 or Drupal ships | the framework's marker file is there and the repository holds code that the framework does not ship |
| `.module`, `.install`, `.theme`, `.profile`, `.engine` and `.inc` files | no `*.info.yml` file is in the folder or above it |

`COMMITTED_FRAMEWORKS` has a row for each such framework: its marker file, its folders and the pattern of an app's own
code. A path can have 4,096 characters, so write each pattern to read one in linear time. `phpSelection.test.ts` times
them.

`isPhpTest` matches a PHP file in a `test` or `tests` folder and a class that ends in `Test`, `TestCase`, `Cest` or
`Cept`. A class named `Test` alone is production code.

`composerLoadedFiles.ts` adds the files that Composer loads for every request to each batch of a split read, because no
autoload rule leads from a function to its file. `phpReadEdges.test.ts` covers the references and calls of PHP in both
maps.

A PHP controller, listener, component or page script has a line under `routes` in the map even if no route names it. A
queued listener and a console command have none. Laravel's `routes/web.php` names every controller, so `routeLists.ts`
keeps an incremental read from following it. If only controllers, templates or another route file led the read to an
unchanged route list, the read takes the list's middleware and none of its other controllers.

PHP loads a class by its name, so `isLoadedByClassName` keeps it out of every claim that a file, a class or a package
is unused and out of the import cycle check. A PHP file gets a `fileStructure` lead from more than 400 lines or from
three types, and its functions never count. The duplicate search skips PHP's `use` lines (`withoutPhpImports`).

`phpSelection.test.ts` covers the selection for all four kinds, `phpInspectionScopes.test.ts` the scopes,
`phpSecurityChecks.test.ts` the secrets and the templates, `phpFindingLocations.test.ts` the lines that a finding can
cite and `phpQualityChecks.test.ts` the Quality leads.

### C# and .NET selection

`isDotnetPath` in `packages/contracts/inspectionPackageChanges.ts` matches C#, the pages and windows, the project files
and the settings of .NET. The reader parses `.cs` files alone (`isCsharpPath`). It takes a Razor, WebForms or XAML file
as text and links it to the class behind it, but the page has no symbols and no place in `syntaxLanguages`.

In a .NET path a folder that starts with a capital letter is part of a namespace and never a category, so `Design/`,
`Coverage/` and `Build/` are production source. `NAMESPACE_FOLDER_RULES` holds the names that stay categories in any
letter case: the last part of a dotted name for generated code, fixtures, mocks, snapshots, samples, examples and demos,
and a benchmark word in any part. MSBuild settings below `build/` are read too.

`dotnetTreeRules.ts` reads the rules that depend on the files beside a file, and `repositoryTreeRules.ts` joins them
with PHP's. Both need the whole tree, so pass the rules of the tree to a selection of one module.

| File | Rule |
| --- | --- |
| below `bin/` or `obj/` | Left out if a `.csproj`, `.fsproj` or `.vbproj` is beside the folder |
| a `.designer.cs` file beside a `.dbml`, `.edmx`, `.xsd`, `.aspx`, `.ascx` or `.master` file of its name | Read for the links alone, at most 1 MB each and 20 MB in all |
| every other `.designer.cs`, `.g.cs` and `.generated.cs` file and a migration's model snapshot | Left out |

**A designer file reaches the source reader and nothing else.** The older data models and WebForms pages declare their
tables and controls there. `toInspectableFiles` returns these files as `designerFiles`, the snapshot stores them, and
`splitDesignerFiles` takes them out again. `readSourceBatch` puts them into the reader's stream and drops their rows. No
map entry, prompt, finding, grade or price counts one. A split read leaves them out until its last whole read, because
one of them can be what ended the reader. The rechecks and the guidance read the source without them.

`isDotnetTest` knows a test project by its folder's name. `dotnetTestProjects.ts` reads the other project files before
the selection, at most 64 files and 512 KB. A project counts only if a file in it is named like a test class. A project
with a `Program.cs`, `Startup.cs` or `Global.asax.cs` of its own is the app and stays unread. It marks the tree entries
of a project with a test SDK, so the estimate and the pin select the same paths.

**Quality.** `isLoadedByClassName` in `qualityFileFacts.ts` keeps C# out of the reachability, unused
export, import cycle and dependency checks. `generatedCsharp.ts` names the C# files that a tool wrote: a comment before
the first code holds `<auto-generated`, or the file has the using and the base class of an Entity Framework migration. A
folder named `Migrations` proves nothing, because a person writes the migrations of other libraries. Quality reports no
lead for these files, and Security still checks them. `toComparedText` in `inspectionClonePairs.ts` returns the text
that both duplicate searches compare. It drops the comments before the first code in every language, the usings of C#
and PHP's `use` lines, and keeps each line's number.

`dotnetSelection.test.ts` covers the selection for all four kinds, `dotnetTestProjects.test.ts` the test projects,
`dotnetManifestPaths.test.ts` the project and the build files that Tech Stack needs, `csharpDesignerFiles.test.ts` the
designer files, `csharpInspectionScopes.test.ts` the scopes, `csharpReadEdges.test.ts` what an incremental read follows,
`csharpSplitReads.test.ts` the links between the batches of a split read and `csharpQualityChecks.test.ts` the Quality
leads.

### Ruby selection

`rubyFilePaths.ts` names the files of a Ruby project. `isRubyPath` matches what the source reader parses as Ruby and
matches the same files as `is_ruby_file` in the crate. An ERB, Haml or Slim template (`isRubyTemplate`) has its queries
and raw output checked, but it has no symbols and no place in `syntaxLanguages`.

| Name | Counts as Ruby |
| --- | --- |
| `.rb`, `.rake`, `.gemspec`, `.jbuilder`, `.rabl`, `.prawn`, `Gemfile`, `Rakefile`, `Capfile` | Always |
| `.arb` | Below a `views` folder or as `.html.arb`, because Flutter keeps translations in `.arb` |
| `.ru` | With one dot in the name, because `index.html.ru` is a page in Russian |
| `.builder` | Unless the file is named `Dockerfile.builder` |
| `gems.rb` as a manifest | Not below `lib/` or `app/<folder>/`, where it holds a class `Gems` |

Below `lib/` and `app/<folder>/` a folder is part of a namespace, so `app/models/ci/build/` is production source. The
names of tests, generated code, fixtures and snapshots stay categories in both, and `vendor` does below `lib/`. The
rows are in `SOURCE_ROOT_RULES` of `packages/contracts/inspectionPackageChanges.ts`.

| Left out | Only if |
| --- | --- |
| `tmp/`, `log/`, `public/assets/`, `public/packs/` and `public/packs-test/` | A Gemfile or a gemspec with Ruby code is beside the folder (`rubyTreeRules.ts`) |
| `db/schema.rb` and `db/structure.sql` | The kind is not Performance, which reads them as evidence about indexes |
| `config/master.key`, keys and `*.yml.enc` files of Rails' credentials, `.bundle/config` | Always |

`isRubyTest` matches a Ruby file in a `spec`, `specs`, `test` or `tests` folder, the steps and support code of Cucumber,
and a name that ends in `_spec.rb` or `_test.rb`. `isRubySourcePath` matches the code that a Gemfile or a gemspec
governs. A `Rakefile` and the folder `fastlane/` are none of it, because the repository of a phone app has both.

**Requests.** A Rails controller, a channel, a Hanami action and a Rack middleware have a line under `routes` in the
map. `config/routes.rb` names every controller, so `routeLists.ts` treats it as it treats Laravel's list. It keeps the
constraints of a Rails route, as it keeps the middleware of a Laravel route.

**Quality.** Rails loads a class by its name and calls methods by symbols, so `isLoadedByClassName` keeps Ruby out of
the claims about unused code and import cycles. `listRubyTypes` in `qualityStaticChecks.ts` counts no module that only
holds other declarations. `toComparedText` in `inspectionClonePairs.ts` drops the `require` lines.

**Secrets.** `rubySettings.ts` holds the forms that only Ruby has, such as `JWT.encode(payload, "…")` and `%q(…)`.
Start a pattern there at a rare sign, because the search reads every file of a snapshot, and in Ruby almost any word
with a space after it can be a call. A value of one or two words is masked in its own file alone, in every language
(`isPlainWordSecret`).

`rubySelection.test.ts` covers the selection for all four kinds, `rubyInspectionScopes.test.ts` the scopes,
`rubyReadEdges.test.ts` what an incremental read follows, `rubyFindingLocations.test.ts` the lines that a finding can
cite and `rubyQualityChecks.test.ts` the Quality leads.

### Swift selection and packages

Use `swiftPaths.ts` and `swiftProjects.ts` for the common selection. The decimal limits are 4 MB for
`project.pbxproj` and 2 MB for `project.xcproj`. Custom test folders count as tests only when all their targets
are tests. Include literal package and Xcode declarations in the reader. Use the folder fallback and report its
limits for XcodeGen, Tuist or an unreadable project. Keep Apple resource files and generated sources out.
`swiftSettings.ts` masks build credentials and private coordinates before preparing evidence.

Keep `Swift dispatch: ` names separate from resolved calls. `inspectionReadNeighbors.ts` follows only matching
names and implementation links in both maps. A pre-Swift baseline on a selection with Swift needs new syntax
evidence. Preserve valid file notes. A worker retry resumes the same pinned read, price and model from its last
saved step. The ordinary finder stays available when the selected model cannot share file reads.

`swiftDependencies.ts` and `swiftPins.ts` pair direct dependencies with workspace locks by full address.
`swiftCalls.ts` uses `swift-package-modules.json`, the modules of 13,591 public repositories from the Swift Package
Index. Refresh from public manifests only. Review the owner and repository of each entry before accepting it as
public proof. A matching module alone never proves a private dependency public. Bind a use only to a unique owner
among the declared packages. `podSource.ts` and `podImports.ts` verify CocoaPods sources and module names.

`inspectionSkillInputs.ts` requires the exact release from `swiftWorkspaceLocks` before looking up a Swift Skill.
`swiftImportPaths` joins live module imports to their sole owner in the nearest project. Keep `swiftImports`
out of the stored map. Reject a branch, a bare revision, an absent pin or conflicting versions on both read paths.

`swiftRegistry.ts` reads Git tags and release evidence through the GitHub client. Treat outages, conflicting pins
and unsupported sources as gaps. A gap for one package must leave all other evidence available. Never leak a
private address in the gap. `swiftPackages.test.ts` and `swiftSupport.test.ts` cover the joins, calls, scope and
masking. Run `bun run eval:inspection-findings:swift-release --plan` before a paid release run.

### npm packages

**The package of an import.** One rule says which `package.json` an npm import belongs to:
`findDeclaringWorkspace` of `createNpmPackageFinder` in `npmManifests.ts`. It starts at the file's nearest
`package.json` and goes up. The nearest one that declares the package wins, under the name that the code imports. The
search ends after a folder with a lockfile and at a `package.json` that can't be read. An import that nothing declares
stays unbound. Never bind it by a similar name or through the lockfile. Skills, the call sites of every kind and the
unused packages of Cleanup ask this function, so change it in one place. The finder parses each `package.json` once and
keeps one set of names for each folder, because a repository can have thousands of workspaces below one large root.

**The version.** `npmDependencies.ts` takes the nearest lockfile at or above a workspace. The Node and Bun ranges of the
`package.json` beside the lockfile count for each workspace below.

**A file that can't be read.** A `package.json` or an npm lockfile that is too large, or whose request failed, stays in
the metadata as an empty text. The search ends there, so the project takes no version from a folder above.
`listUnreadNpmFiles` in `inspectionSkillMetadata.ts` does the same for the files of the Skills.

A finding keeps the workspace of its file and names the `package.json` that declares the package. A picked folder brings
each `package.json` above it, up to the nearest lockfile, and the root's. `nestedWorkspacePackages.test.ts` checks all
of this on the layout of `qoomon/actions--access-token`, whose deployments take Hono from `server/package.json`.

### Maven and Gradle packages

The source reader returns the rows of each build file, and nothing in TypeScript parses a `pom.xml`, a Gradle script or
a catalog of the inspected repository. It returns those rows and the uses of Java and Kotlin packages to Tech Stack
alone. `mavenPackageChanges.ts` runs the whole read: the packages of every build, their call sites, one evidence read
for each version of a package and the changes.

**The version.** `mavenPomModel.ts` merges a POM with its parents and then resolves properties, so a child's property
wins over its parent's. `mavenPomVersions.ts` adds each imported BOM after that, with its own properties. A version of
the POM or a parent wins over a BOM. `mavenPomReader.ts` takes a parent or a BOM from the repository if it holds one,
else from Maven Central, at most 350 POMs for one build. It asks once for a POM that cannot be read. Each module walks
its BOMs again, so `mavenRegistry.ts` caches the POMs of two builds at that limit, one for each Inspection that a worker
runs at once. Raise both limits together. `mavenDependencies.ts` returns the rows of a Maven module. For
Gradle, `gradleProjects.ts` joins a project's build file with the root build file's blocks, the catalog that
`gradleCatalog.ts` indexes and the properties. `gradlePackages.ts` names its packages and BOMs, `gradleVersions.ts`
decides the version that the build asks for and `gradleLockfile.ts` reads the version that a lock confirms.
`gradleDependencies.ts` returns the rows. A Gradle version with no lock is declared, never installed. A version that no
rule settles leaves a gap and no row. `jvmDependencyRows.ts` builds the rows and the gaps of both tools. Each row holds
the first line of the declaration that decides its version. A repository whose every package has an unknown version or
no evidence gets no grade.

**The limits.** A small repository can make thousands of modules read thousands of inherited rows each.
`mavenPomReader.ts` counts the rows that modules and projects take over, and `jvmDependencyRows.ts` the packages and
gaps that they add. A build file past either limit leaves one gap, and the files before it stay. Read each root file,
catalog and POM once for a snapshot, and never copy its rows for a module without counting them. `listReportedGaps` in
`packageCoverage.ts` limits the gaps that a report lists.

**The call sites.** `jvmCallSites.ts` binds a use only through `javaPackageArtifacts.json`, the reviewed table of the
Maven artifacts whose published jar holds each Java package. `javaPackageArtifacts.ts` reads it. Never bind a use by a
similar name or by a shared group. An entry lists every published owner of a package and a public source that shows it,
and a use binds only if the workspace declares exactly one owner. A package outside the table gets no adoption finding.
Add an entry with its source before you rely on a new library.

**Maven Central.** `mavenRegistry.ts` builds each url, parses the documents and holds the caches, which
`setNewestEntry.ts` keeps within their limits.
`mavenCentralReader.ts` is the only caller. It runs the public-version check on the final coordinate, after every
property is resolved and right before the request. For a private repository that check passes only for a version that
Maven Central returned in this process for a public repository. The reader skips `androidx` and `com.google.android`
with no request, waits for the `Retry-After` of a limited request and asks a registry that stays down once. Never send
a repository address that a build declares, a credential or an unresolved property.

**The releases.** `mavenVersions.ts` orders versions by Maven's rules. `mavenPackageEvidence.ts` builds the evidence of
a package. `mavenSourceRepository.ts` finds the GitHub repository in the POM or its nearest parent of the same release,
and `mavenReleaseTags.ts` decides which tags name the artifact's versions. `packageReleaseNaming.ts` holds that rule for
every ecosystem. `mavenUpgradeSteps.ts` writes the steps of a Fix Prompt: the deciding line, the build's own check and
what nobody has confirmed. `fixPromptLabels.ts` writes a line, a command or a folder in a Fix Prompt.

**The tests.** `mavenCentralTestFixtures.ts` stubs Maven Central from
`packages/pipeline/fixtures/maven-central-recording.json`, which holds facts of public POMs and no POM text.
`mavenPomTestFixtures.ts` writes a `pom.xml` and decides the versions that it leaves to its parents and BOMs.
`packageReportTestFixtures.ts` runs the finder over a test's files and returns the report, and
`gradleBuildTestFixtures.ts` reads a Gradle build that a test writes as lists of lines.
`packageRegistryTestFixtures.ts` stubs a registry and GitHub for the Go, Maven and Composer tests.

### Composer packages

The source reader returns the rows of each `composer.json` and the uses of outside classes and functions. Tech Stack
parses `composer.lock` itself.

**The version.** `phpDependencies.ts` returns a row for each requirement of a `composer.json` with one installed release
and a gap for each other one. PHP itself, an extension and a package that only this repository holds get neither. If the
lock takes a package from Packagist and the repository also holds a copy of it, the package keeps its row and its call
coverage is incomplete. `composerLock.ts` indexes each lock once and finds a requirement's release. A `composer.json`
with no lock, such as a Laravel module's, takes the nearest lock above it, its PHP version and its check commands.
`listComposerManifestPaths` in `packageManifestPaths.ts` walks that chain for the selection, the rows and the call
sites, so change it in one place. With no lock at all, only a requirement of one exact version names a release, and only
if `composer.json` lists no repositories. A branch, a package from another source and a requirement that the lock does
not meet each leave a gap that holds no address.

**The call sites.** `phpCallSites.ts` binds a use only through the autoload prefixes that the lock records for each
package. A prefix covers a name only at a `\` or `_` or at its end, and a name that two packages cover binds to neither.
`composerAddedClasses.ts` lists the classes that nine packages add to a namespace of another package, such as Laravel's
Slack channel. List a package there only after you read its class names in every release line. Never bind a use by a
similar name. A package with no prefix of its own gets a gap if `require` names it, and none from `require-dev`. A name
with other characters than letters, digits and underscores is no use, because a model reads each name.

**Packagist.** `packagistRegistry.ts` is the only caller. A request holds a package's name and no credential or address,
and a name that Packagist cannot list sends none. For a private repository the public-version check passes only for the
name, version and commit that Packagist returned in this process for a public repository. Packagist allows ten requests
at once, so one request starts every 1.2 seconds across all workers.

**The releases.** `composerVersions.ts` orders versions and reads constraints by Composer's rules. A constraint that it
cannot read returns `undefined`, never a guess, and so does a version of more than 100 characters.
`packageReleaseSupport.ts` drops a release that does not allow the project's PHP version. `packageReleaseNotes.ts`
matches a class with its member, such as `Client::send`, and never one name alone. `composerUpgradeSteps.ts` writes the
steps of a Fix Prompt: the requirement's line, the Composer commands and what nobody has confirmed. Try a changed
command with Composer itself first, because `composer update` exits with 0 even if a requirement blocks it.

**The tests.** `phpPackageTestFixtures.ts` holds one project with a call into Guzzle, writes a `composer.lock` from a
list of packages and stubs Packagist from `packages/pipeline/fixtures/packagist-recording.json`, which holds real lists
cut to a few releases. `phpPackageChanges.test.ts` covers the report, `phpPackagePrivacy.test.ts` what never leaves the
worker and `phpPackageCoverageGaps.test.ts` an outage.

### NuGet packages

The source reader returns the rows of each project file, of each file that projects import and of each
`packages.config`, and the uses of outside types and extension methods. Tech Stack parses `packages.lock.json`,
`global.json` and `nuget.config` itself.

**The version.** `dotnetDependencies.ts` returns a row for each package that a project ships with one installed version
and a gap for each other one. `dotnetProjectPackages.ts` evaluates a project once for each target framework, in
MSBuild's order: every property first (`dotnetProjectProperties.ts`) and then every package item.
`msbuildExpressions.ts` fills in the properties and `msbuildConditions.ts` decides a condition. An expression that needs the SDK or the machine has no value, and a package
that hangs on it gets a gap. `nugetLock.ts` reads what a lock resolved, and the lock wins if it fits the requirement.
`nugetVersions.ts` orders versions and reads ranges by NuGet's rules, and `dotnetFrameworks.ts` decides which framework
can use a package built for another one. `nugetSourceMapping.ts` finds the packages that `nuget.config` maps to another
source. Each gets a gap and no lookup, because nuget.org's releases say nothing about it. A test project ships nothing,
so its packages are left out, and so is a tool of the build with `PrivateAssets="all"`. The projects of one snapshot
share one limit on what they read (`MAX_READ_STEPS`). `workBudget.ts` counts it, and every loop over rows of a build
file or a lock spends steps before it runs. A crafted repository can multiply projects, frameworks and rows.

**The call sites.** The reader names every package that ships the used type, and `dotnetCallSites.ts` binds the use to
the one that the project has it from. `dotnetPackageOrigins.ts` looks for it in the packages that the project declares,
then in those of the projects that it references, then in the packages that a declared one brings in. A use that more
than one declared package can have binds to none and marks them incomplete. Never bind a use by a similar name or by a
namespace. `nugetPackageTable.ts` reads `nugetPackageVersions.json`, the list of the packages in the reader's tables
with what each version brings in and the commit that it was built from. `bun run nuget:package-tables` writes both.

**nuget.org.** `nugetRegistry.ts` is the only caller. It reads the list of a package's releases and what one release
says about itself (`nugetSpecification.ts`). `nugetPackageEvidence.ts` builds the evidence. A package that stays limited
costs only its own row, and the third one in a row ends the lookups. For a private repository the public-version check
passes only for a version that nuget.org returned in this process for a public repository. A request holds a package's
name and version, and never a credential or an address of the build.

**The releases.** `nugetReleaseTags.ts` decides which tags name the package's versions. Many repositories release
several packages under one tag, so it compares the commit of a tag with the commit that the release names.
`nugetReleaseNotes.ts` finds the changelog that the metadata links and the notes in the metadata itself.
`nugetDependencyGroups.ts` chooses the packages that a release needs for one framework, and a release that the project's
framework cannot use is dropped. `dotnetUpgradeSteps.ts` writes the steps of a Fix Prompt: each line that sets the
version, the packages that the release needs at a later version and the commands of the solution that
`dotnetWorkspaces.ts` finds. A Fix Prompt has 1,000 characters, so a step names the first lines and counts the rest.

**The tests.** `dotnetPackageTestFixtures.ts` writes project files and locks and returns their rows from the real
reader. `nugetPackageTestFixtures.ts` stubs nuget.org from `packages/pipeline/fixtures/nuget-recording.json` and holds
the project that the Tech Stack tests share. `nugetPackageChanges.test.ts` covers the report,
`nugetPackagePrivacy.test.ts` what never leaves the worker and `nugetPackageCoverageGaps.test.ts` an outage.
`parseXmlDocument` in `xmlDocument.ts` parses the documents of Maven Central and nuget.org and refuses one with a
document type, because an entity can expand without limit.

### RubyGems packages

The source reader returns the rows of each `Gemfile`, `gems.rb` and gemspec, because each of them is Ruby code. It also
returns the uses of constants, `require` paths and class body methods that a known gem declares. Tech Stack parses
`Gemfile.lock` itself.

**The version.** `rubyProjects.ts` joins the `Gemfile` of a folder, the gemspecs beside it and the lock that installs
them, and gives an engine the lock of the application that loads it. `rubyDependencies.ts` returns a row for each
declared gem with one installed version and a gap for each other one. A gem from `git`, from another server or from a
folder outside the repository gets a gap and no lookup, and so does a locked version that the requirement does not
allow. A gem whose gemspec the repository holds is its own code and gets neither. `https://gem.coop` counts as
RubyGems.org, because it copies every public gem. With no lock only a requirement of one exact version names a release.
`gemfileLock.ts` reads a lock in one pass. The locks of one snapshot share `MAX_LOCK_CHARACTERS`, and the lines of its
projects share `MAX_DECLARED_ROWS`, because a repository can hold hundreds of large locks. `projectRubyVersion.ts` finds
the project's Ruby. No kind reads `.bundle/config`, which holds credentials.

**The call sites.** The reader names every gem that lists the used name, and `rubyCallSites.ts` binds the use to one gem
that the project declares. `rubyGemOrigins.ts` chooses it: the used gem itself, the only declared gem that requires it
in one exact version, the only one that brings it in, then `rails`. A use that fits none stays unbound and marks nothing
as incomplete, because RubyGems.org names no replacement that a missed use could rule out. A gem that Ruby ships, such
as `json`, counts only if the project declares it. Never bind a use by a similar name.

**The lists.** `bun run gem:contents` writes both: `gem-contents.json` of the crate, with the names that tell the gems
apart, and `gemDependencies.json`, with the gems that each one brings in. `gemDependencies.ts` reads the second one.
`bun run gem:contents <gem>` adds a gem. A listed name stays while its gem still writes it. The script proposes no
method, so add one by hand after you read the gem's source.

**RubyGems.org.** `rubyGemsRegistry.ts` is the only caller. It reads the list of a gem's releases, and what the newest
one links. `gemReleaseEvidence.ts` builds the evidence. For a private repository a gem passes the public check if
`gemDependencies.json` lists it, or if RubyGems.org returned its installed version in this process for a public
repository. A request holds a gem's name and version, and never a credential or an address of the build.

**The releases.** `rubyGemVersions.ts` orders versions and reads requirements by the rules of RubyGems.
`gemReleaseLinks.ts` finds the repository that a release links, and `gemReleaseTags.ts` decides which of its tags name
the gem's versions. `gemChangelogHeadings.ts` finds the versions of a changelog in Markdown, RDoc or underlined text,
and `gemReleaseNotes.ts` reads the Ruby names of a note. A release that needs a later Ruby is dropped.
`gemReleaseBlockers.ts` finds the lines and the locked gems that rule a release out, and `bundlerUpgradeSteps.ts` writes
the steps of a Fix Prompt. Try a changed command with Bundler itself first, because `bundle update` exits with 0 even if
another gem holds the release back.

**The shared rules.** `versionOperators.ts` checks a version against a bound for Composer and RubyGems.
`packageTagNames.ts` says which package a tag or a repository names, for NuGet and RubyGems. `runtimeVersionNote.ts`
writes what a Fix Prompt does not know about the project's PHP or Ruby.

**The tests.** `rubyPackageTestFixtures.ts` writes a `Gemfile` and its lock, stubs RubyGems.org and GitHub, and returns
the saved report of one finder run. `packages/pipeline/fixtures/rubygems-recording.json` holds real lists cut to a few
releases. `rubyPackageChanges.test.ts` covers the report, `rubyPackagePrivacy.test.ts` what never leaves the worker and
`rubyPackageCoverageGaps.test.ts` an outage.

## Private package servers

No model reads the name of a private package server from a package file. It reads a placeholder, and a person who may
read the code reads the real name.

| In a package file | What a model reads | What a person reads |
| --- | --- | --- |
| `https://ci:s3cret@nexus.acme.example/nuget` | `https://[hidden]@private-server-4f2a9c1b/path-0c77d1e2` | `https://[hidden]@nexus.acme.example/nuget` |

- **One way in.** `redactInspectionModelFiles` returns a model's view of the files and takes the repository's GitHub id
  and visibility. Pass them from the pinned Inspection to each new step that sends a file. Only a public repository gets
  no placeholders. `serverPlaceholders.ts` signs the id and the name with `BETTER_AUTH_SECRET`, so every step gives one
  server one placeholder and a list of names finds none.
- **A new ecosystem** adds its files to `packageServerFiles.ts` and its public hosts to `packageServerAddress.ts`. It
  writes no masking of its own. `packageServerSettings.ts` finds a host that a setting names without a scheme, and
  `dependencyAddresses.ts` reads a snapshot's package files together, so a host in one file is hidden in all.
- **Stored text keeps the placeholder**, because titles, rankings, rechecks and field notes send it to a model again.
  `keepServerNames` puts the real names on the finding, and the comparison stores them encrypted in
  `private_server_placeholders`. Call it where a step accepts new text for a finding.
- **A person's read** goes through `restoreFindingServerNames`. The api, the full email and the film use it. A read for
  someone who gets no code, a script and the chat go through `toSpokenServerNames` or `toSpokenEvidence`, which say
  "your private package server". A field note says it for a placeholder that no finding holds.
- **A request with a placeholder explains it once.** `loadServerPlaceholderExplanation` in `serverPlaceholderPrompt.ts`
  returns the sentence or nothing, so a request with no placeholder stays the same byte for byte.
- **A film shows the pinned file**, so `hidePackageFileCredentials` takes the credentials out of its lines.

`serverPlaceholderModelRequests.test.ts` runs each step that calls a model and checks its request. Add a step there with
the step's file, or the test that lists them fails. `fileNoteRequestTestFixtures.ts` exercises discovery, judgment and
the fallback conversation on the same masked feed. `inspectionSkillTestFixtures.ts` runs a Skill review of one entry.
`privateFeedTestFixtures.ts` holds one finding about a private feed
for those tests and the api's, and `packageRepositoryTestFixtures.ts` a private and a public repository.
`packageServerFiles.test.ts` covers the files of each package manager and `composerServerFiles.test.ts` those of
Composer. The placeholders cover package files alone. An address in code, a workflow or a Dockerfile, a Go module path
and a name that a person types reach a model as written.

## Security proof tests

Keep package metadata separate from file selection. `securityTestForms.ts` reads bounded direct declarations at the pin, without registry access, chargeable bytes or a map change. `securityBehavior.ts` accepts observable outcomes. `judgeInspectionGuidance.ts` binds them to a guidance revision and stores a completed attempt even for a declined addition. `inspectionGuidance.ts` shares the existing allowance across these checks.

`securityProofTests.ts` selects masked tests and checks citations. `proofTestContext.ts` checks attached annotations and skipped suites. `refreshProofTests.ts` checks earlier credit by path, label and digest and follows a unique move in the pinned tests. A changed test waits without credit until Opus assesses it. Preserve unread evidence. Never run repository tests. Keep citations and attempts in encrypted storage.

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
- **One query is one issue.** `repeatedQueries.ts` finds the `unboundedQuery` findings that report a query again, at
  another line of its statement or at a function that calls it without a limit. The repository map proves each call. A
  shared read merges its own reports in `mergeInspectionEvidence.ts`. `saveRepeatedQueries.ts` finds the repeats among
  the stored findings too, before the rechecks, and keeps the pairs in the checkpoint. It reads the dismissed findings
  as well, because a dismissed query keeps its callers out of the report. `mergedInspectionFindings.ts` turns the pairs
  into `mergedFindings` of the report card.
- A merged finding keeps its row, its status and its rechecks, so it never looks fixed, and it returns by itself if only
  the finding at the query is fixed. Leave it out of every new count and list with `toUnmergedFindingFilter` from
  `packages/db/inspectionReports.ts`.
- Keep the shared worker’s `workerQueue` dispatch observation on the full and incremental selections. Retain
  the affected registration and the adjacent worker's source location within the ordinary neighbor allowance.
  Keep handler branches, process commands and shutdown controls together within the existing evidence limits.
  On incremental reads, `workerDispatchRechecks.ts` checks selected dispatches without an open finding. It adds the
  files of the dispatches that the last incremental read selected and neither reported nor rejected.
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
`inspectionMediaRecovery.integration.test.ts`, `inspectionResultRecovery.integration.test.ts` and
`inspectionResumeSource.integration.test.ts`.

`backfillInspectionReports.ts` restores December reports in batches of ten per Topic. `recoverInspectionReports.ts` loads `recoverInspectionEvidence.ts` before the Topic lock and uses one savepoint per report. Run `bun run inspection-reports:backfill` under Doppler to preview. Only `--apply` writes. Only production with `--media` may queue missing recordings.

`inspectionCursor.ts` stores the scope order, ordered file references and private coverage in encrypted Postgres steps.
`inspectionResumeSource.ts` checks which prior read a retry can continue, `restoreInspectionCheckpoint.ts` restores the
pass with new deadlines and nothing spent, and `restartInspection.ts` renews the reservation for the current stage. A
full read that an error or an outage ended is continued on its own commit for seven days after its start. The pin asks
`findInterruptedInspection` for it and stores that commit instead of the newest one. A report that kept its read has
nothing left to continue, so the next start takes the newest commit. Both searches share their conditions. A teammate
can go on with a read that the owner paid for, and nobody with one from before a takeover. New rules
for the scopes, the files or the source reader end the saved read (`hasCurrentFileRules`). A new scanner version
doesn't, because the scanners run again. A changed prompt or model loses the saved verdicts, because the leads get new
ids. `writeInspectionComparison.ts` writes changes and report status inside the publication transaction.

`inspectableFiles.ts` applies the kind’s selection as a pure function over a tree listing and the picked module paths,
and returns the inspectable files, their total size, the omitted paths and the tree size. `inspectionKindFiles.ts` holds
the rules for one file: which kinds read it, and the reason if one skips it. The selection uses the same path exclusions
as stored package evidence and applies Git attributes before measuring. Include only the kind’s relevant production
code, manifests, configuration, rulebooks and tests. `inspectionFilePriority.ts` puts manifests, rules, runtime paths
and relevant tests in that order, sorts by UTF-8 path order inside a group and keeps the files that fit the size limit.
A file selection change raises the affected kind’s entry in `INSPECTABLE_FILE_RULES_VERSION`. Performance, Security and
Code Quality are at 13 and Tech Stack at 17.
Performance and Tech Stack leave out the files that a language's test rule matches, such as `isRustTest`, and Quality
and Security keep them behind production code. For Tech Stack a picked Cargo member also reads the `Cargo.toml` of each
folder above it, because any of them can be its workspace root, and a picked .NET project every MSBuild settings file of
the repository. Performance v2 adds Dockerfiles, Procfiles, Jenkinsfiles and Terraform to the source and config
selection, with worker setup, CI and releases, Northflank, Kubernetes, Fly and Render within the same module, file and
inspection size limits. Mask config with the shared secret redaction before caching it. The quote and the pinned
snapshot use the same selection.

`inspectionProgress.ts` commits the pass cursor, reports, tool measurements and charge together, with the active
conversation in the latest encrypted Postgres cursor. In a sequential read the next subject replaces that context.
While files are judged side by side the cursor holds the conversation of each open file. Keep it out of activity
results. `inspectionCommitPages.ts` stores and reads the encrypted Postgres evidence pages.
`inspectionCheckpointWriter.ts` keeps the latest conversation for each 30-second interval and drains at exit. A matching
Full rerun can inherit completed work from a failed or error-partial predecessor, including a named legacy checkpoint.
The new Inspection counts from zero under its own limit. If the predecessor spent $23 and the new one spends $4 of a
$30 limit, its row costs $4, `inheritedCents` keeps the 2,300 cents, and $26 remain.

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
`inspectionRecovery.integration.test.ts`, `inspectionSettlement.integration.test.ts`, `lostResponses.integration.test.ts`,
`inspectionMedia.integration.test.ts` and `inspectionPublication.integration.test.ts`, and in the worker's
`inspectionFindingActivity.integration.test.ts`. `bun run test:inspection-integration` migrates a disposable Postgres
and runs every isolated suite but the worker's chaos suite, and CI's `inspection-integration` job runs it on each push
and pull request. The validated results of structured calls live encrypted with their charges in private steps. A replay
uses the same result without paying for another call. A finding turn retains a single pending transaction on database
interruption so the final drain can retry persistence under the original charge.

## Inspection readers

Keep the existing DEFAULT_INSPECTION_MODEL and subject sessions for any reader without passing evidence in both
roles. A customer key keeps the current provider checks. Security still requires Opus. A qualified platform reader
also performs analysis and guidance. Preserve a checkpoint that already has subject sessions. `startInspection.ts` binds the platform model at admission. `pinnedInspection.ts` passes it
to read planning. A different model cannot inherit that checkpoint or publish its baseline for the new reader.

For a qualified pair, `discoverInspectionFiles.ts` reuses masked facts and local leads. `inspectionFileNotes.ts`
screens private values before and after cleaning copied lines. After two failed attempts on a range,
`findMissingFiles.ts` runs the existing finder on the missing files. `inspectFileLeads.ts` combines local leads,
map checks and rechecks. `inspectionRecheckPages.ts` pages prior identities, then fetches evidence in check order.
`analyzeInspectionLeads.ts` groups the work by file. After one targeted follow-up,
`resolveOpenLeads.ts` keeps the remaining mechanisms in scoped tool sessions. `leadSessionContext.ts` bounds their history when the model cannot compact it. Both paths checkpoint every charge
and require visible evidence. Use the same read and analysis permissions on activity retries.

Two Inspections of one repository wait for each other's files. A file that failed twice is given up (`isFileGivenUp`).
Once the reads have ended, `discoverInspectionFiles.ts` releases its claim, so that the other Inspection can read it. A
restart releases it again and never claims it again, so its judgments do not wait for the new reader.

`leadSessionToolCalls.ts` builds the tools of a session and lists each different call in the verdict's
`sessionToolCalls`, with a digest of what it showed. The digest leaves out the sizes of a folder list and the line
numbers of a search and of the map. If you change what one of these tools prints, every verdict with such a call is
asked once more. A verdict without a list depends on every file through `searchScope`. Keep writing that field, because
an earlier release compares it after a rollback.

A tool session starts once more after three refused answers in a row without new evidence, in a fresh conversation that
shows the lines it has read. It ends after three more, or at its 30th response. The lead of an ended session stays
unresolved with `isLeadSessionEnded`, and the next Inspection asks about it once more. The checkpoint keeps the counts
in `leadSession`, and `endedLeadSessions` in the usage counts the ended sessions by public model and failed rule.

`verificationRules.ts` holds the closed list of rules that can refuse a report or an answer, each with the short
explanation that a correction gives the model. A new check in a verifier needs a `failedRule` from that list beside its
reason. Never send the reason itself, because it can hold private code or a value from the model. Explain a rule there
and not in `inspection-lead-session.md`, which is part of the policy digest of every kind.
`verificationRules.test.ts` refuses a report with a marker text in every field and checks that no correction holds it.
`codeFence.ts` removes the code fence around a whole verdict, Skill review or file note.

The response shape in `inspectionFindingPrompts.ts` and the evidence reminder in `inspectionRecheckModel.ts`
come from shared prompt fragments. Performance and Security share the response format and recheck evidence rule.

`inspectionFileNotes.integration.test.ts` races file claims on isolated Postgres. It checks lost replies, independent
takeover, released claims, a save beside a claim, owner isolation and the last snapshot unlink.

## Skill entries

Keep discovery and its hint digest independent of publication. `inspectionSkillMetadata.ts` packs bounded extra files into the encrypted snapshot and separates them before discovery. `inspectionSkillInputs.ts` uses local Tech Stack dependencies, workspace imports and helper references. Read script value uses, handled calls and top-level receiver spans from the source reader. `inspectionSourceRead.ts` keeps this evidence separate from the discovery map. Never request a registry to find a Skill. Only a confirmed direct pin and its own registry key can match. Count unresolved versions without recording a private name in coverage.

`inspectionSkillPlan.ts` checks the registry's version order, kind, installed range and actual crossed targets. Group masked files with the same entries, newest first. Prove absence only for a missing literal from a checked removal or move. Behavior can reach an alias or a helper. Include the relevant runtime files. `estimateSkillReviews.ts` prices the same groups. With no applicable pair keep the prior prompts, receipts and estimate.

`reviewInspectionSkills.ts` checkpoints the independent finder first, on both the file-note and ordinary paths. `inspectionSkillTurn.ts` reviews each pair, including files with no lead, using the existing decision route, guards and read tools. Retry only unfinished pairs by file. `inspectionSkillPrompts.ts` fences the advice and repository separately. `inspectionSkillAnswers.ts` accepts only verified locations. Keep the stronger severity, original issue and independent fix. Give a migration its own sites and verify any existing defect separately. Never apply a future failure to today's version.

`inspectionSkillHistory.ts` can recover completed pairs from a partial report. A read with unfinished pairs never advances the baseline. Recheck current access, publication, revision, scope, package binding, file and supporting reads. Save unfinished work as incomplete. Never infer an unaffected outcome from silence. See `evals/inspection-findings/inspectionSkillBindings.test.ts`, `inspectionSkills.test.ts` and the Skills section in the eval guide.
