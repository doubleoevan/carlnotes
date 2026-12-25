## MODIFIED Requirements

### Requirement: Data tables share one card-and-controls treatment
Every data table on the Activity and Admin pages SHALL sit on a card background and SHALL offer sortable column headers
on its data columns — a new column sorts ascending, a repeat click flips the direction, and sorting reorders the full
row set — plus a page-size dropdown and previous/next pagination over every row — the whole control row hidden while the
rows fit under the smallest page size. Null cells SHALL sort last in either direction, so a descending sort never leads
with the rows that have no value. A table with more than 50 rows SHALL read later pages and other orders from the api,
SHALL keep the last page shown while the next loads, and SHALL offer "Try again" if the read fails.

#### Scenario: Sorting spans every page
- **WHEN** the user sorts a column and pages forward
- **THEN** the pages walk the fully sorted row set, not just the visible page reordered

#### Scenario: Null cells never lead a descending sort
- **WHEN** the user sorts a column descending while some rows carry no value
- **THEN** the valued rows order high to low and the empty rows follow them

#### Scenario: A page that fails to load can be tried again
- **WHEN** the read of a table's next page fails
- **THEN** the table keeps the page it showed and offers "Try again"

### Requirement: The topics accordion lists owned Topics with cost last and a scan drill-down
The Activity page's content SHALL live in accordions. A topics accordion, default expanded, SHALL show one row per Topic
the user owns with columns: topic name, scan count this month under a "Scans" header whose tooltip reads "Scans this
month", created date, last updated date, a link to the topic page, an email toggle (display-only until the delivery
branch lands), and month-to-date cost as the last column under a "Cost" header whose tooltip reads "Cost this month".
Activating a topic's cost cell SHALL expand that Topic's scan history beneath the row: one row per Scan this month, read
50 at a time with totals over all of them, with columns date, resources kept, and the Scan's cost as the last column.
Every cost column on the page SHALL be the last column of its table, every table SHALL be followed by a summary line
carrying the column totals over the full row set, and cost SHALL render through the shared cents-to-dollars helper the
admin cost column uses.

#### Scenario: A topic row expands into its scans
- **WHEN** the user activates the cost cell of an owned Topic's row
- **THEN** the Topic's Scans for the month render beneath it with date, resources kept, and cost last, followed by a
  totals line

#### Scenario: Totals follow every table
- **WHEN** the topics accordion or an expanded scan history renders
- **THEN** a summary line carries that table's column totals
