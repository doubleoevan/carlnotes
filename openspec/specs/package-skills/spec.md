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

Admit only public evidence tied to the exact npm identity by verified registry metadata. The release list, named repository’s releases, changelog and advisories, and named documentation site SHALL be the only origins. Verify the affected package and version and every redirect. Keep all ordinary Finding uses independent.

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

An entry SHALL name the package, npm version range, code pattern, consequence, fix, applicable Inspection kinds and evidence link. It SHALL contain two small bounded programs with one value, error or type diagnostic for the trusted runner to compare, or a structured test of a missing import, removed export or engines field. Record the first affected version for a claimed change.

#### Scenario: Unsupported behavior

- **WHEN** a proposal lacks a valid range, allowed command or verifiable expectation
- **THEN** keep it out of the proposed skill

#### Scenario: Equivalent evidence

- **WHEN** two verified pages teach the same operation for the same versions
- **THEN** record the supporting evidence once without duplicating advice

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
