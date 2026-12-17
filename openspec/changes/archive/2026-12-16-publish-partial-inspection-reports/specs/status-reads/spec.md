# Spec Delta

## ADDED Requirements

### Requirement: The Inspection poll ends at report publication

The page SHALL stop polling report status at success even if recording or rendering continues. Refresh media separately without reopening a completed report. Stop media checks at terminal or skipped media.

#### Scenario: Report ready before the episode

- **WHEN** a poll returns succeeded while recording or rendering is pending
- **THEN** refresh the page once, show verified issues and partial reasons and stop polling Inspection status

#### Scenario: Media appears later

- **WHEN** an episode publishes or a film starts rendering after the report
- **THEN** show the episode when available and use the existing film status interval without polling the Inspection again

## MODIFIED Requirements

### Requirement: A topic page polls its Inspection's status while the Inspection is running

The topic page of an inspection Topic SHALL poll the Topic's Inspection status read while its latest Inspection's
status is `running`, on web and mobile, every 10 seconds for every reader. The poll SHALL keep that one interval until
the status leaves `running`. The page SHALL show the stage that each poll returns and SHALL read its page once when
the status leaves `running`, so the new report and its Inspection Findings show with no reload. A `failed`
status SHALL stop the poll.

#### Scenario: The first poll comes after 10 seconds

- **WHEN** the Topic's owner starts an Inspection from the topic page
- **THEN** the page sends its first status read 10 seconds later

#### Scenario: The interval stays at 10 seconds

- **GIVEN** a topic page that has shown one Inspection as `running` for an hour
- **WHEN** the page polls again
- **THEN** the status read is sent 10 seconds after the one before it, for the owner and for a visitor alike

#### Scenario: A running Inspection reads no page

- **WHEN** a status poll returns `running` with the stage `finding`
- **THEN** the page shows that stage, and no page read is sent

#### Scenario: A finished Inspection shows with no reload

- **GIVEN** a topic page that shows an Inspection at the stage `comparing`
- **WHEN** a status poll returns `succeeded`
- **THEN** the page reads its page once and shows the coverage and the Inspection Findings, with no reload

#### Scenario: A failed Inspection stops the poll

- **WHEN** a status poll returns `failed`
- **THEN** the page reads its page once, shows that the Inspection failed, and sends no further status read

## REMOVED Requirements

### Requirement: The Inspection's poll stops once its podcast episode publishes

**Reason**: Report status no longer waits for the podcast.

**Migration**: Use “The Inspection poll ends at report publication”.
