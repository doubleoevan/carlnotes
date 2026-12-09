# Spec Delta

## MODIFIED Requirements

### Requirement: create_inspection takes a repository url and an inspection kind

When enabled, Quality accepts a free monthly inspection for a public repo or a paid inspection. A confirmed request can create a private Topic or convert the matching free Topic to paid inspections. Both return `created`. Conversion also returns `isConverted: true`. Keep `paused` and explain a daily or monthly limit only when its cause is known. Bind the chosen funding to confirmation. The server SHALL expose `create_inspection`, taking a `repository_url`, an `inspection_kind`, optional `module_paths`, optional `uses_free_public_inspection_allowance` for enabled Quality inspections,
and an optional `confirmation`. It SHALL call the functions the web's new inspection dialog calls, with the same
authorization and limits. A visitor's call SHALL return the connect-an-account result and SHALL read no repository.
It takes no `topic_id`, so on the topic-bound route it SHALL behave as it does on `/mcp`.

#### Scenario: A visitor is told to connect an account

- **WHEN** an unconnected client calls `create_inspection` with a public GitHub repository url
- **THEN** the result says an account is needed, GitHub is not read, and nothing is written

#### Scenario: An unknown inspection kind is rejected

- **WHEN** a connected client calls `create_inspection` with an `inspection_kind` outside `inspectionKinds`
- **THEN** validation rejects the call and nothing is read or written

#### Scenario: The bound route creates like the plain route

- **WHEN** a connected client calls `create_inspection` on `/mcp/t/<topicId>`
- **THEN** the call previews and creates as it does on `/mcp`, and the bound Topic is unchanged

### Requirement: read_inspection_findings returns an inspection Topic's Inspection Findings with their statuses

Also accept an optional Quality subject and sort with the same cursor scope as the apps. Carl ranks every open or reopened Quality issue. Other statuses have no current rank. The Sort menu maps Severe to `rank` and Recent to `recent`. Fix all keeps the default severity ranking for up to 500 eligible issues the latest inspection read. The server SHALL expose `read_inspection_findings`, taking a `topic_id`, optional `statuses`, and an optional `cursor`.
Through the function the web's findings read calls, with the cursor the web's and the app's lists follow, it SHALL
return one page of the Topic's Inspection Findings, with a next cursor if more remain, and the latest Inspection's
counts of new, fixed, still open, and reopened. Any caller who may read the Topic SHALL read them, a
visitor on a public Topic included.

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

### Requirement: read_fix_prompt takes an Inspection Finding and a format

For paired Quality guidance return both labeled texts in order in the requested format, with a combined text for existing callers. The server SHALL expose `read_fix_prompt`, a read with no confirmation, taking an `inspection_finding_id` and an
optional `format` of `agentPrompt` or `githubIssue` that defaults to `agentPrompt`. It SHALL call the function the
web's Fix Prompt route calls, so the web and MCP return one Fix Prompt for a finding. It SHALL write nothing, reserve
nothing, and charge nothing. A visitor's call SHALL return the connect-an-account result.

#### Scenario: A visitor is told to connect an account

- **WHEN** an unconnected client calls `read_fix_prompt` with a finding of a public inspection Topic
- **THEN** the result says an account is needed, and no Fix Prompt is read or returned

#### Scenario: A member reads the agent prompt

- **WHEN** a member's client calls `read_fix_prompt` with a finding and no format
- **THEN** the result holds the `agentPrompt` text, and nothing is written or charged

#### Scenario: A member asks for the GitHub issue

- **WHEN** a member's client calls `read_fix_prompt` with the format `githubIssue`
- **THEN** the result holds the GitHub issue text the web's format select shows

## ADDED Requirements

### Requirement: Quality keeps the current inspection tools

The existing MCP tools SHALL support Quality creation, subject and status filters, rank and recent sorting, report card, Fix Prompts and status updates. Validate topic binding, visibility and action permission on every applicable call, including continuation requests. Fence all repository and model text. Keep preview and confirmation, with the same allowance and estimate checks as web.

#### Scenario: A revoked reader

- **WHEN** access changes between pages or before copying guidance
- **THEN** the next request returns no protected content

#### Scenario: Bound topic mismatch

- **WHEN** an issue belongs to another Topic
- **THEN** deny the read or write without disclosing it

#### Scenario: A changed choice

- **WHEN** a confirmation switches the previewed entitlement, selection or kind
- **THEN** require a fresh preview before creation
