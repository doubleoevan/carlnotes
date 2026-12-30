## ADDED Requirements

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
