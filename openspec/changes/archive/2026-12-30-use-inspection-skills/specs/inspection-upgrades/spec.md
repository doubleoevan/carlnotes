# Spec Delta

## ADDED Requirements

### Requirement: A migration lists each crossed entry and its verified places
Tech Stack SHALL pair a migration entry with a verified action for the same registry, package, installed version and workspace only when the entry serves Tech Stack and its lower bound is above the installation and at or below the action's target. Include intermediate boundaries. Preserve runtime, peer, release and declaration checks. Keep the migration separate from current findings.

#### Scenario: A target crosses two changes
- **WHEN** an upgrade from 4 to 6 crosses entries starting at 5 and 6 and another starts at 7
- **THEN** list the first two in release order with their own source, reason, remedy and verified file, symbol and line locations
- **AND** show neither the third entry nor a current break attributed to the upgrade

#### Scenario: Different targets and a missing target
- **WHEN** workspaces choose different targets or a replacement has no verified version path for the same package
- **THEN** restrict each action to its own path and infer no migration from the latest available version alone

#### Scenario: No verified place
- **WHEN** a crossed entry has no affected site or its review was interrupted
- **THEN** distinguish a completed review with no observed use from incomplete coverage and invent no location

#### Scenario: Reader and coding agent
- **WHEN** a reader opens the change on web or mobile or selects the same action for a migration Fix Prompt
- **THEN** show the same entries and their affected places within the existing issue and prompt layout, respecting action order and permissions

### Requirement: Current incompatibilities belong to Tech Stack
Tech Stack SHALL accept a verified current issue at its actual file and line even without an upgrade target.

#### Scenario: An installed Zod operation throws
- **WHEN** a Tech Stack-only entry proves a changed operation at one use while another is safe
- **THEN** report the first operation as a current issue and leave the control clear
