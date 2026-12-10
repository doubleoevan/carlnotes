# Spec Delta

## MODIFIED Requirements

### Requirement: Stack health grades replacements

The Tech Stack report card SHALL show Stack health on web, mobile and MCP. Apply the existing severity, hot path, inspected scope, dismissal, trend and score rules to verified replacements and deprecations. Feature opportunities and informational changes SHALL carry no penalty.

#### Scenario: One replacement

- **WHEN** one verified open replacement, one dismissed replacement and three adoptions share a report
- **THEN** count only the open replacement toward Stack health, show the dismissal and link the issue from its subject

#### Scenario: An installed release is deprecated
- **WHEN** a verified open or reopened issue identifies a deprecated package or call
- **THEN** apply its severity once to the overall and Stack health scores even when the author has no recommended successor
