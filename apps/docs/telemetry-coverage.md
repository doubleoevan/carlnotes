# Telemetry coverage

Use the table below when adding an action. Follow the row from the control through the request to any background work.
Check a successful action and the nearest refusal, cancellation or retry. Registration tests catch omissions in the table.
They cannot tell whether a person completed a particular action.

## Reading an event

- Visit events belong to the anonymous web or mobile visit. Use the committed navigation and the result the client actually displayed. Keep query strings and search text on the device. Count empty search results as zero.
- Account events use the existing server identity. A successful request count can include repeated writes. For changed state, count the transition where the write succeeds. For eligible views and Link Clicks, use the same gate as the counter. A media request alone does not mean playback began.
- The server counts every successful widget GET, with the public referring hostname when available. The browser counts links and Follow separately. The single Follow link in the brand row uses the same click event at every width. Resizing the widget emits no event. A cached badge can have more tagged arrivals than origin requests.
- Visitor and worker events disable person processing. Keep only approved identifiers, kinds, outcomes, public hostnames, counts and durations. Drop text, paths, prompts, code, symbols, private names, credentials, addresses and SDK request context. Never add a query, even for debugging. See [deployment settings](deployment.md#checking-telemetry).
- Use `operation.count` for volume by outcome and `operation.duration` for latency in milliseconds. Use trace fields to explain a slow sample. The structured server log has the fixed body `operation`. PostHog owns web vitals. The default trace fraction is 0.1. Inspection workflows force sampling. A missing key disables its sender.

## Topic Memories in Topic chat and Scan review

On web and mobile, sending a typed or spoken message uses the existing Topic chat route. The server adds
`topicMemoryCount`, `topicMemorySearchCount`, `topicMemoryReadMs`, `isTopicMemoryReadUnavailable` and
`embeddingTokens` to `chat_turn_sent`. The local execution count includes a retry with the original question after a narrow history search. Only an external dispatch counts as a web call. Read time
covers automatic selection and tool reads, excluding search embedding and delivery checks. The Chat Turn records model and embedding usage once. Revocation stops delivery,
suppresses the suggestion and attachment storage, and permits only a spend row without text. A disconnect or the 15-minute deadline stops metered generation. Skip answer link previews on private Scan Topic turns, including follow-ups with no matches. Private model telemetry stays disabled.

The worker's `selectTopicMemories` stage records elapsed time and the claim count selected from Resource metadata and vectors.
The `score` stage adds `pageTextTopicMemoryCount` for claims matched later on sparse public pages using that same read. The first page with text starts selection. A batch of failed fetches starts no selection. The existing scoring stages record spend. A failed read reports a fixed error and omits optional
background. Never send claim text, queries, vectors, notes, tool results, references or cursors as new event fields.
Skip preview requests for chat replies that can contain uploads, kept files or earlier private messages. Recheck the reader’s grant before each attachment summary and write.
Check the same question as viewer and editor, then revoke the viewer during a reply. Compare delivered claims,
local executions, charged searches and the per-Resource backgrounds with the server outcomes.

## Security proof tests

On web and mobile, open a fixed issue, read its Fix Prompt, copy each format and export a group. Verify the existing Inspection visit and action events once per action. A mark adds no action. Check allowed, missing and refused API and MCP responses. Neither a read nor a copy creates a model receipt. Verify recheck and guidance spans, provider errors, elapsed time and spend against the Inspection spend records. Keep source, paths, sentences, test names and diagnostics out of PostHog, logs and error reports. Local checks record operation.count and operation.duration under security_proof_all, security_proof_some, security_proof_none or security_proof_unjudged. Only the private report carries the count of fixes with full coverage.

## Inspection map checks

Check the existing `staticCheckCandidates` and `staticCheckMs` measurements on a pinned fixture. Compare finder
and guidance receipts by subject, and confirm a scanner error still leaves the ordinary read available. Verify cited
decisions in the private checkpoint alone. Keep paths, source lines and reasons out of logs, traces and PostHog.
The Inspection actions and events on web and mobile stay the same.

## Partial Inspection reports

The shared web and mobile estimate, Inspect, stop, Report and Inspection log controls retain their visit events. Track a stop independently from the server outcome. The worker emits `inspection_started`, then `inspection_succeeded` at publication or `inspection_failed` for an empty failure. Stopping after spend publishes a partial report. Recording, rendering and `email_delivery` keep separate outcomes. Opening an ungraded report counts as a report view.
A report that misses only follow-up checks keeps its read, and sends the same events and `partial_*` counts as a partial
report. Readers see no partial label on it, which adds no event.
The report card stores the version of its score formula, and the ids of the issues that it counts at another issue's query. Read both there. They add no event. `bun run inspection-reports:rescore` prints the Topic and Inspection IDs, the kind and both scores of each report, and sends no event.

Inspection traces link physical activity attempts and omit repository paths, code, prompts and credentials. Sentry receives an error for each failed attempt, a warning when a checkpoint cannot be saved, and one terminal error per failed or error-partial Inspection with kind, reason and recorded dollars. Size, Budget and owner stops alone do not alert. Storage retries log a bounded operation, status, attempt and delay and add a breadcrumb. A failed speech recovery reports only the speech step. Retrying media cleanup preserves the original stage duration. Replays send nothing.

A read never fails over its baseline. A stored read baseline that fails to decode or to pass the map check is treated as
missing and logs and sends the Sentry warning `Inspection read evidence unreadable` with `topicId` and `failedStep`
(`decode` or `check`), never a path. A read pinned as incremental whose baseline becomes unreadable or is on an earlier
map version finishes on its pinned selection and records the `baseline` gap. The gap makes the report partial, sends the
terminal ending error with reason `baseline`, and the admin weekly read counts it as `partial_baseline`.

A source reader that cannot run never fails a read. After three tries the read degrades, records one `reader` gap for
the whole selection and the `static` gap, and publishes as a partial report with the terminal ending error for those
reasons. Sentry receives the reader's error once per Inspection, by name and with `read: "sourceReader"`, never its
message or a path, through `recordSourceReaderGap`, which an `inspection_steps` row guards. The comparison, the rechecks
and the guidance record the same `reader` gap if their snapshot read degrades, and the first degraded read of an
Inspection, the plan read or a snapshot read, sends the one report. An Inspection on the older workflow records no gap,
so its read stops on a source reader failure and fails the Inspection. No new Inspection starts on the older workflow. A
degraded read counts every selected file in `filesFailedToParse` and none in `filesParsed`. The admin weekly read counts
it as `partial_reader`.

Python uses the same client events, worker outcomes and reader measurements. A selected Python file with an older
line-only baseline adds the full-read reason `baseline`. Before a selection is pinned the worker can re-plan and
continue without a gap. After pinning it preserves the selection and reports the gap. A failed PyPI request uses
the registry retry counter. A persistent outage lowers package coverage and retains the report. Keep distribution
names, source lines, index URLs and response bodies out of PostHog, spans, Sentry and logs.

Rust uses the same client events, worker outcomes and reader measurements and adds no event, span or metric. A
selected Rust file with a baseline that lists no Rust among its syntax languages adds the full-read reason
`baseline`, and a resumed pass follows the Python rules. A failed crates.io request uses the registry retry
counter. A persistent outage lowers package coverage and retains the report. The wait for the shared crates.io slot
counts in the stage's duration and in no retry counter. A TOML file that would hold the worker is refused and lowers
package coverage as a file that does not parse does. Keep crate names, source lines, registry and git addresses and
response bodies out of PostHog, spans, Sentry and logs.

Java and Kotlin use the same client events, worker outcomes and reader measurements and add no event, span or metric.
A selected `.java`, `.kt` or `.kts` file with a baseline that lists no Java or no Kotlin among its syntax languages
adds the full-read reason `baseline`, and a resumed pass follows the Python rules. A failed Maven Central request uses
the registry retry counter. A persistent outage lowers package coverage and retains the report. Keep Maven
coordinates, source lines, repository addresses and response bodies out of PostHog, spans, Sentry and logs.

PHP uses the same client events, worker outcomes and reader measurements and adds no event, span or metric. A selected
`.php` or `.phtml` file, or a Drupal file with PHP in it, adds the full-read reason `baseline` if the baseline lists no
PHP among its syntax languages, and a resumed pass follows the Python rules. A Blade or Twig template adds no reason,
because the reader never counts it as parsed PHP. A failed Packagist request uses the registry retry counter. A
persistent outage lowers package coverage and retains the report. The wait for the shared Packagist slot counts in the
stage's duration and in no retry counter. Keep Composer package names, source lines, repository addresses and response
bodies out of PostHog, spans, Sentry and logs.

C# uses the same client events, worker outcomes and reader measurements and adds no event, span or metric. A selected
`.cs` file adds the full-read reason `baseline` if the baseline lists no C# among its syntax languages, and a resumed
pass follows the Python rules. A Razor, WebForms or XAML page adds no reason, because the reader never counts it as
parsed C#. A failed nuget.org request uses the registry retry counter. A persistent outage lowers package coverage and
retains the report. Keep NuGet package names, source lines, feed addresses and response bodies out of PostHog, spans,
Sentry and logs.

Ruby uses the same client events, worker outcomes and reader measurements and adds no event, span or metric. A selected
file of Ruby code, a Gemfile or a gemspec adds the full-read reason `baseline` if the baseline lists no Ruby among its
syntax languages, and a resumed pass follows the Python rules. An ERB, a Haml or a Slim template adds no reason, because
the reader never counts it as parsed Ruby. A failed RubyGems.org request uses the registry retry counter. A persistent
outage lowers package coverage and retains the report. The wait for the shared RubyGems.org slot counts in the stage's
duration and in no retry counter. Keep gem names, source lines, server addresses and response bodies out of PostHog,
spans, Sentry and logs.

The placeholders for private package servers add no event, span or metric. A model request and its trace hold the
placeholder alone. A finding keeps the real names in one encrypted column, so keep those names out of PostHog, spans,
Sentry and logs too.

The fixture runner keeps the subject and focus line in its local result file for matching against the planted
issues. It records pre-guidance and predecessor fingerprints, earlier recheck decisions and coverage gaps locally.
A rerun preserves the previous file and adds actual charges to the same ledger. It sends no client event.
Count an inconclusive earlier judgment under `partial_earlierRecheck`, even if every subject finished.
Count second checks that the limit left undone under `partial_recheck` and `partial_guidance`. They send no error to
Sentry.
Use `partial_error` when an interrupted checkpoint has no specific reason. Keep the identities out of telemetry.
Production findings keep their primary and supporting locations in the existing report evidence.

The admin weekly read combines stage durations with boundary retry counts, `outageWaitMs`, `lostResponses`, `checkpointBytes`, `checkpointMs`, `checkpointFailures`, latest `checkpointLag`, `checkpointPeakLag` and `partial_` counts by reason. Keep missing observations distinct from measured zero. Detailed omissions remain encrypted and require Topic access.

## Reading an Inspection week

Open a kind’s count in the admin console. The last twelve weeks use each Inspection’s start on the UTC calendar, starting Monday.
Each mean uses its own number of observations. A measured zero counts. An unavailable field has no sample.
Deleted Topics still contribute. A failed read can contribute elapsed time without contributing a file count.
Only admin reads expose these aggregates. The cost and finding shares use their existing populations.

- Stage names measure elapsed milliseconds at the database transition. `offset` and `lastMerged` are bookkeeping and never appear in the table.
- `snapshotMs` covers snapshot work. `parseWallMs` includes process start, the source reader's run, IPC and the checks
  on its result. `peakResidentBytes` is the largest sampled simultaneous sum of the map child and its descendants, the
  source reader among them, in bytes, floored by the child's observed high-water mark. Sampling can miss a brief peak.
- `filesParsed`, `filesReused`, `filesFailedToParse` and `filesCompleted` count new parses, reused files, explicit
  failures and confirmed progress. The source reader reads every file on each read, so `filesReused` is zero. A file it
  names as unread counts in `filesFailedToParse` with no path. `symbolsMapped`, `importsResolved` and
  `importsUnresolved` count the map’s symbol, reference and unresolved entries. `staticCheckCandidates` and
  `staticCheckMs` describe the kind’s candidate pass before model verification.
- `readAttemptCount`, `completedReadCount` and `failedReadCount` count reads. `totalParseWallMs` adds elapsed time across observed attempts. `maxPeakResidentBytes` takes their maximum. A later failure leaves the latest complete map intact and adds `partial_` fields for observed values.

### Component reads

Vue and Svelte reuse the Inspection events, selected file and byte totals, reader measurements, per-subject
cost and coverage rows. No new client action or PostHog event is needed. Check the first `baseline` read and
later incremental reads separately. Use the existing reader error name and gap reason to investigate a
stopped step. Keep source, paths, package declarations and prompts out of logs and event properties.
Keep fixture request recordings in local ignored storage.

For each kind, the Nuxt, SvelteKit and mixed trees ran three times with two concurrent slots at the
345 MB limit in fresh, network-disabled 8 GiB Linux arm64 containers. Each slot read the whole input. The container figure
includes 450 MB for the idle worker. Peaks include both slots and every repetition. There were no
failed parses or missing measurements.

All 12 combinations completed. The slowest step took 33.435 seconds against a 45-second limit.
The largest process tree used 375.25 MiB of 384 MiB. The highest container peak was 3.20 GiB of 4 GiB.

See the [deployment guide](deployment.md#vue-and-svelte-checks) for the 12 measurements, the command
and the remaining native linux/amd64 checks.

## Comparing readers

Run `bun run benchmark:inspection-reader --path evals/inspection-findings/repositories/model-calls/tree --kind performance`.
Add `--json` for one JSON record. For a public repository, replace the path option with `--github https://github.com/OWNER/NAME --commit SHA` using a full 40-digit commit.
Use one input and the same inspection kind and runtime on each comparison. An ordinary failed read exits nonzero. Unknown values appear as a dash or JSON null.
Add `--runs 5` for per-field medians over five cold reads of one prepared snapshot. The report counts UTF-8 bytes, files and physical lines including a final unterminated line. Peak resident bytes per MB and parse milliseconds per MB use 1,000,000 bytes per MB. Rates on an empty input are unavailable.

With `--scaled` the command copies whole files under numbered paths in 25 MB steps. It reports the actual sizes, peaks and parse times for the map alone. The first interruption ends the series with a successful process exit. `largestCompletedBytes` excludes any step where a run stopped. Use `--step-mb 1 --memory-limit-mb 125` for a short fixture run. The default limits are 805 MB and 90,000 ms. Lower the time limit with `--time-limit-ms`.

Three options measure the other processes of a read:

- `--static-checks` adds the peak memory and wall time of the kind's static check child.
- `--snapshot-child` packs the files as an archive and reads them back through the snapshot child. It writes nothing to
  storage. Once the archive is packed the benchmark lets go of the texts it packed, so each slot's files are the only
  copies, as on a worker.
- `--slots 2` runs two reads at once. Each slot keeps the files, the map, the candidates, the redacted copy and one
  session's prompts until both are done. The report has a field for each slot, the benchmark's own peak and, inside a
  Linux container, the container's peak. Add `--idle-worker-mb` to count the worker's idle memory toward the container.
  Each run after a size's first loads the first run's read evidence, as a later Inspection loads the last read, and
  `priorMapFiles` counts the files of that map. `storedMapBytes` is the packed size of the map that a run stores and
  `storedMapCalls` the number of calls that it keeps. A stored map that the read history rejects fails the run.

With one of these options, a field that starts with `highest` holds the highest run, and a scaled series also stops at
the first size that uses half of a limit. It then closes in with steps a fifth as large. `limitingProcess` and
`limitingShare` name what leaves the least headroom. A container's memory peak never falls, so use `--size-mb 200` in a
container of its own to measure one size after a series has stopped. It takes the place of `--step-mb`.

For a Python measurement, run the following in the Linux worker image with the matching reader binary and an 8 GiB
memory limit. Use a fresh container for each kind. Repeat with `quality` and `security`. For `upgrades`, put the
`files` map from `evals/inspection-findings/tech-stack-python.json` at the root of a temporary tree with the
inventory fixture under `inventory-service/` and pass that tree to `--path`. No registry access is needed.

```sh
bun run benchmark:inspection-reader --path evals/inspection-findings/repositories/inventory-service/tree --kind performance --scaled --size-mb 345 --slots 2 --static-checks --snapshot-child --idle-worker-mb 450 --runs 3 --json
```

Compare `mappedFiles` with `filesRead`, then check `sourceCalls`, `packageCalls` and `sourceCandidates`. The benchmark
repeats whole module bodies for small Python trees to stay inside the archive entry limit. Each copy retains its own
initializer and manifest. Require three completed reads, the target byte count, a measured container peak and a
highest share below half. A stopped step or missing container sample cannot establish headroom.

For a Rust measurement, run the same command on `evals/inspection-findings/repositories/parcel-tracker/tree` for each
of the four kinds. The tree holds its own `Cargo.toml` and `Cargo.lock` files, so `upgrades` needs no temporary tree.
The benchmark repeats whole `.rs` bodies. It keeps a crate root, a `mod.rs` and any file that declares a module in
another file as written. If the last copy holds a file of one crate, it finishes every crate. Compare `packageCalls`
too: the repeated bodies hold more than four times the package calls of Rust code of the same size.

On 2026-12-22, before Java and Kotlin support, two slots read the Rust tree at 345 MB three times for each kind. The
runs used the worker image with the Linux reader built from the crate, a fresh 8 GiB container for each kind, no network
and amd64 emulation on an Apple silicon Mac. Each value is the highest of the three runs, and no run left a measurement
out. The table of 2026-12-24 further down has the same tree with the current reader.

- Performance read 345,246,585 bytes in 30,290 files in 37.6 s. The reader tree held 394.3 MB and the container
  2,747 MB. The highest share was 0.49, the reader tree's memory.
- Security read 345,179,928 bytes in 29,175 files in 33.2 s. The reader tree held 361.9 MB, the static check child
  175.8 MB for 17.7 s and the container 2,463 MB. The highest share was 0.45, the reader tree's memory.
- Quality read 345,226,833 bytes in 31,347 files in 32.9 s. The reader tree held 352.3 MB, the static check child
  327.3 MB for 7.1 s and the container 2,932 MB. The highest share was 0.438, the reader tree's memory.
- Tech Stack read 345,241,246 bytes in 28,104 files in 34.3 s. The reader tree held 359.2 MB and the container
  3,345 MB. The highest share was 0.446, the reader tree's memory.

Performance has the least memory to spare. A first run of the same reader shared the machine with another program. It
met every limit too, at 44.0 s and 393.6 MB in the reader tree.

Every kind parsed and mapped each file that it read, resolved every import and left none unresolved. The reader
binary's own peak is the highest of its processes in the three runs.

- Performance mapped 1,068,305 symbols, 40,775 imports and 161,935 source calls. The reader gave 74,560 candidates
  and the static checks kept 300. The reader binary peaked at 314.6 MB.
- Security mapped 1,070,139 symbols, 40,845 imports and 162,213 source calls. The reader gave 112,032 candidates
  and the static checks kept 2,000. The reader binary peaked at 282.4 MB.
- Quality mapped 1,064,637 symbols, 40,635 imports, 161,379 source calls and 59,211 package calls. The reader gave
  18,576 candidates and the static checks gave 2,065. The reader binary peaked at 271.2 MB.
- Tech Stack mapped 1,073,807 symbols, 40,985 imports, 162,769 source calls and 1,059,755 package calls. It takes no
  candidates. The reader binary peaked at 279.4 MB.

Quality's clone search child peaked at 211.2 MB and every snapshot child stayed under 159 MB. Two earlier runs
missed the limit and stay on record. Tech Stack's reader tree held 450.5 MB, a share of 0.56, until the reader
grouped repeated Rust package calls as it groups Python's. Quality's static check child held 403.4 MB, a share of
0.501, until its request's long lists were sent in parts. A Performance read took 43.3 of its 45 seconds until the
reader left out work whose results nothing used. The source reader's own crate, repeated to the same 345 MB, held a
share of 0.387 for Tech Stack on macOS.

For a Java and Kotlin measurement, run the same command on
`evals/inspection-findings/repositories/order-fulfillment/tree` for each of the four kinds. The tree holds its own
Gradle build files, so `upgrades` needs no temporary tree. The benchmark keeps each file's package and import lines
once and repeats the bodies below them. It finishes the last copy, because one project's imports can need another
project's files.

For a PHP measurement, run the same command on `evals/inspection-findings/repositories/recipe-marketplace/tree` for each
of the four kinds. The tree holds its own `composer.json`, so `upgrades` needs no temporary tree. The benchmark keeps
each file's opening tag, namespace and `use` lines once and repeats the code below them. It repeats a page of HTML whole
and finishes the last copy. A Blade or Twig template stays as written, and so does a PHP file that opens with code and
ends with HTML, or the reverse.

For a C# measurement, run the same command on `evals/inspection-findings/repositories/clinic-scheduling/tree` for each
of the four kinds. The tree holds its own project files, so `upgrades` needs no temporary tree. The benchmark keeps each
file's usings and its file-scoped namespace once and repeats the types below them. A namespace with a block repeats with
its types. A page and a project file stay as written, and the last copy is finished.

For a Ruby measurement, run the same command on `evals/inspection-findings/repositories/bike-rental/tree` for each of
the four kinds. The tree holds its own `Gemfile`, so `upgrades` needs no temporary tree. The benchmark repeats each Ruby
file whole, because Ruby code has no imports that a file may write only once. A `Gemfile`, a gemspec, a template and a
file with data after `__END__` stay as written, and the last copy is finished.

For every language together, run it on `evals/inspection-findings/repositories`, which holds the fixture repositories of
each language with full support. At 345 MB that tree is 60,000 to 68,000 small files, about 50% more than the PHP
tree's, and the Ruby tree is 67,000 to 82,000. Measure it after a change to the reader and after each new language, even
if each language alone has headroom.

On 2026-12-24 and 2026-12-25 two slots read the six trees at 345 MB three times for each kind. The runs used the worker
image, a fresh 8 GiB container for each kind, no network and amd64 emulation on an Apple silicon Mac that other work
also loaded. The rows of Ruby and of every language together are from the Linux reader with Ruby support, C#'s are from
the reader with C# support, and the other rows are from the reader before that. Each value is the highest of the three
runs. No run left a measurement out, and every run met every limit. One kind of the Ruby tree took more than 45 s.

```text
Tree             Kind          Files    Time  Reader tree  Reader binary  Static check child  Container  Highest share
Every language   Performance  65,462  40.8 s     323.5 MB       240.7 MB       in the worker   3,011 MB          0.453
Every language   Security     67,392  33.6 s     323.4 MB       241.4 MB    203.7 MB, 24.3 s   2,846 MB          0.402
Every language   Quality      68,068  32.5 s     313.1 MB       230.4 MB     353.8 MB, 9.8 s   3,420 MB          0.439
Every language   Tech Stack   59,940  35.2 s     334.7 MB       251.3 MB                none   3,546 MB          0.416
Rust             Performance  30,290  31.2 s     240.5 MB       158.2 MB       in the worker   2,928 MB          0.346
Rust             Security     29,175  23.8 s     237.3 MB       155.3 MB    202.6 MB, 21.6 s   2,710 MB          0.315
Rust             Quality      31,347  26.6 s     242.5 MB       160.3 MB     321.4 MB, 6.4 s   3,428 MB          0.399
Rust             Tech Stack   28,104  26.9 s     252.6 MB       172.7 MB                none   3,878 MB          0.451
Java and Kotlin  Performance  35,100  41.7 s     369.8 MB       287.6 MB       in the worker   3,720 MB          0.463
Java and Kotlin  Security     35,088  30.9 s     368.7 MB       286.8 MB    190.9 MB, 27.2 s   3,415 MB          0.458
Java and Kotlin  Quality      36,305  34.0 s     361.4 MB       280.1 MB     250.1 MB, 8.2 s   3,517 MB          0.449
Java and Kotlin  Tech Stack   32,430  31.2 s     378.3 MB       297.2 MB                none   3,214 MB          0.470
PHP              Performance  45,084  37.7 s     369.0 MB       287.1 MB       in the worker   3,115 MB          0.458
PHP              Security     44,880  27.3 s     350.4 MB       269.8 MB    177.8 MB, 22.0 s   3,161 MB          0.435
PHP              Quality      46,428  30.5 s     346.6 MB       266.7 MB     299.7 MB, 8.3 s   3,580 MB          0.431
PHP              Tech Stack   39,204  30.4 s     365.9 MB       285.2 MB                none   3,241 MB          0.454
C#               Performance  34,770  39.2 s     375.4 MB       292.5 MB       in the worker   2,786 MB          0.466
C#               Security     34,916  34.7 s     389.9 MB       307.8 MB    167.3 MB, 17.5 s   2,752 MB          0.484
C#               Quality      36,000  37.6 s     367.3 MB       284.5 MB     325.1 MB, 7.1 s   2,683 MB          0.456
C#               Tech Stack   32,994  40.8 s     378.3 MB       295.2 MB                none   3,877 MB          0.470
Ruby             Performance  67,470  46.0 s     340.4 MB       259.7 MB       in the worker   3,564 MB          0.511
Ruby             Security     79,820  44.7 s     375.9 MB       300.9 MB    193.4 MB, 30.4 s   3,060 MB          0.496
Ruby             Quality      81,740  41.7 s     338.8 MB       255.8 MB    364.8 MB, 13.3 s   3,785 MB          0.463
Ruby             Tech Stack   73,868  42.5 s     346.2 MB       263.7 MB                none   4,073 MB          0.474
```

The goal for the time is 45 s, half of what production allows a read, and up to 50 s is accepted while other work loads
the Mac. The reader tree and the static check child have to stay below 402.7 MB each and the container below 4,295 MB.
Quality's clone search child peaked at 257.4 MB for at most 12.9 s, and every snapshot child stayed under 185 MB.

**Ruby's Performance read took 46.0 s, over the goal.** The Ruby tree has the most files, symbols and source calls. The
time counts from the start of a slot's reader until its result arrives. The first slot took 35.9 s. The second one took
about ten seconds more, because it waits while the worker reads the first slot's result and hides the secrets in its
files.

Each read parsed and mapped every file and did the work below. "Kept" counts the candidates that the static checks kept.
For Tech Stack it counts the npm, Go, Python and NuGet packages that the build files declare. The version of a crate, of
a Composer package and of a gem needs `Cargo.lock`, `composer.lock` or `Gemfile.lock`, which the benchmark leaves out,
and a Java or Kotlin package's needs Maven Central. The unresolved imports are packages that two of the fixtures import
and declare nowhere.

```text
Tree             Kind               Bytes    Symbols  Imports  Unresolved  Source calls  Package calls  Candidates   Kept
Every language   Performance  345,897,800  1,278,568   75,970         710       348,610              0     134,900    600
Every language   Security     346,630,752  1,317,456   77,616         720       369,792              0      73,872  2,288
Every language   Quality      345,245,901  1,308,307   77,077         715       367,224         22,594      13,728  2,159
Every language   Tech Stack   345,268,460  1,332,592   77,848         740       363,340      1,049,616           0  7,844
Rust             Performance  345,246,585  1,068,305   40,775           0       161,935              0      74,560    300
Rust             Security     345,179,928  1,070,139   40,845           0       162,213              0     112,032  2,000
Rust             Quality      345,226,833  1,064,637   40,635           0       161,379         59,211      18,576  2,065
Rust             Tech Stack   345,241,246  1,073,807   40,985           0       162,769      1,059,755           0      0
Java and Kotlin  Performance  345,435,246  1,594,944   52,568           0       577,984              0      93,952    400
Java and Kotlin  Security     345,418,656  1,607,168   53,456           0       610,816              0      99,072  2,000
Java and Kotlin  Quality      345,203,695  1,600,160   53,195           0       608,224              0      21,920  1,139
Java and Kotlin  Tech Stack   345,153,900  1,601,760   52,820           0       580,384        575,280           0      0
PHP              Performance  345,023,432  1,442,688   60,996           0       282,880              0     185,640    400
PHP              Security     345,247,760  1,464,320   58,960           0       295,680              0      57,200  2,000
PHP              Quality      345,003,840  1,457,664   58,692           0       294,336              0      14,016  1,158
PHP              Tech Stack   345,335,562  1,454,112   54,351           0       285,120        948,024           0      0
C#               Performance  345,396,640  1,182,180   56,730           0        78,080              0      97,600    500
C#               Security     345,108,540  1,185,940   55,986           0        77,056              0      39,130  2,000
C#               Quality      345,265,200  1,182,000   55,800           0        76,800              0       9,600  1,164
C#               Tech Stack   345,276,711  1,184,118   56,212           0        78,208        994,097           0  3,055
Ruby             Performance  345,090,366  1,610,976  105,876           0       665,358              0     225,246    400
Ruby             Security     345,242,376  1,925,504  127,712           0       826,444              0      79,820  2,000
Ruby             Quality      345,111,160  1,912,960  126,880           0       821,060              0      19,520  1,159
Ruby             Tech Stack   345,217,716  1,943,104  127,704           0       802,532      2,386,312           0      0
```

These earlier runs missed a limit and stay on record.

- Performance's reader tree held 416.2 MB, a share of 0.517, until each map entry took fewer bytes in the reader.
- Quality's static check child held 406.4 MB, a share of 0.505, until its request left out the symbols of Java and
  Kotlin files of at most 400 lines, which no Quality check reads.
- The same child then held 403.4 MB in one run of three, a share of 0.501, until the long lists of its request arrived
  in messages of 256 items. That gave 388.1 MB. Its dependency check then skipped the files that import no package,
  which gave at most 300.6 MB.
- Performance took 45.6 s, a share of 0.507, until the reader found a package's folders by name and stopped walking
  Java and Kotlin files for job submissions that it can never read there.
- Tech Stack stopped with the reason `memory`, because its result text was longer than its source. The reader now
  groups repeated package uses, and a result may be four times as long as its source up to 345,000,000 bytes.
- With every language together, Performance's reader tree held 419.4 MB, a share of 0.521. The reader then compiled one
  TypeScript check's pattern for 27.6 MB less, shared the texts of its candidates and dropped what only Rust and Go
  files need.
- On the same tree Quality's static check child held 461.0 MB, a share of 0.573, until all files shared one empty list
  and the garbage of each step was collected before the next one.
- With PHP in that tree and mimalloc for the whole reader, Performance's reader tree held 429.7 MB, a share of 0.534.
  So only the parser takes its memory from mimalloc.
- For C#, Tech Stack's reader tree held 407.2 MB, a share of 0.506, until the reader's lists took only the room that
  they need and its link step ran on a thread of its own.
- Performance took 45.1 s to 47.0 s for C# in five runs and 55.7 s for every language together, and Tech Stack took 48.2
  s for every language together, while other programs also loaded the Mac. The second slot waits while the first one
  hides the secrets in its files from the model. That search looks for the name of a secret first.
- Ruby's first reader missed limits in each of its 12 runs. The reader tree held up to 485.1 MB for Performance, 607.1
  MB for Security, 476.8 MB for Quality and 513.0 MB for Tech Stack, and the first two and Tech Stack took 51.7 s, 53.6
  s and 56.8 s. Smaller lists in the link step gave 414.4 to 440.4 MB. The reader now packs each finished PHP, Ruby, C#,
  Java and Kotlin file into one short run of bytes, and links PHP and Ruby files on two threads. That gave 338.8 to
  375.9 MB and at most 46.0 s.
- With that reader the container held 5,519 MB for Tech Stack, until the worker joined 2.4 million uses of gems to their
  declarations with no new list for each use.
- The container then held 4,861 MB for Quality, until the worker collected the garbage of the check child's request
  before it sent the request. That gave 3,785 MB.

The other languages lost nothing. The reader with C#, Vue and Svelte and the one with Ruby gave the same result for this
repository's 11,376 committed text files of up to 1 MB in every kind, and for 345 MB of PHP code for Performance and
Tech Stack. In PHP a query text that grows in a branch gives a `rawQuery` line now. At 345 MB of this repository's
files both took about 22 s on macOS, and the reader binary's peak was 165 MB and 153 MB.

The next Inspection compares against the read evidence, which is packed and encrypted. For the 345 MB Java and Kotlin
tree it took 36.1 MB for Performance, 36.3 MB for Security, 36.3 MB for Quality and 35.6 MB for Tech Stack. It stored no
source call, because every call in the tree names the file that declares its method or function. The PHP tree took 29.4
to 30.5 MB with at most 1,782 stored calls, which go through a Laravel facade. The C# tree took 26.2 to 26.5 MB and
stored no call. The Ruby tree took 36.4 to 43.3 MB and stored no call. It holds 1.6 to 1.9 million symbols, the most of
all. With every language together it took 32.6 to 33.5 MB with at most 1,480 stored calls. This repository's TypeScript
at the same size took 27.8 MB with 7,624 stored calls. The Java and Kotlin source of React Native, Expo and their
community modules, 11,493,526 bytes in 3,026 files, took 1.4 MB, which is 42 MB for 345 MB. Composer's own PHP code,
2,418,402 bytes in 614 files, took 0.22 MB, which is 32 MB for 345 MB. Symbols take the most space: Java and Kotlin hold
more than twice as many bytes of symbols as TypeScript of the same size.

A read that fails is split until only the files that fail alone are left. One Performance slot read the C# tree in the
same container, once with one file that fails at once in every batch that holds it:

```text
Read                                       Files     Time  Reader tree  Candidates  Container
The whole tree, nothing fails             34,770   36.8 s     375.4 MB      97,600   646.7 MB
One half of it as a batch                 17,385   19.3 s     289.5 MB      48,800   495.0 MB
The split with the failing file           34,770  103.6 s     371.0 MB      97,600   813.1 MB
  its last read of the other files        34,769   34.2 s     371.0 MB      97,600          -
  a batch of 243 files or fewer                -    2.9 s     218.0 MB           -          -
```

Only the failing file stays unread. A file that fails late adds the time of each batch that holds it, and a split ends
once its failed reads have taken an hour (`MAXIMUM_FAILED_READ_MS`).

The scheduled sweep estimates a selection of up to 50 MB in its own job, which has one CPU and 1 GB. At 50 MB the reader
took 5.7 to 6.8 s and 240 to 274 MB with 18 CPUs, and 11.1 to 14.0 s and 241 to 270 MB with one. Its limits there are
45 s and 512 MiB.

An ordinary run stops after the static candidates. It runs no eval, model call, enrichment or database write.

Three fresh Performance runs on macOS arm64 with Bun 1.4.4 at `43a12527` plus this change took 3, 1 and 1 ms to prepare the local fixture and 13, 10 and 9 ms to read it.
Peaks were 25,133,056, 24,707,072 and 24,576,000 bytes. All three returned 9 files, 21 symbols, 7 resolved references, 1 unresolved reference and 8 candidates. The static checks took 1 ms each.
With `--runs 3` the same 3,140 bytes, 9 files and 89 lines gave a median of 11 ms and 25,001,984 peak bytes. The default scaled run completed 25,000,007 bytes, using 448,839,680 peak bytes in 568 ms. The next step stopped at 50,000,413 input bytes, 839,942,144 peak bytes and 1,024 ms. A time or memory limit is sampled, so an observed peak can be higher than the limit.
These readings are a comparison point on this machine. Repeat them before drawing a performance conclusion.

## Brews News recaps

Home and Café reads keep the `updates_recap_requested` event, API request count, duration, sampled query spans and
operation logs. Reusing a dated recap adds no model call or model trace. A budget denial is an expected outcome.
If checking an earlier recap's sources fails, report the error under `updates` and omit the recap. Keep the text,
titles, cursor and source digest out of event properties, spans and logs.

## Topic Post code blocks

Web and mobile color examples locally. Reading a post keeps the existing page visit and server read.
If the mobile highlighter fails to load, the reader keeps the plain code. Highlighting adds no PostHog event,
trace, log or measurement. The code, detected language and tokens stay on the device.

## Mobile reading and conversation controls

Chat code highlighting, count feedback and loading motion are local. Copy and Share use the existing native
controls and report failures through `showClientError`. They do not count as Fix Prompt exports. Never include
code, clipboard contents, names or message text in analytics, logs or traces.

Opening details reuses the room list. A page link keeps its destination visit. Choosing a room keeps the existing
mention acknowledgment and message reads, including earlier pages. A failed page offers retry. Team leaders use
the existing addable Topics read, attach action and New Topic flow. A failed list read keeps retry available.
These paths retain existing server measurements and traces without additional PostHog events. Spacing and keyboard dismissal are local and record no input.

Activity and admin table page reads use the existing request spans, database query counters and error reporting.
Pagination sends no additional PostHog event. A failed admin page read retains the displayed rows for retry.

Menu counts and long-press details use the existing badge poll and keep the last confirmed counts on a failed read.
They add no request, event, trace, log or measurement. A row keeps its destination's screen visit. Sign up from the
mobile menu uses the existing `visit_cta_clicked` event with `cta=menu`. Keep update details out of analytics.

Each Activity row counts its pending invitation from the table response. Showing the count and its details
adds no request, event, trace, log or measurement. Topic visits and invitation responses keep their existing telemetry.
A confirmed answer or expired invitation clears its own count before the refresh. Failed writes keep the count for retry.

## Coverage inventory

This is one table for the feature author and reviewer. Its first four groups come from `apps/web/src/routes`, `apps/mobile/app`, the Hono registrations and `apps/api/mcp`. Cross-checking those sources gives 30 TanStack route files, 28 production Expo screens, 179 explicit POST/PUT/PATCH/DELETE registrations and 53 tool names. Auth dispatch, state-changing GETs, Hono HTML, 30 Starlight pages, deliveries and jobs appear separately. Count each concrete pattern in a grouped row. Ignore layouts, redirects without rendering, dev Storybook, test helpers, polls as a user action and static file variants. An automatic read inherits API measurements but never fakes a product view.

**PostHog key.** `=` keeps an existing signal. `~` extends a known signal or closes a missing adapter. `+` adds one. Several names in a row are conditional on the action or outcome. Template targets expand over the existing social contract unions. Keep legacy wire spellings. All web views include page leave and vitals. A row that also lists an action fires that signal only on the action. Both means each platform that offers the action. MCP tools retain their wrapper and emit any applicable additional product event once. For every Temporal row, `workflow_finished` counts the terminal logical workflow by kind and outcome. Keep this separate from domain events and execution metrics. Repeated appearances of one event in page, action, API or tool rows describe the same emission when the trigger is the same. Registration checks expand grouped entries. Action tests separately exercise trigger and outcome.

**Sentry key.** Each named profile includes sanitized unexpected errors, operation counts by outcome and elapsed milliseconds where the operation is instrumented. The last column names additional measurements or approved dimensions. A label such as version, method, role, position, action or kind means a validated short identifier, enum or count.

- **Web** adds browser errors and sampled route and action traces. **Mobile** keeps Expo crash, navigation and display coverage and adds action detail. **Both** combines those profiles. No client Logs. Server-backed actions also have the API profile.
- **API** keeps route errors and sampled request, query and stage spans and adds structured Logs. **Tool** adds named MCP spans and bounded outcomes to API. **Delivery** adds acceptance, failure and retry spans and Logs. **Asset** keeps server trace exclusions and adds safe error logs and counters.
- **Workflow** adds independent roots, the listed stage spans, attempt metrics, errors and worker Logs. **Cron** keeps existing check-ins and adds job traces and Logs. **New cron** adds check-ins as well. **Stage** includes errors, spans and Logs under the enclosing job. Job times use UTC.

| Page, action or operation | PostHog | Sentry errors, traces and logs | Measures and dimensions beyond defaults |
| --- | --- | --- | --- |
| Web `/` · Mobile `/` | =`$pageview` =`$screen` =`home_view` =`home_card_open` | Both | navigation, display |
| Web `/topics` · Mobile `/topics` | =`$pageview` =`$screen` +`visit_topic_section_selected` | Both | navigation, display |
| Web `/search` · Mobile `/search` | =`$pageview` =`$screen` +`visit_search_result_opened` | Both | navigation, display |
| Web `/plans` · Mobile `/plans` | =`$pageview` =`$screen` =`visit_cta_clicked` | Both | navigation, display |
| Web `/account` · Mobile `/account` | =`$pageview` =`$screen` +`visit_account_section_opened` | Both | navigation, display |
| Web `/activity` · Mobile `/activity` | =`$pageview` =`$screen` +`visit_activity_opened` | Both | navigation, display |
| Web `/teams` · Mobile `/teams` | =`$pageview` =`$screen` +`visit_team_section_selected` | Both | navigation, display |
| Web `/teams/specials` · Mobile `/teams/specials` | =`$pageview` =`$screen` ~`social_dashboard_view` | Both | navigation, display |
| Web `/teams/:teamId` · Mobile `/teams/:teamId` | =`$pageview` =`$screen` +`visit_team_section_selected` | Both | navigation, display |
| Web `/teams/:teamId/specials` · Mobile `/teams/:teamId/specials` | =`$pageview` =`$screen` ~`social_dashboard_view` | Both | navigation, display |
| Web `/profiles/:userId` · Mobile `/profiles/:userId` | =`$pageview` =`$screen` +`visit_profile_section_selected` | Both | navigation, display |
| Web `/profiles/:userId/specials/topics` · Mobile `/profiles/:userId/specials/topics` | =`$pageview` =`$screen` ~`social_dashboard_view` | Both | navigation, display |
| Web `/profiles/:userId/specials/podcasts` · Mobile `/profiles/:userId/specials/podcasts` | =`$pageview` =`$screen` ~`social_dashboard_view` | Both | navigation, display |
| Web `/specials` · Mobile `/specials` | =`$pageview` =`$screen` +`visit_platform_dashboard_viewed` | Both | navigation, display |
| Web `/specials/day` · Mobile `/specials/day` | =`$pageview` =`$screen` +`visit_platform_dashboard_viewed` | Both | navigation, display |
| Web `/calendar` · Mobile `/calendar` | =`$pageview` =`$screen` | Both | navigation, display |
| Scan Calendar • the schedule card's film button | =`visit_episode_video_dialog_opened` with surface `calendar` | Both | none |
| Finding • the film button of its package's Skill | =`visit_episode_video_dialog_opened` with surface `finding-info` | Both | none |
| Web `/topics/:topicId` and `/topics/:topicId/:topicSlug` · Mobile `/topics/:topicId` | =`$pageview` =`$screen` =`visit_topic_viewed` | Both | navigation, display |
| Web `/topics/:topicId/:topicSlug/episodes/:season/:episodeNumber` · Mobile `/topics/:topicId/episodes/:season/:episodeNumber` | =`$pageview` =`$screen` =`visit_episode_played` | Both | navigation, display |
| Web `/topics/:topicId/:topicSlug/posts/:topicPostId` and `/topics/:topicId/:topicSlug/posts/:topicPostId/:postSlug` · Mobile `/topics/:topicId/posts/:topicPostId` | =`$pageview` =`$screen` +`visit_topic_post_editor_opened` | Both | navigation, display |
| Web `/invite/:token` · Mobile `/invite/:token` | =`$pageview` =`$screen` +`visit_invite_opened` | Both | navigation, display |
| Web `/login` · Mobile `/sign-in` | =`$pageview` =`$screen` +`visit_sign_in_method_selected` | Both | navigation, display |
| Web `/signup` · Mobile `/sign-up` | =`$pageview` =`$screen` +`visit_sign_up_method_selected` | Both | navigation, display |
| Web `/reset-password` | =`$pageview` | Web | navigation |
| Web `/privacy` | =`$pageview` | Web | navigation |
| Web `/terms` | =`$pageview` | Web | navigation |
| Web `/trust` | =`$pageview` | Web | navigation |
| Web `/admin` | =`$pageview` +`visit_admin_section_opened` | Web | navigation |
| Web `/mcp/consent` | =`$pageview` +`visit_consent_choice` | Web | navigation |
| Web `/embed/topics/:topicId` | =`$pageview` +`topic_widget_rendered` +`visit_topic_widget_subscribe_clicked` | API only, no browser Sentry | public host, request ms |
| Mobile `/settings` | =`$screen` +`visit_account_section_opened` | Mobile | navigation |
| Mobile `/open-web` | =`$screen` +`visit_web_link_opened` | Mobile | navigation |
| Mobile `/chat` | =`$screen` +`visit_chat_opened` | Mobile | navigation |
| Mobile `/teams/:teamId/chat` | =`$screen` +`visit_chat_opened` | Mobile | navigation |
| Mobile `/topics/:topicId/chat` | =`$screen` +`visit_chat_opened` | Mobile | navigation |
| Mobile `/teams/:teamId/notes/:noteId` | =`$screen` +`visit_note_opened` | Mobile | navigation |
| Mobile `/topics/:topicId/notes/:noteId` | =`$screen` +`visit_note_opened` | Mobile | navigation |
| Navigation • unmatched route or error boundary on either client | +`visit_navigation_failed` | Both | route kind, reason |
| Home, Topic, Team, profile • section, filter, sort, related link, next page | +`visit_list_action` | Both | list kind, action, page, count |
| Search • no query text, deliberate submit or settled query, result and pagination | +`visit_search_run` +`visit_search_result_opened` | Both | result count, kind, rank, ready ms |
| Skills • make one from a Finding, choose, assign or clear Package, filter the calendar, copy, open source or folder, retire | +`visit_skill_action` | Both | action only, retirement on web |
| Skill, Releases, Inspection • open the docs page about Inspections under the name | +`visit_explainer_opened` | Both | topic kind |
| Offer of an Inspection • its page opens | +`visit_topic_transfer_viewed` | Web | who reads it |
| Topic and Team • new, edit, schedule, invite, accept, cancel, save, delete confirmation | +`visit_editor_action` | Both | entity, action, outcome |
| Topic • Source, attachment, AI Agent, import, setup instructions, sender summary, entry, annotation | +`visit_source_action` | Both | kind, action, count |
| Account settings • email, notification preference and terms | +`visit_account_section_opened` +`notifications_email_changed` +`terms_accepted` | Both and API | setting kind, enabled |
| User blocks • direct or alongside a report, undo | +`user_blocked` +`user_unblocked` | API and Tool | accepted change |
| Push notifications • preferences, delivery and opens | +`visit_push_enabled` +`visit_push_disabled` +`visit_push_opened` | Mobile and Delivery | kind, accepted and failed counts |
| Account • Add to AI setup, copy, open provider, connect, key controls | +`visit_ai_agent_action` | Both | provider kind, action |
| Account • sign-in failure, verification and reset flow | +`visit_auth_action` | Both | method, step, outcome |
| Topic • Inspection creation and repeat estimates shown | +`visit_inspection_estimate_shown` | Both | kind, mode, ready ms |
| Inspection • report shown in dialog, sheet or info, subject/filter/order change | +`visit_inspection_report_card_viewed` +`visit_inspection_filter_changed` | Both | kind, subject, action |
| Inspection • Follow a public Skill from the report card | +`visit_inspection_skill_opened` | Both | inspection kind only |
| Inspection • Inspection log, Inspection Finding detail, Binder and Repository Memory opened | +`visit_inspection_detail_opened` | Both | detail kind, count |
| Inspection • Fix Prompt shown, copy single, Rule, Sweep or export, download or share the export | +`visit_fix_prompt_opened` +`visit_fix_prompt_copied` +`visit_fix_prompt_exported` | Both | format, part, action, fix group count |
| Inspection • README copy and attributed Topic arrival | +`visit_inspection_badge_copied` +`visit_inspection_badge_clicked` | Both | format, kind |
| Topic Widget • copy selected snippet | +`visit_topic_widget_copied` | Both | format |
| Widget • in-frame Finding, title and player links | ~`visit_finding_clicked` +`visit_topic_widget_link_clicked` | Web | link kind |
| Topic • Journal and Scan history opened | +`visit_journal_opened` +`visit_scan_history_opened` | Both | kind, page, count |
| Topic tag picker • open and retry | Existing request traces for `/api/topic-feed/tags` and `read_topic_tags` | Both, MCP | Duration, response bytes and failed reads. Keep selected tags out of events. |
| Scan • X search reset | Ingest and `scan-x-retry` traces, Scan queue wait and source results | Worker | Record Scan and Topic IDs, duration and cost. Report a lost retry on the workflow. Do not log credentials. |
| Manual Scan • metered overage | `scan_requested` and closing activity outcomes | API, worker | Scan ID, attempt, duration and final error. Keep billing identifiers out of events. |
| Finding • changed rating or clear and queued vector refresh | `finding_rated`, `finding_rating_cleared` | API, worker | rating, database errors by Topic ID, sweep stage for retries. Bookmark continuation uses route timing only. |
| Finding • open, dismiss, rating note, bookmark and read selection | =`visit_finding_clicked` +`visit_finding_action` | Both | kind, action, public host |
| Podcast Episode • play, complete, switch format, subscribe dialog and chapters | =`visit_episode_played` =`visit_episode_completed` =`visit_episode_format_switched` =`visit_podcast_subscribe_clicked` +`visit_episode_control` | Both | format, action, startup ms, played ms |
| Topic Video • section, dialog, seek, captions, fullscreen and playback error | =`visit_episode_video_section_toggled` =`visit_episode_video_dialog_opened` +`visit_episode_control` | Both | origin, action, stall count and ms |
| Tutorial video • first play | =`visit_video_played` | Both | video and opener kinds |
| Topic Post • edit, link mode, preview, publish and discussion playback | +`visit_topic_post_editor_opened` +`visit_topic_post_action` ~`social_topic_post_discussion_play` +`visit_topic_post_discussion_completed` | Both | kind, action, played ms |
| Chat • private, new Topic, chat room, voice and Topic Post, proposal choice | +`visit_chat_opened` +`visit_chat_action` =`chat_suggested_reply_shown` =`chat_suggested_reply_accepted` | Both | kind, method, first reply ms |
| Notes • list, detail, sharing, comment thread and sync conflict | +`visit_note_opened` +`visit_note_action` | Both | visibility, action, reason |
| Comments, Reactions, mentions and reports | =`social_{target}_hot_takes_view` =`social_mention_badge_open` +`visit_social_action` | Both | target, action, count |
| News • open list, window and page | =`social_news_window_change` =`social_news_page_open` | Both | window, page, result count |
| Recent updates video • open player, first playback, final ended | +`visit_recent_updates_video_opened` +`visit_recent_updates_video_played` +`visit_recent_updates_video_completed` | Both | window, clip count, startup and played ms |
| Subject Dashboards • selections and sharing | ~`social_dashboard_item_kind_change` ~`social_dashboard_format_change` ~`social_dashboard_range_change` ~`social_dashboard_share` | Both | Dashboard kind, selection |
| Site-wide Specials (Platform Dashboard) • day or week, change chart and open ranked entry | +`visit_platform_dashboard_selection_changed` +`visit_platform_dashboard_result_opened` | Both | window, chart kind, rank |
| Share menus • Topic, Team, profile, Podcast Episode, Topic Video, Dashboard, Topic Post, invite and widget | ~`visit_share_clicked` +`visit_share_row_selected` | Both | kind, row, outcome |
| Admin • Inspection week details, counts, reports, model settings and controls | +`visit_admin_action` | Web | section, action, ready ms |
| Email links • invite, verification, reset, Topic, unsubscribe and notifications landing | +`visit_email_link_opened` | Both | link kind |
| Web • /blog, /blog/:slug, /releases (including Older releases), /releases/:tag, /api/unsubscribe landing | +`$pageview` +`$pageleave` | Web | navigation ms, vitals |
| Web • /docs missing page | +`$pageview` +`$pageleave` | Web | navigation ms, vitals |
| Docs • `/docs/account/` `add-to-ai`, `carls-calendar`, `notifications`, `plans-and-limits`, `reporting-and-blocking`, `specials` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| Docs • `/docs/feed/` `chat`, `coffee-break`, `editing-a-topic-in-chat`, `hot-takes`, `making-a-topic-in-chat`, `open-mic`, `reading-your-feed`, `searching`, `tasting-notes` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| Docs • `/docs/` `get-the-app`, `index`, `quickstart` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| Docs • `/docs/inspections/` `costs-models-and-schedule`, `issues-and-fix-prompts`, `languages`, `private-repositories`, `report-card-and-readme-badge`, `take-over-an-inspection`, `what-carl-checks` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| Docs • `/docs/teams/` `group-chat`, `teaming-up` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| Docs • `/docs/topics/` `adding-sources`, `attachments`, `brew-diary`, `email-carl`, `health-code-inspections`, `personal-sources`, `security-faq`, `send-ai-chats-to-carlnotes`, `skills`, `topic-and-podcast-visions`, `topic-widget`, `writing-a-prompt` | +`$pageview` +`$pageleave` | Web | navigation, vitals |
| `DELETE /api/admin/fix-prompt-model-recommendations/:id` · `POST /api/admin/fix-prompt-model-recommendations` · `PUT /api/admin/fix-prompt-model-recommendations/:id` | +`fix_prompt_recommendation_changed` | API | operation |
| `GET /api/admin/console` • Skills | Existing request timing and errors. Retry keeps the last page. No package details or cursors in events. | API, web | admin only |
| `POST /api/admin/skill-entries/:id/retire` | +`skill_entry_retired` | API | success after transaction |
| `POST /api/admin/inspection-models` | +`inspection_models_changed` | API | kind |
| `POST /api/admin/mobile-minimum-versions/:platform` | +`minimum_app_version_changed` | API | platform |
| `POST /api/admin/reports/:id/resolve` | +`report_resolved` | API | kind |
| `POST /api/admin/spend-control-settings` | +`spend_controls_changed` | API | field count |
| `POST /api/admin/users/:id/budget` | +`user_budget_changed` | API | operation |
| `POST /api/admin/users/:id/plan` | +`admin_plan_changed` | API | plan |
| `POST /api/admin/users/:id/role` | +`user_role_changed` | API | role |
| `DELETE /api/admin/users/:id/block` · `POST /api/admin/users/:id/block` | +`admin_block_changed` | API | enabled |
| `POST /api/signup-gate` · `POST /api/signup-gate/app` · `POST /api/signup-gate/app-challenge` | +`signup_gate_checked` =`signup_gate_rejected` | API | kind, outcome |
| `POST /api/avatars/decode-failures` | +`avatar_decode_failed` | API | count |
| `POST /api/avatars` · `POST /api/teams/:id/avatar` | +`avatar_changed` | API | kind, operation |
| `POST /api/billing/checkout` · `POST /api/billing/store/checkout` | =`checkout_started` | API | plan, interval |
| `POST /api/billing/portal` | +`billing_portal_opened` | API | outcome |
| `POST /api/billing/store/sync` | +`store_synced` ~`subscription_started` ~`plan_changed` ~`subscription_canceled` | API | provider |
| `POST /api/webhooks/revenuecat` · `POST /api/webhooks/stripe` | +`billing_webhook_processed` =`subscription_started` =`plan_changed` =`subscription_canceled` | API | provider, outcome |
| `PUT /api/billing/repositories` | +`billing_repositories_changed` | API | count |
| `DELETE /api/chat-attachments/:id` | +`chat_attachment_deleted` | API | kind |
| `DELETE /api/chat/new-topic` · `DELETE /api/teams/:id/chat` · `DELETE /api/topics/:id/chat` | +`chat_cleared` | API | chat kind |
| `POST /api/chat/new-topic` · `POST /api/teams/:id/chat` · `POST /api/topics/:id/chat` | ~`chat_turn_sent` =`chat_budget_reached` =`social_topic_post_chat` +`chat_attachment_added` | API | chat kind, first token ms |
| `POST /api/chat/public-topic-speech` · `POST /api/chat/speech` | +`chat_speech_requested` | API | kind, first audio ms |
| `DELETE /api/teams/:id/room/attachments/:attachmentId` · `DELETE /api/topics/:id/room/attachments/:attachmentId` | +`room_attachment_deleted` | API | room kind |
| `DELETE /api/teams/:id/room/messages` · `DELETE /api/topics/:id/rooms/:teamId/messages` | +`room_cleared` | API | room kind |
| `DELETE /api/teams/:id/room/messages/:messageId` · `DELETE /api/topics/:id/room/messages/:messageId` | +`room_message_deleted` | API | room kind |
| `POST /api/teams/:id/room/mentions-seen` · `POST /api/topics/:id/rooms/:teamId/mentions-seen` | +`room_mentions_seen` | API | room kind |
| `POST /api/teams/:id/room` · `POST /api/topics/:id/rooms/:teamId` | =`room_message_sent` +`room_attachment_added` | API | room kind, count |
| `POST /api/chat/spoken-events` | =`spoken_question_sent` =`spoken_answer_played` | API | recording, transcription, first audio ms |
| `POST /api/chat/transcription` | +`voice_transcribed` | API | duration ms |
| `POST /api/profiles/:userId/view` | +`profile_view_counted` | API | caller kind |
| `POST /api/teams/:id/view` | +`team_view_counted` | API | caller kind |
| `POST /api/topicPosts/:id/link-click` | +`topic_post_link_clicked` | API | caller kind |
| `POST /api/topicPosts/:id/view` | +`topic_post_viewed` | API | caller kind, kind |
| `POST /api/topics/:id/view` | +`topic_view_counted` | API | caller kind |
| `PATCH /api/home-order` | +`home_order_changed` | API | section, applied count |
| `PATCH /api/topics/:id/home-order` | +`topic_home_order_changed` | API | position |
| `POST /api/github-app/connect` | +`github_app_connection_started` | API | outcome |
| `POST /api/webhooks/github-app` | +`github_app_webhook_processed` | API | kind, count after the delivery commits. The sweep reports failed access checks and notices under `inspection` with a Topic id. Web and mobile reuse Connect GitHub and Check again. No repository names or paths enter events. |
| `POST /api/inspection-provider` | +`inspection_provider_changed` | API | operation |
| `POST /api/topics/:id/inspection-findings/:findingId/dismiss` | +`inspection_finding_dismissed` | API | kind, reason |
| `POST /api/topics/:id/inspection-findings/:findingId/mark-fixed` | +`inspection_finding_marked_fixed` | API | kind |
| `POST /api/topics/:id/inspection-findings/:findingId/rating` | +`inspection_finding_rated` | API | kind, rating |
| `POST /api/topics/:id/inspection-findings/:findingId/restore` | +`inspection_finding_restored` | API | kind |
| `POST /api/topics/:id/repository/check` | +`inspection_repository_checked` | API | pause reason |
| `POST /api/topics/:id/repository/estimate` | +`inspection_estimate_prepared` | API | owner draft, price only |
| `PUT /api/topics/:id/repository/module-paths` | +`inspection_modules_changed` | API | saved workspaces, model or both |
| `POST /api/inspection-topics` | ~`topic_created` +`inspection_requested` | API | kind, creation |
| `POST /api/inspection-topics/preview` | +`inspection_repository_checked` +`inspection_estimate_prepared` | API | kind, mode, outcome |
| `POST /api/topics/:id/inspections` | +`inspection_requested` | API | kind, manual |
| `POST /api/topics/:id/inspections/estimate` | +`inspection_estimate_prepared` | API | kind, mode |
| `POST /api/topics/:id/inspections/stop` | +`inspection_stop_requested` | API | stopped or idle |
| `POST /api/invite/:token` · `POST /api/invites/:id/accept` | =`invite_accepted` =`topic_subscribed` | API | kind, page kind |
| `POST /api/teams/:id/invites` · `POST /api/topics/:id/invites` · `POST /api/teams/:id/invites/user` · `POST /api/topics/:id/invites/user` | ~`invite_created` ~`invite_reused` | API | source, page kind |
| `POST /api/invites/:id/decline` | =`invite_declined` | API | page kind |
| `POST /api/recent-updates-video` | +`recent_updates_video_requested` | API | clip count |
| `POST /api/recent-updates-video/media/:id/played` | +`recent_updates_video_part_played` | API | part kind |
| `POST /api/scan-calendar/feed/reset` | +`scan_calendar_feed_reset` | API | none |
| `POST /api/scan-calendar/status` | Read-only status poll, no action event | API | none |
| `DELETE /api/notes/:id/comments/:commentId` | +`note_comment_deleted` | API | count |
| `POST /api/notes/:id/comments` | =`note_comment_added` | API | count |
| `DELETE /api/notes/:id` | +`note_deleted` | API | visibility |
| `PATCH /api/notes/:id` | +`note_updated` | API | field count |
| `POST /api/notes/:id/read` | +`note_read` | API | version |
| `POST /api/teams/:id/notes` · `POST /api/topics/:id/notes` | =`note_created` | API | page kind |
| `PUT /api/notes/:id/body` | +`note_body_saved` | API | version, outcome |
| `DELETE /api/personal-sources/ai-agents/connections/:aiAgentId` | =`ai_agent_disconnected` | API | count |
| `DELETE /api/personal-sources/ai-agents/keys/:keyId` | =`ai_agent_api_key_revoked` | API | count |
| `POST /api/personal-sources/ai-agents/keys` | =`ai_agent_api_key_created` | API | count |
| `POST /api/personal-sources/ai-agents/nudge` | =`personal_sources_nudge_dismissed` | API | count |
| `POST /api/topics/:id/personal-sources/imports` | =`personal_source_entry_received` +`personal_sources_imported` | API | entry count |
| `POST /api/webhooks/resend/inbound` | +`personal_sources_email_received` | API | outcome |
| `DELETE /api/topics/:id/personal-sources/entries/:entryId` | =`personal_source_entry_deleted` | API | origin |
| `DELETE /api/topics/:id/personal-sources/sources/:sourceId` | =`source_removed` | API | kind |
| `POST /api/topics/:id/personal-sources/ai-agents` | =`source_added` | API | kind |
| `POST /api/personal-sources/sends` | =`personal_source_entry_received` =`personal_sources_send_rejected` =`personal_sources_quota_reached` | API | reason, count |
| `PATCH /api/podcast-episodes/:id/home-order` | +`episode_home_order_changed` | API | position |
| `POST /api/episodes/:id/image` · `POST /api/episodes/:id/video/image` · `POST /api/topics/:id/image` | =`topic_image_upload` | API | target kind |
| `POST /api/episodes/:id/image/regenerate` · `POST /api/episodes/:id/video/image/regenerate` · `POST /api/topics/:id/image/regenerate` | +`topic_image_render_requested` | API | target kind |
| `DELETE /api/episodes/:id` | +`episode_removed` | API | kind |
| `PATCH /api/episodes/:id` | +`episode_updated` | API | field count |
| `POST /api/episodes/:id/chapters/:position/rating` | +`episode_chapter_rated` | API | rating |
| `POST /api/episodes/:id/listen` | ~`episode_played` ~`episode_completed` | API | format, played ms |
| `PUT /api/topics/:id/podcast` | =`podcast_toggled` | API | enabled |
| `POST /api/topics/:id/podcast-feed/reset` | =`podcast_feed_reset` | API | count |
| `PATCH /api/podcast-episodes/:id/video/home-order` | =`episode_video_home_order_change` | API | position |
| `PATCH /api/podcast-episodes/:id/profile-order` · `PATCH /api/podcast-episodes/:id/video/profile-order` · `PATCH /api/profile-order` · `PATCH /api/topic-posts/:id/profile-order` · `PATCH /api/topics/:id/profile-order` | ~`social_profile_order_change` | API | kind, position |
| `DELETE /api/push-devices` | +`push_device_unregistered` | API | platform |
| `POST /api/push-devices` | +`push_device_registered` | API | platform |
| `POST /api/users/me/push-preferences` | +`push_preferences_changed` | API | kind, enabled |
| `POST /api/webhooks/github` | +`release_webhook_processed` | API | outcome |
| `DELETE /api/flag-content` | +`content_flag_removed` | API | kind |
| `POST /api/flag-content` | +`user_blocked` =`content_flagged` =`social_{subject}_flag` | API | kind |
| `POST /api/comment-mentions/seen` | =`social_mention_seen` | API | count |
| `DELETE /api/comments/:id` | =`social_hot_take_delete` | API | kind |
| `PATCH /api/comments/:id` | +`social_comment_edited` | API | kind |
| `POST /api/comments` | =`social_{target}_hot_take` | API | kind |
| `PUT /api/comments/:id/share` | =`social_hot_take_share` | API | enabled |
| `PUT /api/reactions` | =`social_{target}_react` =`social_reaction_delete` | API | kind |
| `DELETE /api/teams/:id` | =`team_deleted` | API | count |
| `DELETE /api/teams/:id/invites/:inviteId` | +`team_invite_revoked` | API | kind |
| `DELETE /api/teams/:id/join-requests/me` | +`team_join_cancelled` | API | count |
| Chat • pending attachment and room reply | Existing `chat_attachment_added` after storage, workflow retries by attachment ID, redacted failures and shutdown timings. No file contents, key or summary in events. | API, worker | Worker checks permission before publishing. |
| `GET /api/teams/:id/members` | Existing request duration and status. Page failures keep the last rows and offer retry. No member identifiers or cursors in events. | API, web, mobile | `read_team` shares the visibility filter. |
| `DELETE /api/teams/:id/members/:userId` | =`team_member_removed` | API | self |
| `DELETE /api/teams/:id/topics/:topicId` | =`team_topic_removed` | API | count |
| `PATCH /api/teams/:id` | +`team_updated` | API | field count |
| `PATCH /api/teams/:id/topics` | =`team_topic_added` =`team_topic_removed` | API | count |
| `POST /api/teams` | =`team_created` | API | visibility |
| `POST /api/teams/:id/join-requests` | =`team_join_requested` | API | count |
| `POST /api/teams/:id/join-requests/:userId/approve` | =`team_join_approved` | API | count |
| `POST /api/teams/:id/members/:userId/member-visibility` | +`team_member_visibility_changed` | API | visibility |
| `POST /api/teams/:id/members/:userId/role` | +`team_member_role_changed` | API | role |
| `POST /api/teams/:id/topics` | =`team_topic_added` | API | count |
| `POST /api/users/me/terms-acceptance` | +`terms_accepted` | API | version |
| `DELETE /api/attachments/:id` | +`attachment_deleted` | API | kind |
| `PATCH /api/attachments/:id/context` | +`attachment_context_changed` | API | kind |
| `POST /api/topics/:id/attachments/url` · `POST /api/topics/:id/attachments` | ~`attachment_added` | API | kind, count |
| `POST /api/topic-findings/:id/bookmark` | =`finding_bookmarked` =`finding_unbookmarked` | API | count |
| `POST /api/topic-findings/:id/consume` | =`finding_read` =`finding_unread` | API | count |
| `POST /api/topic-findings/:id/feedback` | =`finding_feedback_sent` | API | count |
| `POST /api/topic-findings/:id/rating` | ~`finding_rated` +`finding_rating_cleared` | API | rating |
| `POST /api/topic-findings/:id/skill` | =`topic_created` ~`skill_save_rejected` | API | Topic kind, the missing field |
| `POST /api/topic-findings/:id/view` | ~`finding_opened` +`finding_view_recorded` | API | view kind |
| `POST /api/topics/:id/scan` | =`scan_requested` =`scan_quota_reached` | API | trigger, reason |
| `POST /api/topics/:id/scan/stop` | =`scan_stopped` | API | outcome |
| `POST /api/topics/:id/schedule-changes` · `DELETE /api/topics/:id/schedule-changes/:scheduleChangeId` | +`schedule_change_saved` +`schedule_change_undone` | API | kind |
| `PATCH /api/topics/:id/schedule` | +`topic_schedule_updated` | API | frequency, isSchedulePaused |
| `DELETE /api/topics/:id/invite` | +`topic_invite_revoked` | API | kind |
| `POST /api/topics/:id/transfer` | +`topic_transfer_offered` +`topic_transfer_refused` | API | count of Inspections, account or address, step, reason |
| `DELETE /api/topics/:id/transfer` | +`topic_transfer_withdrawn` | API | none |
| `POST /api/topic-transfers/:token/estimates` | +`inspection_estimate_prepared` | API | price only |
| `POST /api/topic-transfers/:token/accept` | +`topic_transfer_accepted` +`topic_transfer_refused` | API | count of Inspections, step, reason |
| `POST /api/topic-transfers/:token/decline` | +`topic_transfer_declined` +`topic_transfer_refused` | API | step, reason |
| `DELETE /api/topics/:id/subscription` | =`topic_unsubscribed` | API | source |
| `POST /api/topics/:id/subscription` | =`topic_subscribed` =`topic_unsubscribed` | API | source |
| `POST /api/topics/:id/subscription-email` | =`email_digest_toggled` | API | enabled |
| `PUT /api/topics/:id/inspection-journal/:memoryId/feedback` | +`repository_memory_rated` | API | rating |
| `PUT /api/topics/:id/journal/:memoryId/feedback` | +`topic_memory_rated` +`inspection_field_note_rated` | API | rating |
| `DELETE /api/topics/:id` | =`topic_deleted` | API | owner flag |
| `DELETE /api/topics/:id/sources/:sourceId` | =`source_removed` | API | kind |
| `PATCH /api/topics/:id` | =`topic_updated` ~`source_added` ~`source_removed` ~`skill_save_rejected` | API | field count with the schedule's Pause, Source kind |
| `POST /api/topics` | =`topic_created` ~`source_added` +`skill_save_rejected` | API | Topic kind, Source count |
| `POST /api/topics/releases` | =`topic_created` | API | Topic kind |
| `POST /api/topics/suggest-sources` | =`sources_suggested` | API | count |
| `POST /api/topic-posts/:id/discussion/regenerate` | =`social_topic_post_discussion_regenerate` | API | count |
| `PATCH /api/topic-posts/:id/home-order` | +`topic_post_home_order_changed` | API | position |
| `POST /api/topic-posts/:id/image` | =`social_topic_post_image_upload` | API | kind |
| `POST /api/topic-posts/:id/image/regenerate` | +`topic_post_image_requested` | API | kind |
| `POST /api/topic-posts/:id/body-images` | +`topic_post_body_image_uploaded` | API | count |
| `POST /api/topic-posts/:id/summary/regenerate` | +`topic_post_summary_requested` | API | count |
| `DELETE /api/topic-posts/:id` | =`social_topic_post_delete` | API | kind |
| `POST /api/topics/:id/topic-posts` | +`topic_post_draft_created` | API | count |
| `PUT /api/topic-posts/:id` | +`topic_post_saved` +`link_topic_post_created` | API | kind, version |
| `POST /api/unsubscribe` | =`email_unsubscribed` | API | method |
| `DELETE /api/users/:id/block` | +`user_unblocked` | API | count |
| `POST /api/users/:id/block` | +`user_blocked` | API | count |
| `POST /api/usernames` | +`username_changed` | API | operation |
| `DELETE /api/admin/users/:id` · `DELETE /api/users/me` | +`account_close_requested` | API | admin flag |
| `POST /api/users/me/invite-access` | +`invite_access_changed` | API | kind |
| `POST /api/users/me/notifications-email` | +`notifications_email_changed` | API | enabled |
| `POST /api/topic-posts/:id/publish` | =`social_topic_post_publish` =`social_topic_post_edit` | API | kind |
| GET and POST `/api/auth/*` • email and social sign-up, login, callbacks, verification | =`signup_completed` =`login_completed` +`email_verified` | API | method, CTA kind |
| Auth • sign out, edit account, change password or email, request and confirm reset | +`signed_out` +`account_updated` +`password_changed` +`email_change_requested` +`password_reset_requested` +`password_reset_completed` | API | operation, outcome |
| Auth • OAuth authorize, consent, exchange, refresh, revoke, registration | =`mcp_connected` +`oauth_operation_completed` | API | operation, outcome |
| GET /api/github-app/setup and /api/github-app/callback | +`github_app_setup_completed` +`github_app_connected` | API | grant count |
| GET /api/github-app/repositories and /api/topics/:id/repository/modules | +`inspection_selection_loaded` | API | kind, option count per page. Keep grant names and cursors out of telemetry. |
| GET /api/search | +`search_run` | API | total and page result counts, kind, page |
| GET /api/topics/:id/inspection-report-card, /inspection-findings, /inspection-findings/by-id and /inspection-findings/:findingId under the same Topic | +`inspection_results_read` | API | read kind, count |
| GET /api/topics/:id/fix-prompt and /api/topics/:id/inspection-findings/:findingId/fix-prompt | +`fix_prompt_read` | API | export or single, fix group count |
| GET /api/topics/:id/podcast-feed • token creation or reuse | +`podcast_feed_requested` | API | format, outcome |
| GET /api/attachments/:id/download, /api/chat-attachments/:id/download and Team or Topic room attachments/:attachmentId/download | +`attachment_downloaded` | API | kind, bytes |
| GET /api/topic-posts/:id/link-preview, /api/topic-findings/:id/link-preview and room link previews | +`link_preview_requested` | API | kind, outcome |
| GET /api/topics/:id/journal and /api/topics/:id/inspection-journal | +`journal_read` | API | kind, count |
| GET /api/topics/:id/personal-sources/email, /personal-sources, entries, context, titles, recommendations and annotation reads | +`personal_sources_read` | API | read kind, count |
| GET /api/updates/opener, /api/updates/recap, /api/topic-updates/recap, /api/profiles/:userId/recap | +`updates_recap_requested` | API | kind, count |
| GET /api/news, /api/home/topic-updates, profile news and topic-updates, Team topic-updates | +`news_requested` | API | window, count |
| GET /api/recent-updates-video and /api/recent-updates-video/media/:id/:part | +`recent_updates_video_read` | API | part, bytes |
| GET /api/episodes/:id/audio.mp3, /video.mp4, /captions.vtt, /transcript.html, /chapters.json, Topic Post discussion audio | +`media_requested` ~`episode_played` | API | format, response kind, bytes |
| GET /api/teams/:id/room/events and /api/topics/:id/rooms/:teamId/events | +`room_connected` | API | room kind, first event ms |
| GET /api/admin/console and subreads, /api/admin/inspections, context, calls, users, Teams, reports and recommendations | +`admin_section_read` | API | section, row count |
| GET /badge/:file • SVG produced at origin | +`inspection_badge_served` | API | kind, pending or graded, bytes |
| GET /topic-widget.js • resize script | +`topic_widget_script_served` | Asset | origin count, bytes |
| GET /feed.xml and /topics/:id/feed.xml | =`feed_fetched` =`crawler_fetched` +`feed_served` | API | RSS kind, count, bytes |
| GET /topics/:id/podcast.xml and /topics/:id/podcast-video.xml | =`feed_fetched` =`crawler_fetched` +`feed_served` | API | format, episode count, bytes |
| GET /podcast-feeds/:tokenFile and /podcast-video-feeds/:tokenFile | =`podcast_feed_added` ~`feed_fetched` +`feed_served` | API | format, episode count, bytes |
| GET /api/podcast-feeds/:token/episodes/:id/:file | =`episode_played` +`media_requested` | API | format, range kind, bytes |
| GET page, preview card, sitemap, llms files • recognized bot | =`crawler_fetched` =`link_unfurled` | API | route kind, status |
| /mcp and /mcp/t/:topicId • transport, resource and session lifecycle | +`mcp_request_completed` | API | method kind, outcome |
| MCP UI resource read • search, topic, findings, suggest-topics, updates, scan, news, topic-posts, topic-post, dashboard, note, team, profile, activity, account, topics, topic-memories | +`mcp_view_served` | Tool | view kind, bytes |
| Email • verification, password-reset, email-change, topic-invite, team-invite, topic-transfer | +`email_delivery` | Delivery | kind, accepted count |
| Email • topic-scan, manual-scan, inspection, inspection-notice, notifications, flag-content, personal-sources | +`email_delivery` | Delivery | kind, accepted and rejected counts |
| Push • Expo accepted ticket, receipt and invalid device cleanup | +`push_sent` +`push_receipt_checked` +`push_delivery_failed` | Delivery | kind, ticket and receipt counts |
| Mobile • permission grant or loss, notification response from cold or warm app | +`visit_push_enabled` +`visit_push_disabled` +`visit_push_opened` | Mobile | notification kind, open ms |
| Mobile • store purchase, restore and manage subscription | +`visit_store_action` | Mobile | action, outcome, elapsed ms |
| MCP `add_topic_attachment` | =`mcp_tool_called` ~`attachment_added` | Tool | outcome |
| Blocked people pages | Account read traces and `mcp_tool_called` for `list_blocked_users` | Both, MCP | Read duration and failure. Exclude account lists and cursors. |
| MCP `list_blocked_users` | =`mcp_tool_called` | Tool | outcome |
| MCP `read_team_bookmarks` | =`mcp_tool_called` | Tool | outcome |
| MCP `read_topic_invite_emails` | =`mcp_tool_called` | Tool | outcome |
| MCP `read_topic_tags` | =`mcp_tool_called` | Tool | outcome |
| MCP `block_user` | =`mcp_tool_called` +`user_blocked` +`user_unblocked` | Tool | outcome |
| MCP `bookmark_finding` | =`mcp_tool_called` =`finding_bookmarked` =`finding_unbookmarked` | Tool | outcome |
| MCP `create_inspection` | =`mcp_tool_called` +`inspection_repository_checked` +`inspection_estimate_prepared` ~`topic_created` +`inspection_requested` | Tool | outcome |
| MCP `create_topic` | =`mcp_tool_called` ~`topic_created` ~`source_added` | Tool | outcome |
| MCP `delete_hot_take` | =`mcp_tool_called` =`social_hot_take_delete` | Tool | outcome |
| MCP `delete_note` | =`mcp_tool_called` +`note_deleted` | Tool | outcome |
| MCP `dismiss_inspection_finding` | =`mcp_tool_called` +`inspection_finding_dismissed` | Tool | outcome |
| MCP `edit_topic` | =`mcp_tool_called` =`topic_edited` =`source_added` =`source_removed` =`podcast_toggled` =`team_topic_added` =`team_topic_removed` | Tool | outcome |
| MCP `follow_topic` | =`mcp_tool_called` ~`topic_subscribed` ~`topic_unsubscribed` | Tool | outcome |
| MCP `list_teams` | =`mcp_tool_called` | Tool | result count where available |
| MCP `list_topics` | =`mcp_tool_called` | Tool | result count where available |
| MCP `mark_finding_consumed` | =`mcp_tool_called` ~`finding_read` ~`finding_unread` | Tool | outcome |
| MCP `mark_inspection_finding_fixed` | =`mcp_tool_called` +`inspection_finding_marked_fixed` | Tool | outcome |
| MCP `move_scan` | =`mcp_tool_called` +`schedule_change_saved` | Tool | outcome |
| MCP `post_hot_take` | =`mcp_tool_called` =`social_{target}_hot_take` | Tool | outcome |
| MCP `post_to_team_room` | =`mcp_tool_called` ~`room_message_sent` | Tool | outcome |
| MCP `rate_finding` | =`mcp_tool_called` ~`finding_rated` +`finding_rating_cleared` | Tool | outcome |
| MCP `read_account` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_activity` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_dashboard` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_finding_rating_note` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_fix_prompt` | =`mcp_tool_called` +`fix_prompt_read` | Tool | result count where available |
| MCP `read_hot_takes` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_inspection_findings` | =`mcp_tool_called` +`inspection_results_read` | Tool | result count where available |
| MCP `read_inspection_report_card` | =`mcp_tool_called` +`inspection_results_read` | Tool | result count where available |
| MCP `read_inspection_upgrades` | =`mcp_tool_called` +`inspection_results_read` | Tool | result count where available |
| MCP `read_news` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_notes` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_profile` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_scan_calendar` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_scan_status` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_team` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_topic_context` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_topic_feed` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_topic_memories` | =`mcp_tool_called` +`journal_read` | Tool | result count where available |
| MCP `read_topic_post` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_topic_posts` | =`mcp_tool_called` | Tool | result count where available |
| MCP `read_updates` | =`mcp_tool_called` =`updates_requested` =`finding_read` | Tool | result count where available |
| MCP `read_upgrade_fix_prompt` | =`mcp_tool_called` +`fix_prompt_read` | Tool | result count where available |
| MCP `report_content` | =`mcp_tool_called` =`content_flagged` =`social_{subject}_flag` +`user_blocked` | Tool | outcome |
| MCP `request_to_join_team` | =`mcp_tool_called` ~`team_join_requested` | Tool | outcome |
| MCP `respond_to_invite` | =`mcp_tool_called` =`invite_accepted` =`invite_declined` =`topic_subscribed` | Tool | outcome |
| MCP `save_note` | =`mcp_tool_called` =`note_created` +`note_updated` +`note_body_saved` | Tool | outcome |
| MCP `save_reaction` | =`mcp_tool_called` =`social_{target}_react` =`social_reaction_delete` | Tool | outcome |
| MCP `search` | =`mcp_tool_called` +`search_run` | Tool | result count |
| MCP `search_topic_findings` | =`mcp_tool_called` +`search_run` | Tool | result count |
| MCP `send_finding_feedback` | =`mcp_tool_called` =`finding_feedback_sent` | Tool | outcome |
| MCP `send_invite` | =`mcp_tool_called` ~`invite_created` ~`invite_reused` | Tool | outcome |
| MCP `send_to_topic` | =`mcp_tool_called` =`personal_source_entry_received` =`personal_sources_send_rejected` =`personal_sources_quota_reached` | Tool | outcome |
| MCP `set_topic_image` | =`mcp_tool_called` =`topic_image_upload` | Tool | outcome |
| MCP `skip_scan` | =`mcp_tool_called` +`schedule_change_saved` | Tool | outcome |
| MCP `start_scan` | =`mcp_tool_called` =`scan_requested` =`scan_quota_reached` | Tool | outcome |
| MCP `stop_scan` | =`mcp_tool_called` =`scan_stopped` | Tool | outcome |
| MCP `suggest_sources` | =`mcp_tool_called` ~`sources_suggested` | Tool | outcome |
| MCP `suggest_topics` | =`mcp_tool_called` =`topics_suggested` | Tool | outcome |
| Temporal `runTopicScanWorkflow` | +`workflow_finished` ~`scan_completed` =`first_scan_completed` | Workflow • ingest, review, finish, stop or fail, start children | Sources, kept Findings |
| Temporal `extractSkillEntriesWorkflow` • public package evidence, one workflow for each unfinished job | +`workflow_finished` | Workflow • repeat a run until the job ends | receipts, extraction gaps, `skill-extractions` backlog |
| Temporal `updateTopicMemoriesWorkflow` • Takeaways per Scan | +`workflow_finished` +`topic_memories_extracted` +`topic_memories_extraction_failed` | Workflow • read, extract, reconcile, save | extracted count per Scan |
| Temporal `backfillTopicMemoriesWorkflow` | +`workflow_finished` +`topic_memories_backfill_finished` | Workflow • page, update, pause, continue | Scans, failures |
| Temporal `sendScanEmailWorkflow` | +`workflow_finished` +`scan_email_sent` +`scan_email_failed` | Workflow • outline wait, manual report or plan, batches, failure report | accepted, skipped, failed |
| Temporal `sendScanPushWorkflow` | +`workflow_finished` +`scan_push_finished` | Workflow • send, receipt wait, check, report | accepted, invalid, failed |
| Temporal `sendChatMentionPushWorkflow` | +`workflow_finished` +`chat_mention_push_finished` | Workflow • send, receipt wait, check, report | accepted, invalid, failed |
| Temporal `recordPodcastEpisodeWorkflow` | +`workflow_finished` +`episode_recorded` +`episode_recording_failed` | Workflow • plan, outline, segments, script, chapters, encode, publish, image, start Topic Video | chapter counts, audio ms |
| Temporal `recordInspectionPodcastEpisodeWorkflow` | +`workflow_finished` +`inspection_episode_recorded` +`inspection_episode_recording_failed` | Workflow • plan, outline, script, chapters, encode, publish, image, start Topic Video | chapter counts, audio ms |
| Temporal `recordRecentUpdatesVideoWorkflow` | +`workflow_finished` +`recent_updates_video_recorded` +`recent_updates_video_recording_failed` | Workflow • intro, outro, settle each | bookends, fallback count, `recentUpdatesBookendQueue` backlog and `recent-updates-bookend-backlog` above one minute |
| Temporal `renderTopicPodcastEpisodeVideoWorkflow` | +`workflow_finished` +`episode_video_rendered` ~`episode_video_render_failed` | Workflow • mark rendering, render parts, join, store, finalize | shots, frames, video ms, bytes |
| Temporal `rebuildTopicPodcastEpisodeVideoWorkflow` | +`workflow_finished` =`episode_video_rebuilt` +`episode_video_rebuild_failed` | Workflow • read, redraw, join, replace | parts, bytes |
| Temporal `backfillTopicPodcastEpisodeVideosWorkflow` | +`workflow_finished` +`topic_video_backfill_finished` | Workflow • select, page, wait, dispatch, continue | eligible, rendered, failed |
| Temporal `renderTopicImageWorkflow` | +`workflow_finished` +`topic_image_rendered` +`topic_image_render_failed` =`topic_image_generate` =`topic_image_regenerate` =`social_topic_post_image_regenerate` | Workflow • scene, draw, store, publish or fail | kind, bytes |
| Temporal `backfillTopicImagesWorkflow` | +`workflow_finished` +`topic_image_backfill_finished` | Workflow • page, derive or start child, continue | selected, updated, failed |
| Temporal `publishTopicPostWorkflow` | +`workflow_finished` +`topic_post_publication_finished` | Workflow • summary, image start, delay, start discussion | step failure count |
| Temporal `refreshTopicPostLinkWorkflow` | +`workflow_finished` | Workflow • replace stored link preview and queue summary | activity failures and retries |
| Temporal `summarizeTopicPostWorkflow` | +`workflow_finished` +`topic_post_summary_finished` | Workflow • quiet wait, rewrite | rewrite count |
| Temporal `publishExplainerTopicPostWorkflow` | +`workflow_finished` +`topic_post_publication_finished` | Workflow • read the article, publish or update the link Topic Post, image, summary | step failure count |
| Temporal `recordTopicPostDiscussionWorkflow` | +`workflow_finished` +`topic_post_discussion_recorded` +`topic_post_discussion_failed` | Workflow • script, audio, publish or fail | audio ms, bytes |
| Temporal `receivePersonalSourcesEmail` | +`workflow_finished` +`personal_sources_email_finished` =`personal_sources_email_unregistered` =`personal_sources_email_unfiled` =`personal_source_entry_received` =`personal_sources_quota_reached` | Workflow • receive, match, save, reply, wait, continue | matches, saved entries |
| Temporal `summarizePersonalSourcesContext` and `distillPersonalSourcesContext` | +`workflow_finished` +`personal_sources_summary_finished` =`personal_sources_context_built` | Workflow • read, rebuild, wait for change, continue | summaries, retries |
| Temporal `processAttachment` | +`workflow_finished` +`attachment_processed` +`attachment_processing_failed` | Workflow • extract, verbatim or chunk summaries, finalize or fail | characters, chunks |
| Temporal `screenSourceWorkflow` | +`workflow_finished` +`source_screened` +`source_screening_failed` | Workflow • screen, save status or fail | kind, reason |
| Temporal `buildDashboardSnapshotsWorkflow` | +`workflow_finished` +`dashboard_snapshots_finished` | Workflow • list, build, summaries, share images, expire counts, rebuild or continue | subjects, changed, failed |
| Temporal `buildPlatformDashboardWorkflow` | +`workflow_finished` +`platform_dashboard_finished` | Workflow • build, summarize, rebuild or continue | window, jobs, failures |
| Temporal `closeAccountWorkflow` | +`workflow_finished` =`account_deleted` +`account_close_failed` | Workflow • Topic batches, purge, rebuild, delete, report | Topics, failures |
| Temporal `runInspectionWorkflow` | +`workflow_finished` +`inspection_started` +`inspection_stopped` +`inspection_succeeded` +`inspection_failed` | Workflow • pin, snapshot, context, map, checks, finder, recheck, compare, field notes, titles, ranks, recording, publish, email, rendering | section 6 measurements |
| Temporal `previewInspectionReadWorkflow` | +`workflow_finished` | Workflow • estimate a large selection's read in an inspections slot | activity queue wait and duration |
| skills-publish • `*/5 * * * *` UTC | +`scheduled_job_finished` | Cron | due packages and blocked checks |
| scan-sweep • `*/15 * * * *` UTC | +`scheduled_job_finished` | Cron | started, skipped, failed |
| Sweep • leases, spend cutoffs, queue checks, undispatched Scans, Reaper, pending Sources, scheduled Scans, Personal sources recovery | +`sweep_stage_finished` | Stage | dispatched, reaped, recovered, skipped |
| Sweep • verify lost public grants by id, retry failed reads, resume, schedule Inspections and expire stored objects | +`sweep_stage_finished` +`inspection_requested` | Stage | started, unchanged, paused, expired |
| Sweep • viewer and daily counts, expired sessions, expired recent updates video recordings, object deletions, Unchecked Images | +`sweep_stage_finished` | Stage | rows, retries, failures |
| Sweep • report reminders, notifications emails, Dashboard builds, daily spend check and Firecrawl credit check | +`sweep_stage_finished` | Stage | eligible, accepted, refused |
| reset-monthly-budgets • `5 0 * * *` UTC | +`scheduled_job_finished` | Cron | users reset, failures |
| Dev schema report • `23 10 * * *` UTC | +`scheduled_job_finished` | New cron | elapsed ms, outcome, drift names and migration lag in Actions |
| Scheduled UI tests • `0 9 * * *` UTC | +`scheduled_job_finished` | New cron | elapsed ms, outcome |
| Scheduled CodeQL • `17 6 * * 1` UTC | +`scheduled_job_finished` | New cron | elapsed ms, outcome |
| Scheduled evals • `0 10 * * 1` UTC | +`scheduled_job_finished` | New cron | elapsed ms, outcome |
| Release jobs • migrate, docs-sync, edge-purge, inspections-release | +`release_job_finished` | Stage | elapsed ms, outcome |
| CI • `source-reader`, `publish-source-reader` and `start-release` | none: the GitHub Actions run reports each job, `start-release` warns if it has no token, and a build log's `compile-source-reader` line marks a fallback compile | CI | none |

## Inspection coverage and spending

Web and mobile share the model picker in New, Edit and the Inspect window. A changed price reuses
`visit_inspection_estimate_shown`, which the Inspect window sends once for each estimate that it shows. A refused plan
sends none. After a teammate's start, check that `inspections.owner_id` and the hold name the teammate.
Check all four platform choices after save and reload. Check the single Security option and the hidden picker
on connected keys and non-owner edits. A draft returns only a price. Verify a forbidden edit has no repository
write and a save produces no `inspection_requested` event. After a save of another model, check that the next read is
incremental, runs on the saved model and names no reason for a full read. Check the
original model on an active run and the remaining hold after recovery. Compare the recorded finding spend
with twice the approved estimate or $500 for unquoted work. A short Budget must have no paid call.
Keep repository paths, note text, confirmations and account balances out of events and error logs.
There is no separate model-choice event. Compare `inspection_estimate_prepared` with the preview and
short refusals. A separate repository check records `inspection_repository_checked`. Follow HTTP creation
and manual starts through `inspection_requested`, MCP through `mcp_tool_called` for `create_inspection`,
and scheduled starts through the worker workflow. A rejected Security request returns 400 before any paid work.
Use the existing workflow and provider spans to check latency, redacted errors, retries and pauses.
Reconcile each attempt’s public model ID, identity source, effort, token counts, rate tier and cost with
the ledger. Check the aggregate fallback counters in the report. Keep keys, private deployment paths,
repository content, prompts, replies and tool output out of events, traces and logs.

A finding cited by two subjects counts once in the report and its existing events. Both subjects retain their own
read and spend counters. The issue popup shows related subjects on web and mobile. No new action fires. Worker
dispatch evidence and supporting citations stay out of analytics, logs and spans. The fixture gate records a
separate local result for each attempt with its labels, extras and ledger total.

Go adds no client action, so a Go inspection uses the existing events. A Tech Stack read counts a Go module that the
proxy, GitHub or the privacy rule left out as a coverage gap, under the same reasons and retry counters as an npm
package. Module names stay out of logs, events, spans and errors.

Each attempt records the logical call, alias, public model ID, source of that ID, token counts and charge.
When a proxy returns only an alias, compare the configured deployment with LiteLLM’s spend log. A retry records
the stop reason and the serving attempt records why it used Opus 5.5. A customer retention rejection sets
`opusRetentionFallback` on this Inspection. The report card, Inspection log and email explain the switch.
The app reuses the existing events and error reporting. Keep provider text, account names and private
deployment paths out of those records. An invalid `DEFAULT_INSPECTION_MODEL` still fails preview, create and the
worker activity with the name of the setting.

Use the existing Inspection start, outcome and recording events for web, mobile and MCP. A Stop during finding closes only that pass. The terminal event follows report publication. Carry the same Inspection ID through retries and delivery. Preserve the existing partial and failure alert with kind, bounded reason and spend.

The Inspection's finding usage holds versioned per-subject turns, input, output, cache reads and writes, compacted turns, dollars, file counts, bytes and accepted findings. Scanner records include rules version, file count, hit count and outcome. Separate inherited work from new spend. Keep prior retry and outage wait counters. Use the committed receipts to reconcile costs.

A request that Anthropic refuses because the account has no credit counts as a provider failure. Its receipt says
`failed` and costs nothing. The wait adds to `outageWaitMs`, the Topic's owner gets the `providerPaused` notice, and
after an hour the report counts under `partial_outage`. An Inspection that continues an interrupted one sends the same
events as any other. Its row names the earlier one in `resumedFrom` and the earlier spend in `inheritedCents`, and its
own cost starts at zero.

Keep source paths, credentials, prompts, repository names, private evidence, excerpts and raw errors out of logs, PostHog, Sentry, spans and Temporal payloads. Keep exact line intervals, file membership and findings in private Postgres records. The existing report surfaces coverage gaps. This change adds no client action or dialog.

## Inspection recovery and coverage

The recording workflow retains its existing completion event and trace. Temporal records each script activity attempt.
The usage ledger distinguishes primary and fallback drafts by recording and chapter. The media sweep reports errors
at the recording step. A pending script remains visible until the written audio commits, then the film has its own
pending request. A retry reuses successful draft receipts for the same
evidence and edition. Exhausted validation attempts keep their receipts. A later recording advances the draft numbers for that part only. New requests record their own provider, route, price and duration. The recovery sweep
delays repeated starts by one to fifteen minutes. These changes add no client actions or events.

The existing visit and Run events cover the shared web and mobile controls. The server records
`inspection_succeeded` once at final publication. Interim reports keep the running status.
The Inspection log uses `partial_*` counts, area usage and stage durations. Model receipts keep the served
model, cost and retry counts. Keep repository paths, prompts and credentials out of analytics.
Private Inspection checkpoints retain verification refusals, disputed findings and recheck decisions with
their stage, reason and location. Verification also records module normalization and corrected line ranges.
Comparison records both locations, their fingerprints and why the reports merged or stayed separate.
Fixture reports include these details for the target and its predecessor,
plus the model that served each decision stage. The release gate checks for unexpected models. A missing
or unusable reply leaves a coverage gap. Keep decision text and code excerpts out of PostHog, traces
and public logs. No client event changes.
The backfill logs the Inspection ID, recovery source, issue count, coverage, grade and media status.
A repeated delivery uses the same workflow ID. Recovery does not resend report mail.

The report records per-area file counts, skipped groups and the model that served a fallback.
Read the stage durations from the Inspection log. `bun run inspections:calibrate INSPECTION_ID` uses Drizzle reads and prints costs, time to publication, cache charges by subject and suggested rates.
It emits no client events, source paths or credentials. Complete reads get four times the weight of projections. Samples with insufficient evidence get zero weight.
The existing report and Fix Prompt actions carry their usual client events. A failed film or recording leaves the report available.

The web and mobile apps poll an inspection estimate and a link Topic Post's publish. Only the request that returns the
estimate or the publish outcome sends its event, and a 202 sends none. A later page or another order of an Activity,
admin or rank dialog table adds no client event, and its server read keeps the request's own trace and logs.

## Local eval review

The phone review runs outside the app. Pairing, saving, correcting, comparing and restarting send no PostHog
event, error report or trace. The screen reports a failed load or save locally. Keep answers, notes, grades and
model spending records on the Mac. CI retains synthetic eval outputs. Local release evidence includes counts,
model names, a record of exactly what was tested, failed calls and measured costs. The Dashboard supplies
a missing ranking separately from any measured zero. The existing model traces cover these calls.

## Writing and Source checks

A suggestion records the Source kind, the outcome and the HTTP status when available. Keep addresses, account
names, attachment text, chat and rejected drafts out of those logs. The editor can still offer a Source after a
temporary error. The eval counts confirmed reads separately. A second batch reuses the first search.

A Topic Post records the combined cost of both drafts if the first take needs rewriting. The existing model
traces cover Search queries and podcast retries. Attachment notes and Suggested Replies keep input and output
tracing off. These server checks add no client events.

## Dashboard summaries, Topic edits and podcast scripts

Every attempt to write a Dashboard AI summary draws from the same daily allowance, including retries after empty replies.
The public build goes first. Each reservation settles on a receipt or measured input and output tokens, even for invalid replies.
Losing the Redis balance after initialization stops spending until the next UTC day.
Workflow counts and model traces cover Topic, Podcast, Team and platform Dashboards. Topic chat checks a
first-person edit claim against the current turn’s save results, earlier saves and visible settings before streaming or storage. New Topic chat
checks draft edits and creation against completed tools before delivering the reply. Each chapter rewrite goes through the same
model traces and usage receipts as the original segment. The episode records how many planned chapters were omitted.
These checks add no PostHog events or client requests.
Keep replies, matched passages, tool inputs and refusal text out of logs and error reports.

## Inspection Skill reviews

Web and mobile record a Skill link activation through the shared report card. Withdrawn Topics have no link or event. The authorized API and MCP reads share the report and coverage checks. Keep report views, estimate views, tool outcomes and denied access on the existing events.

Count selected and reused pairs in `skillPairs` and `reusedSkillPairs`. Record review cost in `skillMicros` on the existing analysis receipt path. Stop, Budget, a refused dispatch or an invalid reply leaves outstanding pairs incomplete. Trace the decision role and model alias. Record estimate failures by error name and step. Keep entries, versions, package names, paths, source links, prompts and repository text out of analytics and log fields.

## Inspection file notes

Reuse the existing preview, start, Stop and outcome events on web, mobile and MCP. Record failed previews
through the existing error path. The worker records fileRead and analysis with the attempt's role, cost, status,
duration and payer. A stopped or incomplete pass keeps its measurements. Finding usage records missing bytes,
written and reused inputs, strong and weak due leads, resolved and unresolved counts, read and analysis costs
in microdollars, original and revised estimates, and matched, missed or unavailable unchanged open issues.
Count each file judgment and each follow-up as a single physical attempt. Up to eight attempts of one pass overlap, so
their summed durations are longer than the pass. An attempt that a stopped worker left open or whose response was lost
counts as failed without a cost, and its repeat is an attempt of its own. The same holds for the rechecks, the second
checks and the titles, of which up to eight checks overlap. `lostResponses` in the recovery metrics counts the lost
ones. The private fixture ledger retains
numeric token counts, rates, tool sizes and duration by stage. Report costs per reader lead and per resolved
lead separately. Missing receipt details leave the token split unknown.
Count every fallback finder turn and lead session in analysis costs. Count a failed attempt in discovery
cost even when it yields no note. Credit coverage only when a note or the ordinary finder covers the file.
`endedLeadSessions` in the finding usage counts the lead sessions that ended without a verdict, under the public model
name and the last failed rule, such as `claude-opus-5-6/rangeTooLong`. The Inspection's own row names the kind. Compare
it with the unresolved count. A rule that ends many sessions needs a clearer explanation in `verificationRules.ts`.

A Code Quality Inspection after a changed guide sends the same events as any small one. Its row has the read mode
`incremental`, and `dueLeads` in its finding usage counts the leads that it asked again. An added or removed guide gives
the mode `full` with the reason `selection`.

The price estimate of a small Inspection counts the same leads, and the tool sessions that they need beyond the usual
share. If it can't load the rules of the judge, it reports the error's name with the step `loadLeadIdentity` and counts
every lead. An Inspection that a provider outage hits after its last area counts under `partial_outage`, and its row
still has read evidence. The next one is then `incremental`.

A lead whose judge used tools counts in `dueLeads` only if one of its tool calls now shows something else. The saved
calls stay in the encrypted read evidence. Compare `dueLeads` and the cost of small Inspections before and after the
release, because no event counts the repeated calls.

Never send notes, paths, reader replies, search terms or rejection evidence in analytics, traces or logs.

## Skill verification

Compare each installed Skill against the checked folder, including linked details, Topic ID, entry ranges and guide links. An edit to the index or a detail page must fail the required check. Confirm that presentation changes reuse the current guide receipts and that the public Topic only shows entries confirmed on main. The existing publisher monitor and Topic page views cover the path without recording example text.

On web and mobile, check that New discoveries appears before Skill. Close and reopen Skill and Episode transcript. The
AI chip follows Skill, Copy stays available, and Read more keeps its state. These local controls require no server
request, trace or new event. Check for rendering errors in the existing client reports. Opening Specs, Configuration,
Checkpoints or Skill notes preserves the underlying Topic section names in events. Check that Notebook still sends
`visit_journal_opened` with `journal` and uses the same pagination events. Compare the short counts in Checkpoints (0
updates · 2 notes) with the title inside Notebook (2 Release notes 💻). Update uses the same manual Scan and stop
requests, quota checks, server outcomes and error handling as Brew. Check the running label on each kind of page and in
the calendar. The Skill headings use the existing Topic assignment and add no request, log or measurement. Check a
published Skill on both clients. Check `visit_skill_action` with `source` for each Markdown guide link, `folder` beside
the package name and `copy` only after a successful write from either the Copy or Copy install command button. Check
that Copied install command appears for 1.5 seconds at 640 pixels and wider and Copied appears on narrower screens for
the same time. Check that a failed copy leaves the button unchanged and sends no event. Keep ranges, commands and
destinations out of the event. Reading more or less uses the existing Topic response without a server request. Check
short content, scrolling, keyboard focus and copy failure. The Topic read keeps its existing status, duration, logs and
error handling.

Check the CpuAi icon in the Skill menu and filters on both clients. Topic rows and page headers keep the accessible name
and show only the icon. Brews News, search and calendar thumbnails stay clear. A Skill without a published guide shows
no Skill section and emits no install or source action. A Skill, Releases and every Inspection link the docs page about
Inspections right under their name. Check that a press on that link emits `visit_explainer_opened` once on each client.
Check that Make a Skill emits `make` only after the confirmation, and that View Skill emits nothing. Check that Edit
skill opens the existing form from Topic and episode menus without a chat event. Large images and videos display the
icon before Skill. Confirm the existing image links and video controls report the same actions once. The pill is
decorative and emits no event.

Exercise web and mobile as an admin and as a reader. Check the ordinary Inspection action, Skill choice, Package validation, retry, conversion, clear and Filters. Check copy success separately from opening the source or folder. Save refusals count the HTTP status. Retirement checks the reviewed revision.

Check the existing Skills table for separate counts of refused, disproved and untestable changes. Reconcile the missing count with coverage gaps, refused and untestable changes and superseded lines that retain a digest. Exclude disproved claims. Keep stored values inside the isolated verifier. Emit only the result of each read.

Trace the extraction activity and the monitored `skills-publish` job. Check that an interrupted request retains its hold. Compare the next focused read with the missing section, then check the confirmed digest and the installed index summaries. Keep all guide text and programs out of telemetry. Check that the next scheduled sweep queues each eligible Skill once after a writer update and starts one workflow for each unfinished job. A job that cannot start is reported with its id and starts in the next sweep. Check that each of the four reopened guide jobs kept its receipts and got its new allowance once, and that `Changelog not read yet` leaves its extraction gaps at its end. Follow a job from its workflow id, `skills-` and the job's id, over its runs. Compare complete and cut-off receipt counts, targeted follow-up reads, Scan stage costs and platform receipts, per-package coverage gaps, rejected proposals, validation and check repair counts, unknown receipts, failed versus unavailable observations and the confirmed commit. Keep program text, source bodies, credentials, signed download URLs and model output out of telemetry.

Check a registry-only change as well as a change of name. Both go through the existing save and rejection events. Confirm that search and MCP results include both parts and that a failure or release for one registry cannot change another. Keep package programs, build output and registry requests out of telemetry.

Check that a passed change becomes public while another change of its Skill has failed or has no result, and that the public changes stay public until main's next check ends. In the admin console the existing Skills table shows why a Skill waits, such as `A check did not run`. It shows `The check gave no result` beside a change that ends without one and counts that change as Not testable. The repair of such a change uses the existing check repair receipts, and the `skills-publish` monitor covers each run. Neither needs a new event.

## Swift Inspections and Skills

The existing Inspection estimate, run, report and Fix Prompt events cover Swift in the browser, mobile and connected tools. Trace the repository read, file notes, judgments and package evidence through the existing Inspection ID. Compare selected files, reused notes, unparsed files, elapsed time, reader memory and incomplete package coverage. Report a failed project read under `testProjects` with no project text. Keep private coordinates, settings, source and model text out of analytics and logs.

Check the report card’s existing Skills used and unknown version counts against a Swift release pin and a branch pin. Confirm that only the release links to a Skill. Keep module names and pin addresses out of telemetry.

The Topic form uses the existing language and package controls. Test creation, edits, refused input and retry on both clients against the server outcome. Count a Skill entry as published only after its main-branch receipt. Check proof gaps and upstream outages separately from validation failures. No Swift-specific PostHog event or new identifying property is needed.

## Finding review and writer routes

A Scan records its ordinary GLM 5.4 score under `scoringPremium` and keeps `scoringCheap` for Scan reports and prior checkpoints.
A safe page must receive a note. The worker charges an empty answer before its bounded retry. Missing safety,
an invalid object, an exhausted allowance and provider failure remain distinct from a negative relevance decision.
Compare completed Scans, deferrals, latency, attempts per Resource, unsafe flags, missing notes and cost per Finding
with the same hour and workload. Use LiteLLM spend by deployment for cache, output, errors and charged retries.
Use only aggregate counters and opaque IDs. Never log page bodies, reader messages, notes, private annotations or keys.

GitHub reconnect retains `github_app_connected` after the grants commit. A queue error reports `queueRestoredTopics` and runs the same refresh inline. Each failed Topic refresh reports `refreshChangedTopic` with its Topic ID. Temporal records completion of the refresh batches.

Calendar history and Topic pages use the existing private API request traces and client read errors. Web and mobile load later
pages without a new screen event. MCP records each read through the same tool event. No event contains a cursor.

The badge poll carries unread totals for each Topic and Team. Web and mobile use the existing note badge route for
later detail pages. Its request traces and error counts cover those reads without logging note names or cursors.
No new PostHog event fires when a row loads.

Room mentions and clears keep their request traces. The sweep reports interrupted image descriptions under room images. Recovery uses the attachment queue and sends only an attachment ID to Temporal. The API logs the row ID on failure. Neither path logs image content. Existing worker counts and workflow failures cover recovery.

Chat keeps the current budget and failure events. Stream completion records every finished step at the writer's rate,
including a step before an interruption. Security and customer-paid turns retain their own pricing and permissions.
This server change adds no client event or PostHog property. The same API supplies web, mobile and room responses.
The existing private call options keep model content out of telemetry. See the
[release checks and rollback](../../evals/review-pipeline/fireworks-selection.md).

### Admin storage totals

The sweep reports failed storage recounts through its database stage. Database traces cover the batched refresh
and the API reads. The UI and its events are unchanged. The counters include byte totals only.

### Personal sources review

The worker warns when more than 20 senders qualify. It logs only the limit. A Scan scores the owner's settled
context first and then other senders in activation order. Skipped senders keep their existing private annotations.

### Publishing a link Topic Post

The API drains pending workflow starts and reports failed starts by post ID. The topic-posts queue records preview
and summary activity timings and retries. A link edit dispatches one refresh per published version. The worker reads
the current URL from the post. No URL or image bytes enter workflow history. Existing publish and edit events remain
the same on every client.
