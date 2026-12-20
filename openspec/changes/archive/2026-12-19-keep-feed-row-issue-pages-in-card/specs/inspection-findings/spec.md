## MODIFIED Requirements

### Requirement: The findings list shows ten rows to a numbered page

On web and mobile the findings list SHALL read one page of ten findings at a time and SHALL show the page numbers under
its card on the inspection Topic's page, as the Inspection log does. In an inspection Topic's row on the Topics page,
the page numbers SHALL sit inside the card under its last row, so they never stack with the section's page numbers.
Each row SHALL keep its number across the pages. A checked or unchecked status filter SHALL open the first page, and
the page shown SHALL stay until the next one loads.

#### Scenario: 137 findings show on fourteen pages

- **WHEN** a user opens an inspection Topic with 137 `open` findings
- **THEN** the list shows rows 1 to 10 and the page numbers 1 to 14 under its card, and page 14 shows rows 131 to 137

#### Scenario: A filter opens the first page

- **WHEN** a user on page 3 checks "Dismissed" in the status menu
- **THEN** the list shows the first page of the checked statuses

#### Scenario: The app matches the web

- **WHEN** the same Topic is opened in the mobile app
- **THEN** it shows the same ten rows and the same page numbers under the card

#### Scenario: A Topics feed row keeps its issue pages inside the card

- **GIVEN** an inspection Topic with more than one page of issues, in the last row of a Topics page section that has
  more than one page
- **WHEN** a reader scrolls to that row on web or mobile
- **THEN** the issue page numbers sit inside the issue card under its last issue, and the section's page numbers sit
  under the card
