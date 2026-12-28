## MODIFIED Requirements

### Requirement: Public inspection badge

The site SHALL serve a flat SVG at `/badge/<topicId>.svg` with the orange login mug and white inspection kind on dark
gray on the left, the overall report percentage on the right, and `Cache-Control: max-age=300`, for a Topic of any
visibility while its repository has valid access or remains readable as public. The badge SHALL use the report card’s formatting and color rules. The
badge SHALL never say that a report is partial: it shows the score alone, or the open issue count if no area is graded.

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
