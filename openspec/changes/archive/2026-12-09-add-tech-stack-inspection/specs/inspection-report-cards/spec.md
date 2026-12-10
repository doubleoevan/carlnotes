# Spec Delta

## ADDED Requirements

### Requirement: Stack health grades replacements

The Tech Stack report card SHALL show Stack health on web, mobile and MCP. Apply the existing severity, hot path, inspected scope, dismissal, trend and score rules to Replace issues. Feature opportunities and informational changes SHALL carry no penalty.

#### Scenario: One replacement

- **WHEN** one verified open replacement, one dismissed replacement and three adoptions share a report
- **THEN** count only the open replacement toward Stack health, show the dismissal and link the issue from its subject
