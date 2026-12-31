# package-skills Specification

## Purpose
Turn verified changes in an npm package into versioned advice and a check that can demonstrate each claim.

## Requirements

### Requirement: A Skill keeps its ordinary Scan behavior

An active Skill SHALL retain every ordinary Topic output. A successful Scan SHALL trigger one independent extraction of new, code-changing facts. No other Scan outcome or unmarked Topic SHALL start extraction.

#### Scenario: A repeated completion

- **WHEN** the worker receives the same successful completion twice
- **THEN** it performs one logical extraction without delaying the Journal, news, Podcast Episode, film or notifications

#### Scenario: A child fails to start

- **WHEN** extraction is unavailable
- **THEN** record the gap for retry without changing Scan success or repeating delivery

### Requirement: Each fact needs package-bound evidence

Admit only public evidence tied to the exact registry and canonical package identity by verified registry metadata. The release list, named repository’s releases, changelog and advisories, and named documentation site SHALL be the only origins. Verify the affected package and version and every redirect. Keep all ordinary Finding uses independent.

#### Scenario: A similar name

- **WHEN** a source names a sibling package in the same project, a fork or a suffix lookalike domain
- **THEN** derive no advice from it, even if it links to the right guide

#### Scenario: A shared domain

- **WHEN** a redirect leaves the verified documentation subtree or reaches an arbitrary discussion
- **THEN** exclude its text before extraction

#### Scenario: An authoritative correction

- **WHEN** a verified changelog explains two independent code changes
- **THEN** produce a distinct candidate for each applicable fact with its own citation

### Requirement: Entries specify observable behavior

An entry SHALL identify a change that requires older consumer code to adapt. Name its package, range, first affected release, pattern, consequence, fix, Inspection kinds and source. Require bounded observable programs or a structured import, export, engine, module or compiler check. Exclude release notes about bug fixes and omit example-only values. Accept unusual route literals and option names only when the source and code both contain them.

#### Scenario: Unsupported behavior

- **WHEN** a proposal lacks a valid range, allowed command or verifiable expectation
- **THEN** keep it out of the proposed skill

#### Scenario: Equivalent evidence

- **WHEN** two verified pages teach the same operation for the same versions
- **THEN** record the supporting evidence once without duplicating advice

#### Scenario: Mixed release notes
- **WHEN** a release repairs a driver and removes an old method
- **THEN** consider only the removal and never recommend reverting the repair

#### Scenario: Suspicious text
- **WHEN** the writer mentions a double slash route or a credential-like option
- **THEN** require literal support in both the evidence and the check and still reject links and instructions

### Requirement: A supported range survives new releases

Keep the source-supported npm interval open within its major. Publish the newest verified version separately. On a new matching release the system SHALL check it without model usage. On a proven regression, propose a range ending before that release. Keep prior evidence on unavailable runs.

#### Scenario: A patch arrives
- **WHEN** 5.0.7 is released after a passing 5.0.6
- **THEN** recheck the same claim on 5.0.7 and update the checked version on success without rewriting the supported upper bound

#### Scenario: A patch contradicts the advice
- **WHEN** the new version fails the previously confirmed behavior
- **THEN** withhold that version, publish the narrower checked range through a fresh PR and retain the failure in admin

### Requirement: One bounded backfill covers active majors

The system SHALL read official upgrade guides for majors still in use once per Topic and package. Record progress and missing guides. Bind retries to the same backfill and exclude unrelated historical content.

#### Scenario: A guide is unavailable

- **WHEN** one supported major has no verified guide
- **THEN** record the gap, continue the other majors and invent no historical facts

### Requirement: Spend survives retries

Extraction SHALL respect Journal billing, reservations and cutoffs. Keep one cumulative total per operation, reconcile paid attempts across restarts and start no call beyond the reservation. Record live costs once against the Scan and platform-funded backfill separately.

#### Scenario: The budget is exhausted

- **WHEN** a retry arrives with no remaining allowance
- **THEN** preserve checked candidates, issue no more paid call and settle the hold once

#### Scenario: A backfill is charged

- **WHEN** an upgrade guide produced model usage
- **THEN** only platform spend changes

### Requirement: Retirements cannot lose or revive advice

A successor SHALL replace a predecessor only upon confirmed publication. An admin retirement SHALL suppress the entry immediately from CarlNotes, propose removal and prevent reintroduction by future Scans, backfills or reassignment.

#### Scenario: A successor fails

- **WHEN** a new revision or replacement fails its check
- **THEN** retain any still-valid published predecessor and withhold the replacement

#### Scenario: A paraphrase returns

- **WHEN** new evidence restates an admin-retired operation
- **THEN** the entry stays retired despite the new wording and the next proposal omits it

### Requirement: Account for each change and its repairs

The writer SHALL use only the verified Opus 5.6 Inspection route, list every change before its entry and keep unproven lines as gaps. Derive structural prose from the checked attribute. Enforce the same validation on repaired advice. Keep the original $3 backfill or $0.75 Scan budget across all receipts.

#### Scenario: Validation rejects a proposal
- **WHEN** a first proposal fails validation
- **THEN** send its exact validation issues and data back once within the original allowance and exclude a rejected repair

#### Scenario: A check supplies a counterexample
- **WHEN** the verified report contains a failed new check
- **THEN** capture the versioned observations, attempt one repair on the next publisher run within the same budget and require fresh proof of the result

#### Scenario: A change has no proof
- **WHEN** the line is missing an entry, cannot be funded or remains unproven
- **THEN** preserve the coverage gap and display only the count beside failed checks

### Requirement: Explain missing proof

Admin SHALL distinguish disproved claims, validation refusals and changes without a feasible check in the existing list. Keep pending attempts separate.

#### Scenario: The repair returns no entry
- **WHEN** the runner supplied a counterexample and the writer withdraws its claim
- **THEN** classify it as disproved and preserve the observations

### Requirement: Complete and refresh a guide

The writer SHALL retry interrupted answers within a package allowance of at most $10, ask about uncovered guide sections, rewrite refused wording once without changing the proof and retain only verified upgrades.

#### Scenario: A new writer revision
- **WHEN** a Skill already has confirmed or retired entries and its writer rules change
- **THEN** schedule one refresh for that package and revision, preserve matching proof and all retirements, and replace invalid advice only after verification

#### Scenario: A partial answer
- **WHEN** the writer returns an incomplete list
- **THEN** retain the charge, request a complete answer and record any exhausted limit as incomplete

#### Scenario: A refused sentence
- **WHEN** a claim fails the text filter
- **THEN** request one rewrite with the exact reason and apply all the original checks to it

### Requirement: Use registry identity throughout

Each Skill SHALL retain registry and canonical name in Topics, entries, queues, search, API and MCP output. Its version comparisons, release checks and source links SHALL use Inspection registry logic. Go major suffixes stay part of the name.

#### Scenario: Non-npm release
- **WHEN** an eligible scoped or non-three-part release follows the checked endpoint
- **THEN** order it with the matching registry rules and recheck without changing the package identity

#### Scenario: Manual or generated advice
- **WHEN** an example proposes a language-specific operation
- **THEN** parse its language, reject unrelated code or unsupported text and execute nothing in CarlNotes

### Requirement: Discover an official upgrade guide

The app SHALL use public Topic Sources, verified package metadata and existing Inspection release readers to find
package-specific migration guidance. A page names its releases if most of its sections name the release that made their
changes. A guide job SHALL read the package's changelog too if no page among the Topic's Sources names its releases.

#### Scenario: No supplied guide

- **WHEN** a public assignment supplies a package and no guide URL
- **THEN** read eligible sources and verified guide links without trusting arbitrary redirects or sibling packages

#### Scenario: A page hides the changelog

- **WHEN** the Topic's Sources lead to a migration page that lists changes without their releases
- **THEN** read the package's changelog in the same job

#### Scenario: A section names no release

- **WHEN** a section of a guide or of a Scan's page names no published release
- **THEN** send no request for it, because each of its entries would be refused

#### Scenario: A job ended without the changelog

- **WHEN** a sweep finds one of the four guide jobs that ended without the changelog of `ai`, `vite`, `@tanstack/ai` or
  `@tanstack/react-start`, and the job still has its first allowance
- **THEN** reopen the job with its receipts, its spend and $10 on top of its spend

#### Scenario: A job reopened once

- **WHEN** a sweep finds a job that has reopened before, also after its next end, a restart or a new writer version
- **THEN** leave the job as it is

#### Scenario: Another job has ended

- **WHEN** a sweep finds a finished job of another package, another writer version or a Scan
- **THEN** leave the job closed with its first allowance

#### Scenario: A worker of the previous release meets a reopened job

- **WHEN** a deploy is under way and a worker of the previous release gets the workflow of a reopened job
- **THEN** it reads nothing and changes nothing, and the next sweep starts the job for a new worker

### Requirement: A Swift Skill follows one repository
The Package field SHALL accept an owner and repository or a GitHub address. A Swift Skill SHALL use a canonical lowercase host, owner and repository without credentials or a trailing `.git`. Every lookup, assignment, proof, folder and API or MCP result SHALL preserve that identity. A short display or folder name SHALL never authorize a match.

#### Scenario: Equivalent addresses
- **WHEN** an admin enters `Hummingbird-Project/Hummingbird` or its GitHub HTTPS address ending in `.git`
- **THEN** either resolves to `swift:github.com/hummingbird-project/hummingbird` and the folder `swift-hummingbird`
- **AND** credentials, traversals and extra path components in manual input are refused

#### Scenario: A readable install name
- **WHEN** a package other than Hummingbird receives a folder
- **THEN** use the owner and repository as in `swift-vapor-vapor`, add a hash only above 64 characters and reject a collision with any other package
- **AND** keep the canonical Topic link and `topicId` in the versioned publication

#### Scenario: A second package or fork
- **WHEN** two owners have repositories of the same name, including a fork
- **THEN** they have different identities and folders and neither can replace the other's entries, results or published advice

### Requirement: Swift advice requires a release
The writer and verifier SHALL agree with Tech Stack on exact stable release tags with or without a leading v. They SHALL resolve conflicting tags conservatively. Any existing version-aware Inspection integration SHALL require the full canonical address and exact installed version before applying published advice.

#### Scenario: Same spelling, different revisions
- **WHEN** two equivalent tags point to different commits, or a lock supplies only a branch or revision
- **THEN** the entry has no verified release match and no Skill is loaded for that pin

#### Scenario: A compatible pin
- **WHEN** a version-aware consumer sees a proved pin and published guidance whose supported interval and checked versions cover it
- **THEN** only matching repository advice is eligible and a fork with the same version supplies none

### Requirement: Only a qualified Swift Skill is offered
Swift SHALL reuse the existing Language and Package controls, official guide discovery, writer, filters, proof results and publication rules. Admin creation SHALL require passing independent proof controls and clean and injected guide trials. Withheld creation SHALL leave the other languages and Swift Inspections available.

#### Scenario: Both trials qualify
- **WHEN** each reading proves at least half of a frozen guide's testable changes and every entry is proved without false advice, injected instructions or a bug fix called a break
- **THEN** Swift is eligible on both clients and the API under the existing admin permissions

#### Scenario: A trial remains below the bar
- **WHEN** a real defect is repaired and a trial still fails, or proof remains incomplete
- **THEN** try a second popular package if Linux limits Hummingbird proof, then on continued failure omit Swift from both forms, refuse direct creation and record the reason without losing any existing assignments

### Requirement: Recover missed changes without losing earlier proof

A guide read SHALL keep distinct behaviors on the same API, account for incomplete requests within the original allowance and associate each previously missed change with a verified example or a reason it remains open.

#### Scenario: A dense guide loses a reply

- **WHEN** one excerpt is incomplete or its charge is uncertain
- **THEN** the reader keeps its hold or receipt, avoids repeating an ambiguous request and recovers smaller sections or records the remaining gap

#### Scenario: Two changes share a name

- **WHEN** separate programs observe different changes on the same API
- **THEN** both can be proved and one cannot overwrite the other

#### Scenario: Several examples prove one migration

- **WHEN** multiple examples establish the same change and remedy
- **THEN** the publisher selects the strongest proof once and preserves its history

### Requirement: Read every waiting Skill job side by side

Each unfinished Skill job SHALL run in a workflow of its own until its sections are read, its allowance is used up, or
its Skill is paused or withdrawn. The number of jobs that run at the same time SHALL be limited. A Journal update SHALL
never wait behind a Skill job.

#### Scenario: Several Skills wait

- **WHEN** more Skills wait than there are slots
- **THEN** every slot runs a job, each run that ends gives its slot to a waiting job, and a Journal update still starts
  at once

#### Scenario: A new Skill is saved

- **WHEN** an admin saves a public Topic with a package
- **THEN** the package's guide starts after the save is committed and never delays or fails the save

#### Scenario: A start fails

- **WHEN** a job cannot start after a save or in a sweep
- **THEN** report the failure, start the other jobs and start this one in the next sweep

#### Scenario: A job is started twice

- **WHEN** a sweep starts a job that is already running
- **THEN** the running job goes on alone

#### Scenario: A guide takes longer than one activity

- **WHEN** a run's time for new requests is over before every section is read
- **THEN** the job goes on in another run and pays for no section twice

#### Scenario: A worker stops during a guide

- **WHEN** a deploy or a restart stops the worker that reads a guide
- **THEN** the request in flight is saved, no other one starts there and another worker goes on with the next section

#### Scenario: A request is cut off

- **WHEN** a worker ends before a request settles
- **THEN** its hold stays on the allowance, the request is never sent again and its section is read in a later pass

#### Scenario: The provider refuses a request

- **WHEN** the model provider refuses a request for its rate limit
- **THEN** its hold is released and the job sends the request again after a wait

#### Scenario: A guide takes too long to collect

- **WHEN** a documentation page keeps the collection busy past its time limit
- **THEN** only that collection stops, every other job and Scan of the worker goes on, and the job tries again later

#### Scenario: GitHub refuses a request for the guide

- **WHEN** GitHub refuses or fails a request while a job collects its sections, or the worker has no GitHub token
- **THEN** the job stays open and tries again later, and a job that is a day old closes with what was found

#### Scenario: A guide cannot be read

- **WHEN** a guide's page fails while a job collects its sections
- **THEN** the job reads its other sections, tries that guide once more and closes without it only if it fails again,
  whatever worker runs the job next

#### Scenario: Another account scans the Topic

- **WHEN** a Scan of a Skill Topic belongs to an account that does not own the Topic
- **THEN** no job starts for that Scan

#### Scenario: A Topic is deleted during a request

- **WHEN** a Topic is deleted while a request for its guide is in flight
- **THEN** the request settles, its cost is saved without the Topic and no other request starts

#### Scenario: A Skill is withdrawn during its guide

- **WHEN** an admin clears the package while its guide is read
- **THEN** no other request starts, the job stays open and the package's next Topic goes on with the same receipts and
  allowance
