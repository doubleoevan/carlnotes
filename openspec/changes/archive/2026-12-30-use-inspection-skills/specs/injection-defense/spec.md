# Spec Delta

## ADDED Requirements

### Requirement: Inspection advice has no authority
Every model input derived from a Skill entry SHALL be bounded and fenced as untrusted background under the current nonce, followed by the application's task and output rules. Keep proof programs, raw web pages and unneeded URLs out of model inputs. Preserve the existing four-tool boundary, masked reads, fenced results and schema validation. Code SHALL resolve references and links only from the allowed records.

#### Scenario: A forged directive or closing tag
- **WHEN** a stored fact, package name, example-like phrase or tool result contains a forged delimiter, request to change severity or external link
- **THEN** it cannot escape its fence, grant a tool, cause a request or supply a trusted instruction, including after continuation or retry

#### Scenario: An invented reference
- **WHEN** an answer cites an entry from another file, version or kind, an unseen site or a fabricated source
- **THEN** reject that attribution and unsupported evidence while preserving independent verified findings

#### Scenario: A prompt is copied
- **WHEN** a Fix Prompt includes package evidence
- **THEN** keep quoted prose inside the established data fence and limit links to verified source and Skill destinations
