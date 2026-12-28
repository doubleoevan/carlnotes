## MODIFIED Requirements

### Requirement: The home reads the day's recap without building a list

Home SHALL share the daily AI recap with the unscoped list without marking a Finding read. A budget denial SHALL allow a dated, authorized earlier recap on Home. Empty reads and failed calls SHALL keep the one-minute retry delay. A late success SHALL replace a miss. The current and legacy routes SHALL return the same text as `recap` and `opener` respectively.

#### Scenario: The 0.1.0 app reads the recap under its first route

- **WHEN** the 0.1.0 mobile app asks `GET /api/updates/opener`
- **THEN** it receives the day's recap as `opener`

#### Scenario: The home's opener is the list's opener

- **WHEN** a user opens the home and then asks an AI app for a list on the same day
- **THEN** both show the same recap, and one model call wrote it

#### Scenario: Reading the opener marks nothing read

- **WHEN** a user with twelve unread Findings opens the home
- **THEN** the twelve stay unread

#### Scenario: The day's opener stays after the last Finding is read

- **WHEN** a user's home showed the day's recap and the user then reads every Finding
- **THEN** the home still shows that recap for the rest of the day, and no model call runs

#### Scenario: The monthly budget is spent

- **WHEN** the reservation or the model service denies the budget and the last successful recap is at most 31 days old
- **THEN** Home shows that recap with its original UTC date only if all its source Findings are still authorized and unchanged
- **AND** no extra model call runs, no new spending is allowed and the dated text never becomes today’s recap

#### Scenario: A spent budget shows the news alone

- **WHEN** the reader loses access to a source, the recap expires or no recap has been saved
- **THEN** a rejected budget leaves the news visible without a recap

#### Scenario: A fresh recap becomes possible

- **WHEN** the budget becomes available and the minute’s marker expires
- **THEN** the next eligible read writes a fresh recap and replaces the earlier one

#### Scenario: An empty read is remembered for a minute

- **WHEN** a user with nothing unread loads the home twice inside a minute
- **THEN** the second load reads the stored marker and sends no read of the user's unread Findings

#### Scenario: A failing model is not called on every load

- **WHEN** the recap's call fails and the user reloads the home inside a minute
- **THEN** no second call runs, no second reservation is made, and no second error is reported

#### Scenario: The marker ends after a minute

- **WHEN** a Scan keeps new Findings for a user whose last read stored the marker
- **THEN** the first read after the marker's minute writes the day's recap
