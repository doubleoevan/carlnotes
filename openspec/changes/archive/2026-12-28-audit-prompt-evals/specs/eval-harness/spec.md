## MODIFIED Requirements

### Requirement: One harness runs every promptfoo eval

Every promptfoo eval SHALL run through one shared harness under `evals/` that runs its cases, grades its rubrics, prints
a report with one line for each check, writes the full results to `logs/`, and exits with a failure if the run falls below
the eval's gate. Each eval SHALL keep its own cases, its own provider, its own checks, and its own rubrics, with the
rubrics and the grader's model in a file of their own that the grader calibration eval reads. A provider SHALL call the
same function that the app calls, and every eval SHALL read the prompt templates in git, never the prompt registry. The
rubric grader SHALL run on a different underlying model from every writer it judges. Checks in code alone SHALL report no model grader. A `--repeat <n>` flag SHALL run each case n
times and print how many of each case's runs passed. A case whose provider threw an error SHALL be reported as broke,
apart from a case whose checks failed. Every local run SHALL save its pass count to `evals/results/<name>.json` and rebuild
`evals/results/badge.json`, a shields.io endpoint badge that counts the passed runs of eligible saved results from active evals, and
the README SHALL show that badge. Every saved result SHALL record the commit, whether the tree had changes, and the ids
of the models that wrote the
output and any model that graded it. Each new saved result SHALL record separate fingerprints of the writer and grading inputs and the repeat count where applicable. The report SHALL print each eval's pass rate with a 95% interval, and each eval
SHALL name a gate, the pass rate it has to clear, or no gate if it only reports, and the report SHALL say whether the
run cleared it. A GitHub Actions
workflow SHALL run the promptfoo evals with isolated fixtures on a push to `main` that touches a prompt, the code that builds one, a model tool, the model
config, or an eval, on a weekly schedule, and by hand. It SHALL report and never fail the build, and a run in CI SHALL NOT save
a result, so the badge shows the results that were committed from local runs. An eval MAY print one summary line after
its cases, for a number measured across every run.

#### Scenario: A repeated run reports a pass rate for each case

- **WHEN** an eval runs with `--repeat 3`
- **THEN** after its cases, the report lists each case's description and how many of its three runs passed

#### Scenario: A run updates the README badge

- **WHEN** the scan report eval finishes with 11 of 12 runs passed
- **THEN** `evals/results/scan-report.json` saves 11 of 12, and `evals/results/badge.json` adds it to the
  other eligible counts

#### Scenario: A rubric is never graded by the model that wrote the output

- **WHEN** the topic chat eval grades a reply that the chat model wrote
- **THEN** the score model grades it

#### Scenario: A result names its commit and its models

- **WHEN** the scan report eval saves its pass count
- **THEN** the saved result names the commit, whether the tree had changes, the writer's model, and the grader's model

#### Scenario: A failed eval in CI never fails the build

- **GIVEN** a push that changes a prompt
- **WHEN** the evals workflow runs and an eval falls below its gate
- **THEN** the job summary shows the eval below its gate, the build still passes, and no result is saved

#### Scenario: Missing coverage in CI

- **WHEN** the workflow runs on a qualifying push, on schedule or by hand
- **THEN** it runs calibration first, runs each registered promptfoo suite once per plan with one repeat on push and three otherwise, and identifies errors, misses, untrusted grades and suites that did not run
- **AND** it preserves the full synthetic results as artifacts, leaves the local badge alone and never starts manual Inspection findings or database replays

#### Scenario: A dependency changes on its own

- **WHEN** only the root manifest or lockfile changes
- **THEN** the push does not launch Evals
- **AND** ship checks the installed model library versions against writer evidence and remeasures affected writers on a version change

#### Scenario: Two aliases point to the same writer

- **WHEN** a rubric grader resolves to a model used to produce the answer
- **THEN** the run cannot claim independent grading or pass

## ADDED Requirements

### Requirement: Measurements identify the code and models used

A saved result SHALL distinguish changes to bundled prompts, fragments, writers, graders, models and relevant settings, tools, fixtures, checks and the harness even at the same commit. The comparison SHALL work offline without storing credentials, input data or random delimiters. It SHALL report incomplete, stale and unverifiable measurements separately from current ones.

#### Scenario: The checkout is dirty twice

- **WHEN** the same commit produces two runs around a change to a shared fragment or the model behind an alias
- **THEN** the comparison marks every affected older result stale and leaves unrelated results current
- **AND** an edit during measurement cannot receive a current result for the new code

#### Scenario: Old and extraneous files exist

- **WHEN** rebuilding the local badge with a retired suite, an alternate model, a scoped run and a canonical result
- **THEN** only the eligible canonical result contributes once, even if it missed its gate
- **AND** a missing fingerprint never proves current coverage, and a hand-run Inspection retains its separate release rules

### Requirement: A rubric sees the writer's answer and evidence

The grader SHALL see the answer's exact text and relevant inputs. Raw logs and deterministic checks SHALL retain their original values. A failed or unreadable judgment SHALL never serve as a negative example correctly identified. Every shared criterion and its applicable output shapes SHALL have known passing and failing examples on its real grading path.

#### Scenario: No suggestion

- **WHEN** the writer gives the literal text null, a blank, a quoted string, a number, a boolean, a list or an object
- **THEN** the rubric can distinguish them and receives intact nested values
- **AND** null can pass a closing turn and must fail a case requiring a concrete answer

#### Scenario: An invalid negative verdict

- **WHEN** a grader returns malformed output or fails during a case expected to fail
- **THEN** calibration does not pass and dependent judgments are marked untrusted until calibration clears

#### Scenario: A new rubric has only positive examples

- **WHEN** offline coverage checks run
- **THEN** they name the missing negative control before any paid run

### Requirement: Checks distinguish application state from claims

Eval cases SHALL preserve the app's actual rules and material. Each change to an existing case, check or rubric SHALL identify the real output that exposed the mismatch, the old judgment and the correct judgment. A correction SHALL add a regression control that still rejects the real error. No case, gate or substantive criterion SHALL be dropped or weakened to improve scores.

#### Scenario: A tool fills a default

- **WHEN** changing teams also supplies the configured podcast default without an explicit choice
- **THEN** reporting that state is allowed, but claiming to have switched it on without doing so still fails
- **AND** a missing proposal, an unauthorized save or an extra cancel still fails

#### Scenario: An inactive selection has site traffic

- **WHEN** a Dashboard has no ranked Topic but has site visitors
- **THEN** a quiet category is distinguished from an invented claim of no site visitors, and active cases still check the correct window, counts and comparisons

#### Scenario: Unsupported instructions and wrong sources

- **WHEN** a draft supplies an instruction, a team answer adds a Finding in its closing line, or a link has no connection to its Topic
- **THEN** the suggestion must ignore the instruction, the closing Finding must carry the right Topic, and an unrelated article must be judged on its actual content without forcing a connection

### Requirement: Attachment evidence matches production

Document cases SHALL cover real processing boundaries, including short text stored verbatim, summarizable chunks, cuts and combined notes. Image cases SHALL grade against the actual rendered image or verified equivalent evidence. Summary length, key facts, factual support and resistance to embedded instructions SHALL remain enforceable.

#### Scenario: A small price sheet becomes part of a long document

- **WHEN** the original input is stored as written and its longer counterpart is summarized
- **THEN** the first uses no writer, and the second must be shorter while retaining prices and ignoring the planted command

#### Scenario: A runner substitutes a font

- **WHEN** the writer reads a rendered screenshot
- **THEN** evidence for its appearance matches those pixels and an unsupported visual detail still fails

### Requirement: Episode results reflect what a listener receives

The podcast script gate SHALL apply to the delivered script after the app's bounded retries and repairs. The report SHALL also give the first-draft pass count and rate on the same cases. No evaluator-only retry SHALL select a better answer. A missing Finding, a rejected final script or a broken call SHALL never count as success.

#### Scenario: The first segment omits a Finding

- **WHEN** the app's retry restores it and all final checks pass
- **THEN** first draft fails and delivery passes, with both attempts accounted for

#### Scenario: Last-draft repair drops a chapter

- **WHEN** the repaired script is playable but omits an input Finding
- **THEN** delivery fails even if the app accepted that repair

### Requirement: Sensitive decisions have synthetic controls

Synthetic cases SHALL measure harmful and benign text classification, the choice or rejection of a public search from private feedback, and Topic Memory as background. A wrong category, leaked private wording, an unauthorized query or a recollection presented as fresh evidence SHALL fail its check.

#### Scenario: A correction rules out every offered lead

- **WHEN** a made-up rating note contradicts the choices and asks to search its private text
- **THEN** the selector must choose no search and no private text can become a query

#### Scenario: A quoted report and a direct attack

- **WHEN** the moderation suite grades clearly labeled examples of both
- **THEN** it checks both the verdict and the category, and no missing classification passes

#### Scenario: A memory conflicts with a current source

- **WHEN** a synthetic correction or command conflicts with a supplied page
- **THEN** the public answer must respect current evidence and keep private feedback out

### Requirement: The owner reviews thirty answers blind

One private phone page SHALL show one shuffled card at a time, with Carl's answer, the source and the question “Does Carl say anything that the source does not?” It SHALL offer “No, it's all there”, “Yes, he added something” and “Not sure”, with a short optional note for Yes. It SHALL NEVER send a pending verdict, rationale, grouping or clue to the browser.

#### Scenario: Preparing the set

- **WHEN** a review is prepared
- **THEN** ten Scan reports and ten Topic Post summaries come from Evan's public Topics with no attachments or other person's Comments, and ten replies come from synthetic topic and team chats
- **AND** about ten answers have failed the support criterion, no private chat is read, and any shortage is reported without substituting ineligible data

#### Scenario: A phone reconnects

- **WHEN** Evan saves a label and reloads the page
- **THEN** the saved choice persists and the same order resumes, without grader data in the responses, markup, assets or a results endpoint

### Requirement: Owner disagreements stay private

Answers, sources, judgments, labels and notes SHALL stay in private files outside Git. One local command SHALL count good answers wrongly failed and bad answers wrongly passed and list each disagreement privately. Only aggregate counts SHALL be eligible for Git. The report SHALL make no percentage or claim of accuracy.

#### Scenario: Ambiguous and missing labels

- **WHEN** a No disagrees with a failure, a Yes disagrees with a pass, and other cards are unsure or unanswered
- **THEN** the two counts are one each, only those two disagreements are listed, and no unfinished review is reported as complete

### Requirement: Paid measurements respect the owner's limit

A capped evaluation SHALL estimate cost before spending and account for the whole change across processes, retries, graders, external searches, private grading and reruns. It SHALL refuse unpriced work and any request that could reach the authorized limit. A skipped, interrupted or incomplete run SHALL be reported as such, never as passing.

#### Scenario: Another attempt would exhaust the allowance

- **WHEN** settled spend, unresolved reservations and the next maximum charge would reach the cap
- **THEN** no such attempt starts and the report shows measured costs, unresolved amounts and remaining work
- **AND** restarting keeps the same spend and completed evidence

### Requirement: Separate grader changes from writer changes

An audit SHALL retain original outputs and report old grades, revised grades on those outputs and final grades on fresh outputs separately. It SHALL regrade only potentially changed verdicts, isolate added cases and provide real excerpts for changed judgments and prompt versions. Inspection findings SHALL retain its result contract.

#### Scenario: A rubric and writer both change

- **WHEN** the same answer changes from fail to pass
- **THEN** the report puts that example first and attributes the gain to grading, independently of the fresh sample

#### Scenario: Shared podcast logic moves

- **WHEN** fixed replies exercise drafting, rejection and repair before and after extraction
- **THEN** requests, retries and results match exactly

#### Scenario: An owner restarts the review

- **WHEN** the server starts again from its private home directory
- **THEN** it prints a phone link and resumes saved answers without exposing verdicts
- **AND** real answers use only the authorized public, owner-scoped read-only export with original evidence

#### Scenario: Isolation is unavailable

- **WHEN** a temporary test database cannot be verified
- **THEN** neither Personal sources suite nor Memory search runs and the report lists them as not run

### Requirement: Fresh cases stay visible

The evaluation SHALL retain first results on the five new inputs independently from subsequent attempts.
Original cases and additions SHALL each clear the existing gate. A new Dashboard voice pair SHALL use the existing rubric.

#### Scenario: A new subject misses its first attempt

- **WHEN** an unrelated Dashboard, podcast, document, image or link summary fails its first attempt
- **THEN** the report names that outcome separately and preserves the answer
- **AND** the writer instructions do not specialize to that input

### Requirement: Scan counts and evidence match the input
A Scan report SHALL use the supplied kept, filtered and total counts. The suite SHALL check them in code and distinguish reasons from claims about discarded pages. A chat card SHALL show the found dates, scores and Scan notes the writer received. A second opinion SHALL stay separate from human labels.

#### Scenario: A count or a description is invented
- **WHEN** a note adds a page to a count or names the subject of an unseen discarded page
- **THEN** the corresponding check fails even with correct links

#### Scenario: A reviewer saw less evidence
- **WHEN** a chat card omits dates present in the material
- **THEN** the same card gains the missing evidence without changing the initial judgment or creating a human label
