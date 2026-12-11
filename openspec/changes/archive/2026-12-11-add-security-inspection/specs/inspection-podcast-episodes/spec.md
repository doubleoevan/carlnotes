# Spec Delta

## ADDED Requirements

### Requirement: Security episodes explain what to fix without attack detail

Carl and Vienna SHALL cover the top Security fixes in Security rank order in the podcast episode and film, through the
existing recording, chapter checks and limits. Explain who could reach each weakness and what the fix changes. The
script SHALL never hold a working exploit, payload, attack steps or a credential value.

#### Scenario: A quiet week

- **WHEN** a Security inspection finds no new or reopened issues
- **THEN** record one short chapter about what Carl checked, without replaying old issues to fill time

#### Scenario: An incremental episode

- **WHEN** issues were fixed and others remain open
- **THEN** open with what changed since the last success and keep chapter links for narrated issues

### Requirement: Security episodes and films follow private playback

A Security podcast episode, its transcript, chapters and film SHALL follow the existing playback rules for a private or
invite-only Topic: authorization on each request, no public feed entry, no anonymous media URL, no share image and no
home card or featuring.

#### Scenario: A member plays the film

- **WHEN** a member of the Security Topic plays its film
- **THEN** the media loads through an authorized request and the response is not cached for anyone else

#### Scenario: A copied media URL

- **WHEN** a signed-out visitor opens a copied Security media URL
- **THEN** return the same response as for missing media

### Requirement: Security code stills redact only secret values

A code still in a Security film SHALL replace each secret value in its lines, such as a key, token or password, with
its redacted form. It SHALL otherwise show the code exactly as another kind's code still does.

#### Scenario: A code still of a committed key

- **WHEN** a chapter shows the lines of a `hardcodedSecret` issue
- **THEN** the frame shows the redacted value and no frame, caption or stored image holds the key

#### Scenario: A code still of an injection

- **WHEN** a chapter shows the lines of a `queryInjection` issue
- **THEN** the frame shows those lines unchanged, except for any secret value in them
