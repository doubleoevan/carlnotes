# inspection-skills Specification

## Purpose
Give an Inspection checked knowledge about a package release while keeping the repository's dependency list private and each conclusion tied to visible code.

## Requirements

### Requirement: Match the direct dependency in its own workspace
An Inspection SHALL select entries in code from the local published catalog using the exact registry, canonical package
identity and installed version of each selected direct dependency. For an npm import the dependency SHALL be the one of
the nearest `package.json` that declares the package. Use Tech Stack's resolution and the registry's ordering for every
Skills language. Accept only verified metadata or an unambiguous binding. Loading Skills SHALL send no external request,
execute no example and disclose no names to a lookup service.

#### Scenario: Two workspaces and a lookalike
- **WHEN** two workspaces install different versions and another dependency has a similar name or the same spelling in
  another registry
- **THEN** match each installed version separately and give the lookalike no entry
- **AND** retain meaningful scopes, coordinates, case and Go major suffixes while accepting registry-defined aliases

#### Scenario: Unknown version or owner
- **WHEN** only a constraint, declared-only version, conflicting pins, unverified fork, ambiguous import or transitive
  dependency is available
- **THEN** withhold the unsupported match and explain unresolved direct dependencies in authorized coverage
- **AND** continue the ordinary Inspection without probing a registry or trusting a model's guess

#### Scenario: A package of the parent workspace
- **WHEN** a nested file imports a package that only a parent `package.json` declares, and a Skill has an entry for the
  installed version
- **THEN** the file is reviewed with that entry, and the other files of the repository keep their finished reviews

### Requirement: Use confirmed advice for the right kind and release
The Inspection SHALL use only active entries on the current Skill Topic assignment whose exact published revision has passing proof at a confirmed default-branch commit of carlnotes/skills. Require the Inspection kind and a valid lower-inclusive, upper-exclusive range. Keep the checked release distinct from the supported interval. Only Tech Stack may consider a later interval, exclusively for a verified migration crossing its start.

#### Scenario: Version boundaries
- **WHEN** an entry covers versions from 5.0 inclusive to 6.0 exclusive
- **THEN** include 5.0 and matching later releases below 6.0 for the listed kinds, exclude 6.0 and keep it out of current judgments on 4.x
- **AND** a newly published match reaches the next eligible Inspection without a build or deploy

#### Scenario: Ineligible publication
- **WHEN** a draft, unmerged check, failed proof, mismatched digest, unconfirmed commit, different kind or retired entry is present
- **THEN** exclude it from new work and keep a still-valid published predecessor when a replacement is pending

### Requirement: Preserve the record of actual use
Each Inspection SHALL retain its selected revisions separately from actual use. Record the Skill Topic, registry, package, installed version, entry revision, source and public commit of advice supplied to analysis or reused in a result. Preserve that record through recovery and later catalog changes. Limit private associations to the authorized Inspection.

#### Scenario: A publication changes between attempts
- **WHEN** a new release lands during a retry
- **THEN** keep one consistent selection, omit withdrawn advice from new dispatches and preserve completed citations at their original commit

#### Scenario: Work never starts
- **WHEN** a matching entry was only priced, skipped, or had no verified use
- **THEN** exclude it from the report's list of Skills used

### Requirement: Review every eligible use even without a lead
After the subject's ordinary work, the decision model SHALL review small groups of masked files with their applicable entries, leads and issues together. Split large sets newest first and require one outcome per pair. Include note facts when available. Read only authorized masked evidence with existing tools and require verified reports. A lead, import or entry alone cannot establish an issue.

#### Scenario: No lead or several subjects
- **WHEN** a file belongs to two subjects or no lead names the affected operation
- **THEN** review its use once per applicable entry and version, preserve subject attribution and count a verified issue once

### Requirement: Resume only unfinished or changed reviews
Reviews SHALL track completed entry revisions against scoped paths, content hashes, version bindings and consulted
evidence. Reuse valid positive and negative results without repeating a charge across retries and eligible later
Inspections. Never reuse them outside the authorized scope.

#### Scenario: An incremental read
- **WHEN** an entry is new, a file changes or a dependency changes version while source stays the same
- **THEN** review every newly due pair including unchanged files for a new entry, retain valid completed pairs and drop
  removed uses
- **AND** advancing the public commit alone with identical advice does not repeat a completed review

#### Scenario: A partial batch
- **WHEN** Stop, a failed call or lost acknowledgement interrupts a batch
- **THEN** preserve settled charges, verified reports and completed pairs exactly once, record incomplete work and leave
  untouched pairs due
- **AND** another Topic, repository, kind or incompatible policy cannot inherit the result

#### Scenario: A model switch
- **WHEN** the owner switches the model or the payer between two reads and no entry, file, binding or evidence changed
- **THEN** reuse every completed review and charge none of them again

#### Scenario: A new owner
- **WHEN** the Topic is taken over by another account between two reads and no entry, file, binding or evidence changed
- **THEN** reuse every completed review for the new owner and charge none of them again

#### Scenario: A review from before this rule
- **WHEN** an earlier release stored a completed review under the owner, model and payer of its own Inspection
- **THEN** find it by those three and reuse it, also after a model switch or a takeover

### Requirement: Settle only proved absences locally
Only a removed or moved import, export or option that is provably absent SHALL count as unused without analysis. A behavior change SHALL always reach the decision model.

#### Scenario: Indirect behavior or runtime
- **WHEN** an importer uses a helper, an alias hides the changed API or a package changes required engines
- **THEN** cover the helpers and the relevant Dockerfile, .nvmrc, engines field and CI setup and require affected with lines, not affected or unfinished for each pair
