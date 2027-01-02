# Spec Delta

## MODIFIED Requirements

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
