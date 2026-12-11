# Spec Delta

## ADDED Requirements

### Requirement: The Health Code Inspection page explains the Security inspection

The Health Code Inspection page SHALL explain what the Security inspection checks in its six subjects and what it
leaves out, the severity rubric, that a Security Topic is private or invite only, that its issues, episodes and films
follow the Topic's access like any private Topic, that only Claude Opus reads the code, and that Security fix prompts
are test first.

#### Scenario: A reader looks for Security

- **WHEN** a reader opens the Health Code Inspection page
- **THEN** a Security section lists the six subjects, the visibility rule, the model rule and a test-first fix prompt
  example with a redacted secret

#### Scenario: Own keys

- **WHEN** a reader looks up own keys for Security
- **THEN** the page says Security runs on Anthropic, Bedrock or Vertex keys with Claude Opus and never on an OpenAI key

### Requirement: The plans docs page shows Security availability

The plans and limits page SHALL show the Security row as monthly on Enterprise, weekly on Growth and on every push to
the default branch on Scale, and SHALL match the plans page's Feature windows, including the “(soon)” suffix while
Security is unavailable.

#### Scenario: After launch

- **WHEN** Security's availability flag turns on
- **THEN** the docs row and the Feature windows both drop “(soon)” in the same change, and the comparison test passes
