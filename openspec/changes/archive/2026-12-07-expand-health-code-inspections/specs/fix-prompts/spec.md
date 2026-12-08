## ADDED Requirements

### Requirement: Fix guidance is prepared during the inspection

The accuracy pass or its immediate continuation SHALL prepare guidance for each new confirmed finding at xhigh on the inspection’s payer and model, using high only when xhigh is unsupported. Reuse compatible cached evidence. Include preparation in the inspection estimate, reservation and actual cost. Encrypt guidance with its finding.

#### Scenario: Changed code

- **WHEN** a recheck confirms the same issue but its implicated code changed
- **THEN** refresh its guidance against the new evidence once

#### Scenario: Unchanged code

- **WHEN** another module changed or only the commit SHA moved
- **THEN** reuse the existing guidance without a guidance call

#### Scenario: Free access

- **WHEN** an authorized reader opens, copies or exports individual, grouped or Fix all prompts
- **THEN** assemble the stored fields immediately with no model call, reservation or charge

#### Scenario: Historical finding

- **WHEN** old evidence has no new guidance
- **THEN** assemble the existing sketch without a paid backfill or mutation on read
