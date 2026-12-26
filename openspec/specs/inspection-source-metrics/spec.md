# inspection-source-metrics Specification

## Purpose
Define comparable measurements of Inspection stages and source reading so maintainers can evaluate a replacement reader using identical inputs without paid services.

## Requirements

### Requirement: An Inspection retains stage durations

Each Inspection SHALL store elapsed milliseconds for every reached stage and timed step on its own Neon row. The measurements SHALL contain only finite nonnegative counts and durations. The same measurements SHALL appear on the Inspection trace when monitoring is active. Missing observations SHALL stay absent. Repeated delivery of a transition SHALL have no effect on totals.

#### Scenario: An Inspection publishes before rendering ends

- **WHEN** an Inspection reaches pinning, snapshotting, reading, finding, comparing, recording, rendering and done
- **THEN** the row and trace give the elapsed duration of each real stage, including waits, with done as the end marker
- **AND** the email and rendering durations remain distinct from publication and a later failure of either leaves success intact

#### Scenario: A stage ends early

- **WHEN** a pause, stop, failure, deletion or recovery ends work in a stage
- **THEN** the row retains the previous stages and the elapsed part of the active stage
- **AND** no duration appears for a stage that never started

#### Scenario: An activity is retried across workers

- **WHEN** a repeated stage write, resumed checkpoint or late completion arrives
- **THEN** each distinct interval counts once and an older attempt cannot overwrite a newer measurement
- **AND** monitoring failure changes neither status, reservation nor charge

### Requirement: A stopped reader keeps its observations

On success, rejection, timeout, cancellation or a killed child the parent SHALL retain the elapsed time, available peak usage and confirmed counts once, even without a final reply. The Inspection row SHALL keep partial measurements independently of the monitoring configuration. A missing measurement SHALL never be fabricated. The primary result or failure SHALL remain unchanged.

#### Scenario: A child dies without a reply

- **WHEN** the reader exits by signal after the parent observed progress
- **THEN** the parent records elapsed time, available peak resident bytes and confirmed progress on the Inspection and its trace when enabled
- **AND** unknown file, symbol, import and candidate counts remain absent

#### Scenario: A read fails before a map arrives

- **WHEN** the child times out, sends an invalid response or rejects the read
- **THEN** the elapsed time and available observations survive the failure and the subsequent exit records no duplicate
- **AND** no reader error text, path or repository identifier enters the measurements

#### Scenario: A retry succeeds after a killed attempt

- **WHEN** an interrupted read is retried successfully
- **THEN** the failed attempt count, cumulative work duration and highest observed peak remain available
- **AND** the complete map contributes its counts once, with partial observations distinguishable from complete measurements

#### Scenario: An incomplete attempt follows a complete read

- **WHEN** a complete read took 50 milliseconds and a later read dies after 20 milliseconds
- **THEN** the primary sample still reports 50 milliseconds, the partial sample reports 20, and the cumulative time is 70 across two attempts
- **AND** replaying the failed attempt's completion leaves the totals and both samples unchanged

### Requirement: The benchmark reads only the snapshot and source

A Bun command SHALL accept one local directory or public GitHub repository and an inspection kind. It SHALL use the production selection, limits, in-memory snapshot and source reading contract. It SHALL never execute repository code, call a model, enrich releases, start a workflow, write a snapshot to storage, connect to a database or report telemetry.

#### Scenario: An offline fixture runs without credentials

- **WHEN** the command reads the local model-calls evaluation tree with networking disabled and no secrets
- **THEN** it prints a Markdown table and equivalent JSON with units, kind, outcome and the numeric measurements
- **AND** the counts agree with the production reader on the same cold input and no file outside the selected tree is followed

#### Scenario: A public repository is pinned

- **WHEN** a public GitHub repository is supplied with or without an explicit commit
- **THEN** the command pins one commit, reads only permitted GitHub snapshot inputs and reports the same fields as local mode
- **AND** private repositories, arbitrary hosts, conflicting inputs and unsafe or oversized inputs fail without reading through an installation grant

#### Scenario: A benchmark fails or changes reader

- **WHEN** a replacement reader returns the same map or a reader dies partway through
- **THEN** the output schema stays identical and the failed ordinary invocation exits nonzero with the available measurements and a bounded reason
- **AND** JSON-only mode emits parseable JSON without paths, names, text or diagnostics

#### Scenario: A nested reader allocates memory

- **WHEN** the reader starts a grandchild holding a known allocation
- **THEN** the recorded peak includes the grandchild and the parent at the same instant
- **AND** equivalent Linux and macOS measurements produce the same byte count on the row and in both output formats

### Requirement: Benchmark sizes, repeated runs and scaled limits

The benchmark SHALL count prepared UTF-8 bytes, files and lines, and report peak resident bytes and parse wall milliseconds per decimal MB. A positive `--runs` count SHALL repeat cold reads on the same snapshot and report the median of each measured number in both formats. It SHALL preserve missing measurements separately from zero.

#### Scenario: Repeat an offline read

- **WHEN** a fixture has multibyte text and a last line without a terminator
- **THEN** the size counts bytes and includes that line
- **AND** even run counts average the middle pair for each measurement

#### Scenario: Scale to the first limit

- **WHEN** scaled mode repeats prepared files at unique paths in 25 MB increments by default
- **THEN** each step reports the actual whole-file size, peak tree RSS in bytes, elapsed parse time and result
- **AND** a timeout or kill ends the series successfully with the limiting step and the largest size that completed every run
- **AND** a lowered limit on an evaluation fixture exercises two or more steps without increasing a production limit

### Requirement: Each Inspection measures retry volume and outage wait time

The Inspection SHALL record actual retries per external boundary and cumulative milliseconds spent waiting for model recovery. Preserve observed counts through failure and resume. Keep missing observations distinct from measured zero. Replaying a timer or delivery SHALL NOT add a second observation.

#### Scenario: A retry succeeds

- **WHEN** a query fails twice before success while an independent lookup succeeds immediately
- **THEN** record two Postgres retries and zero lookup retries

#### Scenario: A durable wait spans workers

- **WHEN** the workflow waits ten minutes across two workers
- **THEN** record 600000 milliseconds once without counting call duration or activity retries as wait time

### Requirement: Each Inspection measures checkpoint saves and coverage gaps

Record encrypted bytes submitted and elapsed milliseconds including retries for each attempted save. Measure current and peak lag in steps from completed progress to the latest confirmed save, with zero saved steps before the first success. Count failed saves and each unresolved partial reason using bounded numeric fields. Measurements SHALL survive failure and replay without exposing content.

#### Scenario: Storage is behind

- **WHEN** the pass has completed 12 steps and the latest confirmed save is step 10
- **THEN** record a lag of two steps even if step 11 was replaced before transmission

#### Scenario: Storage catches up

- **WHEN** step 12 saves after a retry and the pass remains at 12
- **THEN** current lag is zero, the peak remains at least two and the save duration includes retry time

#### Scenario: No save succeeds

- **WHEN** each attempted save fails
- **THEN** retain attempted sizes, elapsed times, failures and lag without fabricating a successful save

#### Scenario: Several gaps overlap

- **WHEN** two subjects fail and one package lookup fails, then a finalization is replayed
- **THEN** the numeric counts show two missed subjects and one failed lookup exactly once, without any names or paths

### Requirement: Finding usage explains the cost of each subject

Every new finding pass SHALL retain numeric usage by subject alongside its existing totals. Include turns, input, output, cache-read and cache-write tokens, actual model dollars, distinct files read, accepted findings, scope size and coverage state. Make counts available without reading private step content. Preserve old rows with an unknown breakdown.

#### Scenario: A turn closes its subject

- **WHEN** the last turn of a subject reads the same file twice and reports the same fingerprint twice
- **THEN** charge its usage to that subject before advancing, count one file and one accepted finding, and preserve the totals

#### Scenario: A shared incremental turn

- **WHEN** a permitted combined session serves multiple subjects
- **THEN** label shared attribution and allocate turns, tokens and money deterministically so the sum equals the original totals
- **AND** assign each accepted finding to one primary subject

#### Scenario: A committed step is replayed

- **WHEN** an acknowledgement is lost, a worker resumes, or a compatible rerun inherits earlier work
- **THEN** count each receipt once and distinguish inherited work from new dollar charges
- **AND** a delayed settlement updates the original attribution without duplicating the turn

#### Scenario: Private source and historical data

- **WHEN** an operator compares an interrupted new read with a historical row lacking subject usage
- **THEN** show the new measurements and leave the older breakdown unknown
- **AND** expose no paths, repository names, source, secrets, prompts or step contents through diagnostics

### Requirement: Source reading reports one numeric contract

The primary read SHALL report parse wall milliseconds, peak resident bytes of the reader child and all descendants,
files parsed, failed and reused, mapped symbols, resolved and unresolved imports and the static check candidate
count for the Inspection kind. The parent SHALL measure the child boundary and count results from the returned
Repository map and checks. Every read parses every selected file, so reused files SHALL be zero.

#### Scenario: A full read returns a map

- **WHEN** two files return three symbols, two resolved references and one unresolved reference
- **THEN** the Inspection row and trace contain those counts, two parsed files, no failures, no reuse and the measured
  child wall time and peak process-tree resident bytes
- **AND** the peak includes the source reader binary and the reader child at the same instant
- **AND** duplicate imports of the same target within one file count once and reverse edges contribute nothing

#### Scenario: The source reader replaces the earlier reader

- **WHEN** the source reader produces the map and the checks
- **THEN** telemetry, the benchmark and the admin reads keep every field they had

#### Scenario: An incremental read parses every selected file

- **WHEN** an incremental Inspection reads three files and its earlier map holds an unchanged entry for one of them
- **THEN** the counts are three parsed, zero reused and zero failed, with symbols and references counted over all three
- **AND** preview reads, rechecks and secondary indexes add nothing to the primary count

#### Scenario: A reader reports an individual file failure

- **WHEN** four eligible files produce three entries and one unread file
- **THEN** the row reports three parsed, zero reused and one failed even if a returned entry has no symbols
- **AND** a file excluded before parsing, a file with a syntax error and an unresolved import do not count as failed

#### Scenario: Candidate counts use the selected inspection kind

- **WHEN** Performance, Quality or Security finishes its static checks
- **THEN** the measurement counts bounded candidates before verification, with a measured zero if the checks found none
- **AND** Tech Stack counts the statically identified dependency candidates before release enrichment and verified
  actions

### Requirement: The benchmark measures every process the size limit depends on

The benchmark SHALL report the source reader binary's own peak beside its process tree's. Behind flags it SHALL run
reads in several slots at once and measure the static check children, the production snapshot child and the whole
container. A run without the flags SHALL print every field it printed before.

#### Scenario: The binary's own peak

- **WHEN** the benchmark reads a repository with the source reader
- **THEN** it reports the binary's peak resident bytes beside the process tree's
- **AND** the Inspection row, the trace and the admin reads gain no field

#### Scenario: Two slots

- **WHEN** the benchmark runs with two slots
- **THEN** it reports each slot's peak process-tree resident bytes and wall time
- **AND** in a container it reports the container's peak while both slots hold what a finding pass holds

#### Scenario: The snapshot child

- **WHEN** the benchmark measures the snapshot child
- **THEN** it packs the prepared selection, reads it through the production snapshot child and reports that child's
  peak resident bytes and wall time
- **AND** it writes nothing to storage

#### Scenario: A run without the new flags

- **WHEN** the benchmark runs as it did for the earlier reader
- **THEN** its JSON holds every earlier field and adds only the binary's own peak, so results before and after the
  source reader compare directly

### Requirement: Scaled Python reads preserve the current headroom

The offline benchmark SHALL exercise full Python syntax on whole files scaled to the current Inspection size limit. Preserve the existing workload, memory limits, time limits and result fields. Measure simultaneous reads in a production-sized container. A missing required measurement SHALL leave the result unverified.

#### Scenario: At the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of Python fixture input
- **THEN** record actual bytes, paths, symbols, imports, candidates, the binary peak, each reader process tree, snapshot child, applicable static checks and container peaks
- **AND** require every measured read and applicable check under 45 seconds, each limited process or tree below 384 MiB, and the container below half its configured memory including idle worker usage

#### Scenario: Scaling preserves Python work

- **WHEN** two copies contain the same packages and absolute imports
- **THEN** each copy resolves its own calls, including through package initializers
- **AND** the run cannot pass by skipping Python parsing, losing files, omitting expected evidence or counting a partial result as complete

#### Scenario: A limit is missed

- **WHEN** one slot exceeds the allowance even though the median passes
- **THEN** retain the failing measurements, identify the limiting process and require a corrected read at the original limit

### Requirement: Scaled Rust reads preserve the current headroom

The offline benchmark SHALL exercise full Rust syntax on whole files scaled to the current Inspection size limit. It
SHALL keep the workload, memory limits, time limits and result fields of the scaled Python read. It SHALL measure
simultaneous reads in a production-sized container. A missing required measurement SHALL leave the result
unverified. A missed limit SHALL be fixed in the reader, and the size limit SHALL NOT move.

#### Scenario: Rust at the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of Rust fixture input
- **THEN** record actual bytes, paths, symbols, imports, candidates, the binary peak, each reader process tree,
  snapshot child, applicable static checks and container peaks
- **AND** require every measured read and applicable check under 45 seconds, each limited process or tree below
  384 MiB, and the container below half its configured memory including idle worker usage

#### Scenario: Scaling preserves Rust work

- **WHEN** two copies hold the same Cargo workspace, its path dependencies and its facade
- **THEN** each copy resolves its own imports and calls, including a call through the facade's re-export
- **AND** a crate root, a `mod.rs` and any file that declares a module in another file keep their text, so every
  scaled module is still declared once
- **AND** the run cannot pass by skipping Rust parsing, losing files, omitting expected evidence or counting a
  partial result as complete

#### Scenario: A scaled read without Rust

- **WHEN** the scaled input holds no Rust file
- **THEN** the benchmark prepares the same files as before this requirement

#### Scenario: A Rust limit is missed

- **WHEN** one slot exceeds the allowance even though the median passes
- **THEN** retain the failing measurements, identify the limiting process and require a corrected read at the
  original limit

### Requirement: Scaled Java and Kotlin reads preserve the current headroom

The offline benchmark SHALL exercise full Java and Kotlin syntax on whole files scaled to the current Inspection size
limit. It SHALL preserve the existing workload, memory limits, time limits and result fields, and SHALL measure
simultaneous reads in a production-sized container. A missing required measurement SHALL leave the result
unverified. A missed limit SHALL be fixed in the reader, never by lowering the size limit.

#### Scenario: At the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of Java and Kotlin fixture input
- **THEN** record actual bytes, paths, symbols, imports, candidates, the binary peak, each reader process tree,
  snapshot child, applicable static checks and container peaks
- **AND** require every measured read and applicable check under 45 seconds, each limited process or tree below 384
  MiB, and the container below half its configured memory including idle worker usage

#### Scenario: Every language together

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the fixture repositories of every language with
  full support
- **THEN** every limit of the measurement holds for each Inspection kind
- **AND** a limit that this tree misses is fixed in the reader even if each language alone meets it

#### Scenario: Scaling preserves Java and Kotlin work

- **WHEN** two copies contain the same packages, each below its own build files
- **THEN** each copy resolves its own imports, same-package references and calls
- **AND** the run cannot pass by skipping Java or Kotlin parsing, losing files, omitting expected evidence or counting
  a partial result as complete

#### Scenario: The stored read baseline

- **WHEN** the benchmark stores the read baseline of the scaled snapshot
- **THEN** it records the stored map's size in bytes and its number of stored calls beside the other measurements
- **AND** the next run loads the map through the read history's check, and a map that the check rejects fails that run

#### Scenario: A limit is missed

- **WHEN** one slot exceeds the allowance even though the median passes
- **THEN** retain the failing measurements, identify the limiting process and require a corrected read at the
  original limit

### Requirement: Scaled PHP reads preserve the current headroom

The offline benchmark SHALL exercise full PHP syntax on whole files scaled to the current Inspection size limit. It
SHALL preserve the existing workload, memory limits, time limits and result fields, and SHALL measure simultaneous
reads in a production-sized container. A missing required measurement SHALL leave the result unverified. A missed limit
SHALL be fixed in the reader, never by lowering the size limit.

#### Scenario: At the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the PHP fixture
- **THEN** record actual bytes, paths, symbols, imports, candidates, the binary peak, each reader process tree,
  snapshot child, applicable static checks and container peaks
- **AND** require every measured read and applicable check under 45 seconds, each limited process or tree below 384
  MiB, and the container below half its configured memory including idle worker usage

#### Scenario: Every language together

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the fixture repositories of every language with
  full support, PHP among them
- **THEN** every limit of the measurement holds for each Inspection kind
- **AND** a limit that this tree misses is fixed in the reader even if each language alone meets it

#### Scenario: Scaling preserves PHP work

- **WHEN** two copies contain the same namespaces, each below its own `composer.json`
- **THEN** each copy resolves its own classes, facades and calls
- **AND** the run cannot pass by skipping PHP parsing, losing files, omitting expected evidence or counting a partial
  result as complete

#### Scenario: A limit is missed

- **WHEN** one slot exceeds the allowance even though the median passes
- **THEN** retain the failing measurements, identify the limiting process and require a corrected read at the
  original limit

### Requirement: Scaled C# reads preserve the current headroom

The offline benchmark SHALL exercise full C# syntax on whole files scaled to the current Inspection size limit. It SHALL
preserve the existing workload, memory limits, time limits and result fields, and SHALL measure simultaneous reads in a
production-sized container. A missing required measurement SHALL leave the result unverified. A missed limit SHALL be
fixed in the reader, never by lowering the size limit.

#### Scenario: At the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of C# fixture input
- **THEN** record actual bytes, paths, symbols, references, candidates, the binary peak, each reader process tree,
  snapshot child, applicable static checks and container peaks
- **AND** require every applicable check under 45 seconds, each limited process or tree below 384 MiB, and the container
  below half its configured memory including idle worker usage
- **AND** aim at 45 seconds for a measured read, accept up to 50 while other work loads the machine, and name each read
  over the goal in the telemetry guide

#### Scenario: Every language together with C#

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the fixture repositories of every language with
  full support
- **THEN** every limit of the measurement holds for each Inspection kind

#### Scenario: Scaling preserves C# work

- **WHEN** two copies contain the same namespaces, each below its own project files
- **THEN** each copy resolves its own types, partial types, usings and calls
- **AND** the run cannot pass by skipping C# parsing, losing files, omitting expected evidence or counting a partial
  result as complete

#### Scenario: A part of a split read

- **WHEN** a batch of a split read gets the other C# files for their declarations alone
- **THEN** the benchmark records the time and the memory of that batch beside the whole read

### Requirement: Scaled Vue and Svelte reads preserve the current headroom

The offline benchmark SHALL exercise Vue and Svelte separately and together with every fully supported
language for every kind at the current size limit. It SHALL preserve the workload, cold repeats, peak and
time measurements and limits of the earlier language runs. A missing measurement SHALL leave the result
unverified. A missed limit SHALL be fixed in the reader while keeping the size limit.

#### Scenario: Each workload at the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the Nuxt fixture, the SvelteKit fixture
  or the mixed tree in a production-sized container
- **THEN** report actual bytes, files, lines, symbols, imports, calls, candidates, elapsed times and peaks for
  the binary, each reader process tree, snapshot child, applicable static checks and container
- **AND** require every measured read and applicable check under 45 seconds, each limited process or tree
  below 384 MiB and the container below half its configured memory including idle worker usage

#### Scenario: Scaling preserves component work

- **WHEN** scaled copies use matching component names, aliases, routes and workspace imports
- **THEN** every project keeps complete components, valid script and template boundaries and its own bindings
- **AND** check representative symbols, template calls, original lines, candidates and eligible package uses
  against the unscaled tree
- **AND** lost files, cross-project matches, unexpected line fallbacks and partial reads cannot pass

#### Scenario: Only one slot or kind misses

- **WHEN** one repeat exceeds a limit or loses a required measurement while the median meets the limit
- **THEN** save the individual observations, identify the limiting or unmeasured process and require complete
  measurements at the original size before claiming headroom

### Requirement: Scaled Ruby reads preserve the current headroom

The offline benchmark SHALL exercise full Ruby syntax and Ruby templates on whole files scaled to the current Inspection
size limit. It SHALL preserve the existing workload, memory limits, time limits and result fields, and SHALL measure
simultaneous reads in a production-sized container. A missing required measurement SHALL leave the result unverified. A
missed limit SHALL be fixed in the reader, never by lowering the size limit.

#### Scenario: At the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the Ruby fixture
- **THEN** record actual bytes, paths, symbols, imports, candidates, the binary peak, each reader process tree,
  snapshot child, applicable static checks and container peaks
- **AND** require every applicable check under 45 seconds, each limited process or tree below 384 MiB, and the container
  below half its configured memory including idle worker usage
- **AND** aim at 45 seconds for a measured read, accept up to 50 while other work loads the machine, and name each read
  over the goal in the telemetry guide

#### Scenario: Ruby in the tree of every language

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the fixture repositories of every language with
  full support, Ruby among them
- **THEN** every limit of the measurement holds for each Inspection kind

#### Scenario: Scaling preserves Ruby work

- **WHEN** two copies contain the same constants, each below its own Gemfile
- **THEN** each copy resolves its own classes, mixins, templates and calls
- **AND** the run cannot pass by skipping Ruby parsing, losing files, omitting expected evidence or counting a partial
  result as complete
