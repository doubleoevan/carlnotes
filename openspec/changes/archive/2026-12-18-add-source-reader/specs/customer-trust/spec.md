# Spec Delta

## MODIFIED Requirements

### Requirement: Privacy identifies inspection providers and customer credentials

Privacy SHALL identify the recipients and purposes of code, chat, episode audio, inspection email and public lookups.
It SHALL distinguish CarlNotes' model access from customer credentials and the terms that apply to each.

#### Scenario: CarlNotes supplies the model access

- **WHEN** a customer reads the provider disclosures
- **THEN** they identify Anthropic for every inspection kind, with up to 30 days of retention and no model training
- **AND** they identify OpenAI when a GPT model is selected, preserving its image moderation disclosure
- **AND** they identify Claude Opus through Anthropic for platform-paid Security chat and Fireworks AI for other
  platform-paid inspection chat
- **AND** they identify Google Gemini for inspection episode audio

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
