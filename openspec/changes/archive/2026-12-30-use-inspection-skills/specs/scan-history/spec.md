## MODIFIED Requirements

### Requirement: The owner can trigger a manual Scan
The top-right control SHALL start a manual Scan of the Topic through the API. For an assigned Skill it SHALL read **Update** with the CpuAi icon, including before publication and when a limit blocks the action. An ordinary Topic keeps **Brew** and the coffee icon. Show the action only to readers allowed to request a Scan. The API SHALL enforce the existing permissions, daily quota and budget limits and record an accepted Scan as manual. History shows the Scan while it runs.

Show the running message immediately on a press. Once the Scan is running, show the stop control alongside it. Keep the same action and running wording on web and mobile.

#### Scenario: Run now starts a scan
- **WHEN** the owner activates the control within quota
- **THEN** the api accepts, a manual Scan row is created, and History shows it

#### Scenario: An admin can run a manual Scan on any Topic
- **WHEN** an admin triggers a manual Scan on a Topic they do not own
- **THEN** the gate allows it and a manual Scan row is created

#### Scenario: A non-owner who is not an admin is rejected
- **WHEN** a user who is neither the owner nor an admin triggers a manual Scan
- **THEN** the api rejects it

#### Scenario: The running line names the brew
- **WHEN** a Scan is running on an ordinary Topic page
- **THEN** the trigger is replaced by a shimmering "Carl is Brewing…"

#### Scenario: A Skill is updating

- **WHEN** a reader starts a manual Scan of a Skill
- **THEN** replace Update with “Carl is updating…” and name the stop action “Stop this update”
- **AND** keep this wording in the embedded running view and use the same running message in the calendar

### Requirement: The topic page lists Scan history five to a page

The history accordion, labeled **Brew diary** on ordinary Topics and **Checkpoints** on Skill Topics, SHALL list the Topic's Scans newest first, expanded by default, five to a page, with a centered
row of page numbers under the card if the Topic has more than five Scans. The row SHALL be the same row of page numbers
that a homepage section and the podcast episodes card show, and a browser without JavaScript SHALL not show it. Each row
SHALL show the finish timestamp ("Jul 15 · 6:02 am"), a muted one-line stat ("read {foundCount} · kept {keptCount}" for
succeeded Scans, the status for running or failed ones), and a right-aligned ⓘ. The ⓘ popover SHALL show Carl's full
scan summary, then the Source footnotes chart when the Scan has per-Source results, then how long the Scan took
("{duration} taken"), appending the cost in cents from the Scan's stored spend only if the user owns the Topic or holds
the platform admin role. The api SHALL withhold the cost value from everyone else instead of relying on the ui to hide
it. The Activity page's scan recap popover SHALL show the same chart in the same place.

The web and Expo Brew diary SHALL show the counts of entries and takeaways beside a 📙 Journal button. On Skill Topics, the same control SHALL read 📙 Notebook and count updates and notes separately. The pager SHALL use the visible history title.

#### Scenario: History shows five Scans to a page

- **WHEN** a Topic has twelve Scans
- **THEN** the newest five rows show, and the row under the card shows pages 1, 2, and 3 with 1 highlighted

#### Scenario: A page number opens its page

- **GIVEN** a Topic with twelve Scans showing its first page
- **WHEN** a user presses 3
- **THEN** the card shows the two oldest Scans, and 3 is highlighted

#### Scenario: A history of five or fewer has no page numbers

- **WHEN** a Topic has four Scans
- **THEN** all four rows show and no row of page numbers

#### Scenario: An admin sees the scan cost

- **WHEN** a platform admin opens a succeeded Scan's ⓘ
- **THEN** the popover shows the full summary, how long the Scan took, and the cost in cents

#### Scenario: The owner sees the scan cost

- **WHEN** the Topic's owner opens a succeeded Scan's ⓘ
- **THEN** the payload includes the cost and the popover shows it, since spend on their own Topic is theirs to see

#### Scenario: A non-owner non-admin never receives the cost

- **WHEN** a signed-in non-owner who is not an admin loads the topic page and opens a Scan's ⓘ
- **THEN** the payload has no cost value and the popover shows the summary and how long the Scan took, but no cost

#### Scenario: The chart sits between the notes and the footer

- **WHEN** a user opens the ⓘ of a Scan that has per-Source results
- **THEN** the popover shows Carl's notes and the Scan's findings, then the Source footnotes chart, then the time and
  cost footer, and the history row itself is unchanged

#### Scenario: A Scan with no results keeps the popover as it was

- **WHEN** a user opens the ⓘ of a Scan saved before per-Source results were recorded
- **THEN** the popover shows the notes and the footer with no chart between them

#### Scenario: Opening the Journal

- **WHEN** a reader presses Journal on an ordinary Topic
- **THEN** the **Topic Takeaways 🧠** dialog opens without toggling the Brew diary

#### Scenario: Opening the Skill Notebook

- **WHEN** a reader opens Notebook beside Checkpoints
- **THEN** show Release notes 💻 with the number of saved items, or Release note 💻 when there is one
- **AND** show 0 updates · 0 notes for empty Checkpoints and 1 update · 1 note when each count is one
- **AND** show 0 updates · 2 notes beside Notebook and 2 Release notes 💻 inside it when there are two notes and no updates
- **AND** keep the same history page and expansion state
