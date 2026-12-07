# Spec Delta

## MODIFIED Requirements

### Requirement: Personal sources accept contributions on editable Topics

The system SHALL accept AI Agent sends, imports, and authenticated email on any Topic the sender can edit that is not
an inspection Topic, regardless of visibility or Team ownership. Every item and summary SHALL remain readable only by
its sender, including from the Topic owner or an administrator. An inspection Topic has no Sources, so Personal sources
SHALL never match it: no send, import, or email SHALL be matched to it, it SHALL never be offered as a destination,
and none SHALL create an item or a Source on it.

#### Scenario: An editor contributes to a shared Topic
- **WHEN** an authorized user sends to a public, invite, private, or owning-Team Topic they can edit
- **THEN** the content belongs to that sender and destination Topic and can affect its scoring
- **AND** no other sender's content is read or changed

#### Scenario: Read access does not grant sending
- **WHEN** a follower, holding-Team member, or other reader lacks Topic edit permission
- **THEN** the send creates no item or Source and an inaccessible Topic remains indistinguishable from missing

#### Scenario: A privileged reader requests another sender's item
- **WHEN** a Topic owner, Team leader, or administrator requests another sender's text, links, or summary
- **THEN** no private content, counts, or provenance are returned

#### Scenario: An inspection Topic is never a destination
- **GIVEN** a sender who can edit one inspection Topic and one Topic that is not an inspection Topic
- **WHEN** the sender's email or AI Agent send is matched to their Topics
- **THEN** the inspection Topic is neither matched nor offered, and no item or Source is created on it
- **AND** the other Topic is matched as before

### Requirement: Shared PlanCards describe Personal sources capabilities

The shared PlanCard SHALL show checkmarked “Send AI chats to Carl to read for your topics” on the Free, Plus, and
Premium cards and “Send emails to Carl to read for your topics” on Plus and Premium only. The Enterprise card SHALL
show neither line, because it lists its own lines and its “Everything in Premium” line covers both, and a user on
the Enterprise plan SHALL keep both capabilities. Web and mobile SHALL consume the same composition and capability
rules. Cards SHALL NOT display the daily send ceiling.

#### Scenario: Plans are compared on either platform
- **WHEN** Free, Plus, and Premium cards render for monthly or yearly billing
- **THEN** each of the three cards has the exact AI-chat line with a checkmark, and only Plus/Premium have the exact
  email line with a checkmark
- **AND** no daily-send ceiling row is shown, while existing prices, quotas, and purchase actions retain their behavior

#### Scenario: The Enterprise card shows neither line
- **WHEN** the Enterprise card renders on web or mobile for monthly or yearly billing
- **THEN** it shows “Everything in Premium” and neither the AI-chat line nor the email line
- **AND** a user on the Enterprise plan can still send AI chats and emails to Carl

### Requirement: The account shows API keys to Premium

The account page SHALL show the AI Agent API keys section, on both apps, only to an account that may create a key or
that holds an active key. An account on the Premium plan or the Enterprise plan may create a key. A free account with
no active key SHALL NOT see the section. An account that may no longer create a key SHALL still see its active keys so
it can revoke them.

#### Scenario: A free account sees no API keys

- **WHEN** a signed-in user on neither the Premium plan nor the Enterprise plan and with no active key opens their
  account
- **THEN** no AI Agent API keys heading, link, or Premium note appears

#### Scenario: A lapsed account revokes its keys

- **WHEN** a signed-in user who lost Premium, is not on the Enterprise plan, and holds an active key opens their
  account
- **THEN** the section lists the key with its Revoke button and offers no new key

#### Scenario: An Enterprise account creates a key

- **WHEN** a signed-in user on the Enterprise plan with no active key opens their account
- **THEN** the AI Agent API keys section appears and offers a new key, as it does for a Premium account
