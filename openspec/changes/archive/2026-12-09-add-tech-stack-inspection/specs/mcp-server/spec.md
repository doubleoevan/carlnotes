# Spec Delta

## ADDED Requirements

### Requirement: Inspection tools preserve order and expose two read-only package change actions

The server SHALL retain existing names and relative order, including the report card tool. Append read_inspection_upgrades and read_upgrade_fix_prompt on both routes, with identical discovery for all callers. Check Topic visibility, binding, source rights and action ownership on every call. Require Fix Prompt permission for the second tool.

#### Scenario: List and prompt

- **WHEN** a permitted caller selects an action from a filtered page
- **THEN** return its selected format at the cited commit using the same rules as web and mobile

#### Scenario: Revoked access

- **WHEN** a member loses access after obtaining a cursor or action ID
- **THEN** return no restricted result, count or evidence on either route

#### Scenario: Bound Topic

- **WHEN** a caller supplies an action from a different Topic
- **THEN** refuse without disclosing its existence

## REMOVED Requirements

### Requirement: The five inspection tools follow every existing tool
**Reason**: The catalog already includes a report card read and gains two new reads.
**Migration**: Preserve deployed relative order and append the two read-only package change actions.
