# Spec Delta

## ADDED Requirements

### Requirement: Room choices expose details and open the earliest unread mention

Each room choice SHALL offer the web's page link, Team name, visible members and remaining counts without switching
chats. Private choices SHALL have no room details. Selecting a room with unread mentions SHALL seek its earliest
unread mention, including in older messages, and report an unavailable target once history runs out.

#### Scenario: A Topic room in a large Team

- **WHEN** a member expands the room details in the conversation picker
- **THEN** the Topic link, Team name, member list and additional count appear without changing the selection

#### Scenario: Unread mentions span pages

- **WHEN** the reader selects a room whose earliest unread mention is in earlier messages
- **THEN** the app loads earlier messages and scrolls to that mention

#### Scenario: The mentioned message is gone

- **WHEN** the room's history ends without the requested message
- **THEN** the app explains that the message is no longer in this room
