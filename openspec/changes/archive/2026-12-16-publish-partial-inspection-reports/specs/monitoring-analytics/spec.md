# Spec Delta

## ADDED Requirements

### Requirement: Each failed activity attempt has an actionable error

Configured production workers SHALL send one Sentry error per failed activity attempt, including intermediate attempts. Retain the safe application message and verified CarlNotes stack frame filenames and functions. Remove all untrusted directories, source lines and customer data. Preserve safe stage and error classification for an untrusted exception.

#### Scenario: The next attempt succeeds

- **WHEN** two attempts fail before a third succeeds
- **THEN** the two failures each have one event with a message, activity and attempt number, even if both fail identically

#### Scenario: A mixed exception reaches transport

- **WHEN** an application error includes a secret, private repository name, customer path and first-party frame
- **THEN** the outgoing error retains the safe message, application filename and function without any secret, repository data, prompt or source code in any field

#### Scenario: An attempt disappears

- **WHEN** the workflow observes a timeout or lost heartbeat without a worker exception
- **THEN** report the observed failure once with a safe cause without fabricating stack frames

### Requirement: Failed and error-partial Inspections send one terminal event

For each Inspection that fails or ends partial on an error, configured monitoring SHALL receive one terminal Sentry event with a bounded primary reason, kind and actual dollars spent. Exclude inherited spend. Distinguish this event from attempt errors, retry logs and checkpoint warnings.

#### Scenario: Several stages fail

- **WHEN** a Performance inspection spending 32.07 dollars publishes with two error reasons and finalization replays
- **THEN** one terminal event names the kind, primary reason and 32.07 dollars while metrics include both reasons

#### Scenario: A failed pin

- **WHEN** an Inspection fails with zero spend
- **THEN** send one terminal event with the cause and zero dollars

#### Scenario: An expected limit

- **WHEN** only a size limit, owner stop or Budget stop leaves coverage incomplete
- **THEN** send no error-partial event

## MODIFIED Requirements

### Requirement: One stage's repeated error is reported ten times an hour

Outside distinct activity attempts and Inspection terminal events, a failure the app reports with its stage SHALL be sent to Sentry at most ten times an hour per process for the same
stage and message, and the reports past that SHALL be counted and skipped. The first report of the next hour SHALL
include how many the hour before skipped. A distinct error SHALL have its own count, and the counts SHALL be bounded at
a thousand errors per process, the oldest dropped first, so an incident that repeats one error thousands of times spends
little of the Sentry quota and hides no new error. The report that reaches the limit SHALL also send one `error-loop`
threshold warning naming the stage, as the performance-telemetry capability states, so a looping error notifies through
the alert on threshold warnings, where the ten reports alone stay under an error rate alert. The sweep is a new process
on every run, so a report from the sweep SHALL first take a one-hour slot in Redis for its stage and message. It SHALL
be sent only if it takes the slot or if Redis cannot say.

#### Scenario: An incident repeats one error

- **WHEN** one stage reports the same ordinary error five hundred times in an hour
- **THEN** ten reports reach Sentry, and the next hour's first report of it says 490 were skipped

#### Scenario: A new error still reports

- **WHEN** a different error is reported in the same stage during that hour
- **THEN** it reaches Sentry

#### Scenario: A looping error sends one threshold warning

- **WHEN** one stage's tenth report of the same error in an hour reaches Sentry from one process
- **THEN** that process also sends one `error-loop` warning naming the stage, and no second one that hour

#### Scenario: The sweep reports one failure once an hour

- **WHEN** sixty sweeps in one hour each fail the same stage with the same message
- **THEN** the sweep that takes the hour's slot reports it, and the other fifty-nine report nothing

#### Scenario: Redis down does not silence the sweep's report

- **WHEN** a sweep stage fails while Redis is unreachable
- **THEN** the sweep reports the failure

### Requirement: Inspections distinguish attempts, visible results and outcomes

PostHog SHALL record a completed GitHub App connection, repository check, estimate shown, start, stop, success, failure with bounded reason and inspection podcast recording. It SHALL distinguish the report card view, successful Fix Prompt copy and text export, and accepted Inspection Finding actions. No payload SHALL include repository details, a Fix Prompt or Inspection Finding text.

#### Scenario: A customer checks an Inspection before starting

- **WHEN** grants are saved, a repository check completes and an estimate appears twice through a redraw
- **THEN** the connection, check and one visible estimate are counted separately and no start is reported yet

#### Scenario: Dispatch and termination have separate results

- **WHEN** creation, manual or scheduled execution starts and subsequently succeeds, stops or fails
- **THEN** one start and one applicable publication or failure event are emitted with the trigger, inspection kind and approved reason where relevant
- **AND** a rejected reservation or failed dispatch with a failed Inspection row reports the failure without fabricating a start

#### Scenario: A person acts on an Inspection Finding

- **WHEN** a report appears, a Fix Prompt copy succeeds, a text export is handed off or an Inspection Finding is marked fixed, dismissed, restored or rated
- **THEN** the corresponding view, copy, export or changed status event is counted once on each supported path
- **AND** an MCP read, clipboard rejection, cancelled share or refused status write cannot produce a successful client event

#### Scenario: An owner stops paid work

- **WHEN** an authorized stop produces a partial report
- **THEN** track the stop action and one succeeded outcome without counting a failure or duplicate publication

### Requirement: Every telemetry output uses a closed vocabulary

All telemetry SHALL use approved identifiers, kinds, counts, durations, reasons and public hostnames. Sentry errors can retain sanitized first-party messages and verified CarlNotes frame filenames and functions. Exclude customer code, paths, symbols, issue text, private repository names, secrets, prompts and other customer data at every depth. Telemetry failure SHALL leave the action unchanged.

#### Scenario: A short secret appears in an unexpected field

- **WHEN** a client, worker or API event contains a short email, a path, SQL, private name, token, prompt or nested content under any key
- **THEN** the final outgoing payload has none of those values, even in stack frames, breadcrumbs, messages, log attributes, URLs, metrics or SDK context

#### Scenario: A client cannot initialize or flush

- **WHEN** telemetry configuration is missing, a serializer throws or a vendor times out
- **THEN** no unsafe fallback payload is sent and the original action, error handling, job exit and persisted numeric observations remain intact

### Requirement: Server and worker logs are deliberately structured

Configured production API, web server and worker processes SHALL send sanitized structured Sentry Logs linked to their active trace where available. They SHALL suppress arbitrary console output, redact before sending, retain general error throttles outside per-attempt and terminal reports and bound shutdown flushes. Nonproduction and unconfigured processes SHALL send no logs.

#### Scenario: A worker reports a failed stage

- **WHEN** an activity logs a structured outcome and also prints a diagnostic containing customer text
- **THEN** only the safe structured outcome reaches Logs, with the permitted stage and reason

#### Scenario: Worker output

- **WHEN** a production worker records retry and outage operations with a trace
- **THEN** sanitized records reach Sentry Logs with trace linkage, while raw console data does not
