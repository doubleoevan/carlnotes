# Spec Delta

## MODIFIED Requirements

### Requirement: Privacy identifies inspection providers and customer credentials

Privacy SHALL identify the recipients and purposes of code, chat, episode audio, inspection email and public lookups.
It SHALL distinguish CarlNotes' model access from customer credentials and the terms that apply to each. Privacy, Trust’s AI providers and subprocessors, the security FAQ and the inspection guide SHALL agree on released code recipients, purposes, retention and training terms.

#### Scenario: CarlNotes supplies the model access

- **WHEN** a customer reads the provider disclosures
- **THEN** they identify Anthropic for every inspection kind, with up to 30 days of retention and no model training
- **AND** they identify OpenAI when a GPT model is selected, preserving its image moderation disclosure
- **AND** they identify Claude Opus through Anthropic for platform-paid Security chat and Fireworks AI for other
  platform-paid inspection chat
- **AND** they identify Google for inspection episode audio
- **AND** they explain that Anthropic receives cited evidence for platform guidance and rechecks even when another provider finds issues

#### Scenario: A customer supplies credentials

- **WHEN** a customer reads how their Anthropic, OpenAI, AWS Bedrock or Google Vertex credentials apply
- **THEN** Privacy says every model call on their code, including chat, uses their account under their terms
- **AND** episode audio remains distinct from calls that read code

#### Scenario: Email and public lookups

- **WHEN** a customer checks what leaves CarlNotes
- **THEN** Privacy names Resend for inspection emails and lists the finding titles, Topic link and podcast episode
  cover, title and link for private repositories
- **AND** it names Exa for public README links and package names in public chat searches, and the npm registry and the
  Go module proxy for version checks of public package and module names

#### Scenario: The owner selects a platform reader

- **WHEN** the owner chooses Claude or GPT
- **THEN** identify Anthropic or OpenAI as the reader and explain that Claude can still review evidence when GPT reads
- **AND** add no consent step, notice or dialog

#### Scenario: A reader compares retention

- **WHEN** a reader compares Privacy and Trust
- **THEN** disclose Google’s 55 days for paid API abuse monitoring and Fireworks’ account-only prompt cache of up to 24 hours
- **AND** explain applicable legal and abuse exceptions and distinguish general model training from abuse detection

#### Scenario: A release includes only some candidates

- **WHEN** a proposed provider lacks a passing result
- **THEN** exclude its proposed use from the provider and subprocessor lists
- **AND** retain existing Google and Fireworks purposes and refresh visible revision dates on changed pages

#### Scenario: The owner deletes a Topic

- **WHEN** the owner reads the deletion answer in the FAQ
- **THEN** separate CarlNotes deletion and backup periods from each provider’s retention and remove any blanket 30-day claim that conflicts with a longer period
