# Spec Delta

## MODIFIED Requirements

### Requirement: Fix guidance is prepared during the inspection

The accuracy pass or its immediate continuation SHALL prepare guidance for each new confirmed finding at xhigh on the
inspection’s payer and model, using high only when xhigh is unsupported. Reuse compatible cached evidence. Include
preparation in the inspection estimate, reservation and actual cost. Encrypt guidance with its finding. Each of the
Performance, Quality, and Security guidance prompts SHALL splice one prompt fragment that asks for the function the fix
changes and one default fix, gives an alternative only as "Only if <condition>, <alternative> instead.", and describes a
measurement as a local fixture at a size that shows the cost with the rows read, queries, bytes, and time, production
numbers being optional context at most.

#### Scenario: Changed code

- **WHEN** a recheck confirms the same issue but its implicated code changed
- **THEN** refresh its guidance against the new evidence once

#### Scenario: Unchanged code

- **WHEN** another module changed or only the commit SHA moved, and no eligible Security issue needs missing expected behavior
- **THEN** reuse the existing guidance without a guidance call

#### Scenario: Free access

- **WHEN** an authorized reader opens, copies or exports individual, grouped or Fix all prompts
- **THEN** assemble the stored fields immediately with no model call, reservation or charge

#### Scenario: Historical finding

- **WHEN** old evidence has no new guidance
- **THEN** assemble the existing sketch without a paid backfill or mutation on read

#### Scenario: Guidance names one fix and a local measurement

- **WHEN** guidance is prepared for a confirmed Performance, Quality, or Security finding
- **THEN** the prompt asks for one default fix, an alternative only as "Only if <condition>, <alternative> instead.",
  and any measurement as a local fixture with its rows read, queries, bytes, and time

#### Scenario: An older Security issue lacks expected behavior

- **WHEN** the next Security Inspection encounters an eligible open or reopened issue with guidance alone, on unchanged evidence
- **THEN** attempt enrichment only once per evidence digest and prompt version within the normal allowance and reuse completed work on retry
- **AND** store a confirmed safe pair together or change nothing on the issue. Retry only provider failure, deferring calls without allowance
- **AND** skip historical backfill for fixed, dismissed and marked fixed issues

#### Scenario: The cited evidence changed

- **WHEN** an issue has guidance but its evidence digest has changed
- **THEN** judge it normally, recording a contradiction or leaving a missing answer unresolved
- **AND** on confirmation replace guidance and digest together, including expected behavior when valid

## ADDED Requirements

### Requirement: Confirmed Security guidance defines observable behavior

The same Security Opus call SHALL provide optional expected behavior for each confirmed eligible issue. It SHALL give one public-safe test name of at most 120 characters stating what holds for every input and two to six distinct cases. Each case SHALL name an input class and observable outcome. At least one SHALL refuse an unsafe effect and one SHALL preserve intended behavior.

#### Scenario: Insufficient evidence

- **WHEN** a test would rely on an invented message, status code or bound, including regex work limits
- **THEN** return no expected behavior and keep the existing steps

#### Scenario: A blanket refusal would hide a broken fix

- **WHEN** a fix blocks all requests
- **THEN** at least one required case fails because a permitted input must still give its specified result

#### Scenario: A credential or other excluded type

- **WHEN** the type is hardcodedSecret, insecureRandomness, weakPasswordHashing or brokenCryptography, the issue is unconfirmed or the kind is outside Security
- **THEN** no expected behavior or test form is attached

#### Scenario: Unsafe output

- **WHEN** any part includes a secret, exploit, payload, attack step, external target, private reference or instruction, or lacks a valid contrast between outcomes
- **THEN** discard that whole addition before persistence or display and keep the safe fix available

### Requirement: Test form follows verified package ownership

During the Inspection code SHALL store one form with the expected behavior. Choose property-based testing for an applicable built-in generator or an exact supported library declaration attributable to the owning package in its manifest or lockfile. Otherwise choose one test per case. Selection SHALL make no model or network request or change selection, quote, score, policy key or baseline. Lockfiles serve only as local metadata.

#### Scenario: Two workspaces share a lockfile

- **WHEN** only one package declares the library and another has a similar name, an indirect dependency or ambiguous ownership
- **THEN** choose generated inputs only for the verified owner and cases for the other package

#### Scenario: A built-in generator

- **WHEN** a Go file uses a toolchain with fuzz tests
- **THEN** choose propertyBased with fuzz seeds for every test case so plain go test exercises them. Use testCases for the fallback form

### Requirement: Security Fix Prompts retain each proof test

Both formats and all exports SHALL give expected behavior its own field with every case and the stored form. In testFirst order the coding agent SHALL verify the weakness, name the proof test with the sentence, cover all cases in that form, confirm failure for the stated reason, make the smallest fix, show the same test and affected tests pass, then report. Reads SHALL require no model, GitHub access, write or charge.

#### Scenario: Different expectations share a fix

- **WHEN** a selection, status export or Fix all groups several locations, including a location without expected behavior
- **THEN** keep every location's fields and applicable test instruction, the shared fix, order, limits and final table
- **AND** require generated inputs in each class for the property form and a separate test case per class for the cases form

#### Scenario: Old guidance

- **WHEN** no expected behavior exists
- **THEN** preserve the original prompt text byte for byte, including any rotation guidance and the GitHub issue format's private tracking line
