## MODIFIED Requirements

### Requirement: read_inspection_findings returns an inspection Topic's Inspection Findings with their statuses

The server SHALL expose `read_inspection_findings` with `topic_id`, optional `statuses` and `cursor`, and optional
Quality `subject` and `sort`. Use the web read function and both apps’ cursor scope. Return one page, a next cursor when
more remain, and the latest counts of new, fixed, still open and reopened issues. Anyone who can read the Topic can read
the page, including visitors on public Topics.

#### Scenario: Sorting Quality issues

- **WHEN** a reader chooses Severe (`rank`) or Recent (`recent`)
- **THEN** rank every open and reopened issue and leave other statuses without a current rank
- **AND** Fix all picks up to 500 eligible issues the latest inspection read in severity order

#### Scenario: A visitor reads a public inspection Topic's findings

- **WHEN** an unconnected client calls `read_inspection_findings` with a public inspection Topic that has six findings
- **THEN** the result lists the six, each with its status and the id the other inspection tools take

#### Scenario: The result holds the latest Inspection's counts

- **GIVEN** a Topic whose latest Inspection's comparison wrote 3 fixed, 1 new, 2 still open, and 0 reopened
- **WHEN** a client calls `read_inspection_findings`
- **THEN** the result holds those four counts, the same ones the topic page shows

#### Scenario: A hidden Topic reads as missing

- **WHEN** a caller who may not read an inspection Topic calls `read_inspection_findings` with its id
- **THEN** the result is the same as for a Topic id that matches nothing, and no finding is read

#### Scenario: The statuses argument narrows the page

- **GIVEN** an inspection Topic with two `open`, one `reopened`, one `fixed`, and one `dismissed` finding
- **WHEN** a client calls `read_inspection_findings` with `statuses` of `open` and `reopened`
- **THEN** the result lists three findings, and none is `fixed` or `dismissed`

#### Scenario: The result holds every finding in the page's order

- **GIVEN** a Performance inspection Topic with 40 `open` findings, 30 of them ranked by Carl
- **WHEN** a client calls `read_inspection_findings`
- **THEN** the result lists the 30 ranked findings, most severe first, then the 10 unranked ones, as the topic page does
- **AND** the tool's description says the most severe open issues come first by default

#### Scenario: A Topic with no inspection lists nothing

- **WHEN** a client calls `read_inspection_findings` with a Topic that is not an inspection Topic
- **THEN** the result says the Topic has no inspection and lists no finding
