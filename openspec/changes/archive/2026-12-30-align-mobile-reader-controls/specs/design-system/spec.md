# Spec Delta

## ADDED Requirements

### Requirement: The loading mug steams on phones

The loading mug and Carl's waiting mug SHALL allow the Nightshift steam animation even at phone widths.
Reduced motion SHALL keep the steam still in every use.

#### Scenario: Loading on a phone

- **WHEN** a person without reduced motion waits for a reply on a phone
- **THEN** the waiting mug steams and the header mug stays still

### Requirement: Mobile actions have separate touch targets

Chat message actions, code and note actions, room choices, Add Topic and mention suggestions SHALL provide
at least 44 by 44 points on iOS and 48 by 48 dp on Android. Adjacent targets SHALL have 8 units between
them on both axes, with matching padding on opposite sides. Copy and Share SHALL keep taps inside their bounds.

#### Scenario: A reader taps between actions

- **WHEN** a reader taps the gap between neighboring actions, including wrapped actions
- **THEN** neither action runs

#### Scenario: A reader filters a long list

- **WHEN** a reader opens Add Topic, types into the filter and scrolls with the keyboard open
- **THEN** matching Topics remain reachable and the reader can dismiss the keyboard and close the sheet

#### Scenario: A reader dismisses a sheet

- **WHEN** a reader swipes down on the handle or uses Android Back after closing the keyboard
- **THEN** the sheet closes and the previous screen stays open
