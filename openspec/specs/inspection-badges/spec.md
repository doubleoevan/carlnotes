# inspection-badges Specification

## Purpose
A README can show a public inspection’s current score and link readers back to its Topic.

## Requirements

### Requirement: Public inspection badge

The site SHALL serve a flat SVG at `/badge/<topicId>.svg` with the orange login mug and white inspection kind on dark
gray on the left, the overall report percentage on the right, and `Cache-Control: max-age=300`, for a Topic of any
visibility while the App has access or the repository remains public. The badge SHALL follow the report card’s
formatting and colors. It SHALL show only the score, or the open issue count if no area is graded, with no partial label.

#### Scenario: Public inspection with a score
- **WHEN** a reader requests a performance, quality, upgrades or security badge after a successful inspection
- **THEN** the label is respectively `performance`, `quality`, `tech stack` or `security` and the value agrees with the
  report card

#### Scenario: Score colors
- **WHEN** the badge and report display an overall percentage
- **THEN** both use the Shields coverage colors. Zero is red, positive scores under 80% are yellow, 80% to under 90% are
  yellow-green, 90% to under 100% are green and 100% is bright green

#### Scenario: Waiting for the first result
- **WHEN** an inspection Topic of an eligible kind has no successful inspection yet
- **THEN** the badge shows `pending` in gray

#### Scenario: Unavailable badge
- **WHEN** the Topic is missing, its repository is inaccessible, or it is outside the four supported kinds
- **THEN** the response is identical to a missing Topic’s response

#### Scenario: Public repository loses its installation

- **WHEN** a public repository moves, awaits public verification or loses the App by choice
- **THEN** the existing badge still returns the same result for every Topic visibility

#### Scenario: A partial report with a score
- **WHEN** the latest report finished five of seven areas with a score of 91%
- **THEN** the README badge and the Inspection page's badge show `91%` in the score's color
- **AND** neither says partial

#### Scenario: A report with no graded area
- **WHEN** the latest report graded no area and has 20 open issues
- **THEN** the README badge and the Inspection page's badge show `20 issues` in gray
- **AND** neither says partial

### Requirement: Copy a badge from Issues

The inspection page SHALL show the badge with the button outline and card shadow at the right end of the Issues title
row for every viewer of an eligible Topic.

#### Scenario: Open the badge
- **WHEN** a reader presses the badge
- **THEN** a dialog on web or a sheet on mobile offers Markdown, HTML, Image URL and Prompt tabs with a bottom-right Copy
  button for the selected format that briefly shows Copied after a successful copy. On a public Topic it says “Add a
  <inspection kind> badge to your README.”, and on a private or invite-only Topic it says that anyone with the badge URL
  can see the inspection type and score

#### Scenario: Copy badge text
- **WHEN** the reader chooses a tab and presses Copy
- **THEN** Markdown and HTML each link the labeled badge to the Topic, Image URL contains only the SVG URL, and Prompt
  contains the requested README instruction and the same Markdown
