# Spec Delta

## ADDED Requirements

### Requirement: Automatic Topic Memory retrieval

An ordinary Chat Turn in private Topic chat for a Scan Topic SHALL reuse its question vector and add at most ten relevant active Topic Memories within 1,000 added background tokens, including dates, references and formatting. Existing Findings and recent Scan summaries SHALL retain their own allowances.

#### Scenario: Older evidence

- **WHEN** a relevant older claim lies outside the top Findings
- **THEN** include its authorized Finding references and dates without displacing current Findings.

#### Scenario: No background

- **WHEN** nothing qualifies, no rows exist or a Topic Memory read fails
- **THEN** continue normal chat without that background and report failures safely.

#### Scenario: Tight fit

- **WHEN** a complete claim and references exceed either limit
- **THEN** skip it without clipping or exceeding either limit.

#### Scenario: Other paths

- **WHEN** a request comes from a room, team, Inspection, Topic Post, Podcast Episode, new-topic chat or MCP
- **THEN** preserve its retrieval, tools and billing.

### Requirement: Grounded answers

Topic chat SHALL prefer current evidence, distinguish uncertainty and cite only accessible support.

#### Scenario: Conflict

- **WHEN** a recent Finding contradicts a Topic Memory
- **THEN** explain the correction with the current source or qualify unresolved conflict.

#### Scenario: Missing support

- **WHEN** a reference disappears or a claim lacks authorized support
- **THEN** omit that reference or unsupported claim and never invent a link.

#### Scenario: Inherited links and conflicting evidence

- **WHEN** a price changes from $10 to $15 or sources disagree
- **THEN** cite only evidence supporting each specific amount and qualify unresolved contradictions.

#### Scenario: Spoken question

- **WHEN** the Chat Turn is spoken
- **THEN** retain short spoken answers without links.

### Requirement: Read-only Topic Memory search

Topic chat SHALL offer searchTopicMemories independently of edit permission. It SHALL accept bounded semantic, keyword and date queries and return only scoped results.

#### Scenario: Ordinary answer

- **WHEN** the automatic context suffices
- **THEN** avoid an unnecessary tool call.

#### Scenario: Deeper question

- **WHEN** a timeline, exact term, range or evidence gap needs more
- **THEN** use the appropriate local search and filters without sending retrieved text to web search or MCP.

#### Scenario: Dates

- **WHEN** the reader filters event or observation dates
- **THEN** use the requested clock, preserve event precision and disclose unknown or ambiguous dates without substituting publication or Scan dates.

#### Scenario: Explicit history

- **WHEN** the reader requests history
- **THEN** label verified superseded claims as historical with their authorized replacement or known uncertainty, never current.

#### Scenario: Recorded history

- **WHEN** a row was rewritten or combined without evidence of a factual change
- **THEN** never infer an event from replacement alone. Distinguish event, first and last observation and acknowledge missing history.

#### Scenario: Current only

- **WHEN** history was not requested or a retired row has no verified supersession
- **THEN** exclude retired claims even if a tool argument asks for them.

#### Scenario: Gaps

- **WHEN** search fails, is empty or has incomplete coverage
- **THEN** distinguish unavailable, no match and partial results without claiming completeness.

#### Scenario: Unsupported completeness

- **WHEN** a narrow search misses a different wording, or a history page is partial, unavailable or exhausted
- **THEN** withhold unsupported claims of completeness from the first streamed word through storage and suggestions. Quote only checked records and state that other records may exist. Respect exact phrases and date filters.

#### Scenario: Current answer with competing evidence

- **WHEN** a current Finding conflicts with an earlier active claim and the automatic page is empty, small or partial
- **THEN** keep the supported current answer and its citation in the stream and stored turn. An earlier observation cannot replace it.

#### Scenario: Planning and advice

- **WHEN** the user asks for a future release timeline or a summary of last week's Findings and next steps
- **THEN** retain the relevant plan or summary and advice without imposing a historical disclaimer.

#### Scenario: Mixed answer

- **WHEN** the user asks for current facts or advice alongside history
- **THEN** preserve the current answer and advice. Give only verified observations for the history and make the limits clear.

#### Scenario: Stream ordinary text

- **WHEN** a private Topic chat answer has a checked ordinary sentence and no partial page or pending tool
- **THEN** allow delivery before the last sentence. Withhold unsupported history, check access throughout and save the same answer.

#### Scenario: Edit boundary

- **WHEN** an editor with a pending preview or a viewer asks to search
- **THEN** never treat the search as agreement, a save, a proposal or a reason to persist chat.

### Requirement: Chat Turn limits and records

Each Chat Turn SHALL allow at most two Topic Memory search executions, five results each, ten additional results and 1,000 tool output tokens total. All added background SHALL fit 2,000 tokens combined. Existing step, output and spend limits SHALL hold.

#### Scenario: Continuation

- **WHEN** another page exists
- **THEN** return a scoped continuation, omit groups already delivered and mark any truncation.

#### Scenario: Invalid input

- **WHEN** scope fields, malformed ranges, mismatched or expired continuations arrive
- **THEN** reject without reading or revealing other data.

#### Scenario: Concurrent calls

- **WHEN** parallel calls, retries or oversized rows reach a bound
- **THEN** stop further execution, preserve the shared limits and leave room for a final answer.

#### Scenario: Spend

- **WHEN** a request, retry or stream fails or completes
- **THEN** reserve before dispatch, account for repeated input, output and billable attempts once, and charge web fees only for web searches.

#### Scenario: Concurrent calls near the monthly limit

- **WHEN** a Chat Turn can use local search
- **THEN** reserve every allowed reply, prior output only on later steps, and agreement only when the previous preview can be checked. Keep the existing monthly admission and settlement rules.

#### Scenario: Revocation during generation

- **WHEN** access is revoked after retrieval, between calls or while generating
- **THEN** stop subsequent model calls and delivery on detection, withhold persistence and suggestions and keep content out of telemetry and external queries.

#### Scenario: Ambiguous agreement

- **WHEN** a search question starts with apparent agreement to a pending edit
- **THEN** the search cannot approve it.

#### Scenario: Already supplied or exhausted

- **WHEN** every match was supplied earlier or the budget is spent
- **THEN** distinguish both outcomes from no match.

#### Scenario: Recording

- **WHEN** a search runs alongside other tools
- **THEN** preserve existing ordered tool records and edit safeguards without replaying raw Topic Memory results on later turns.
