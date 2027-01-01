# Tasks

## 1. Decide the label in one place

- [x] 1.1 Add the rule and what readers see to `missedInspectionChecks.ts`. Its test covers each scenario of the first
      requirement.
- [x] 1.2 Keep the label if an outage cut off the read. The workflow test checks that an outage during the rechecks
      records the missed recheck too.

## 2. Use it wherever a report is read

- [x] 2.1 The Topic page and the Inspection log leave out "incomplete". The Topic page test reads a finished report, one
      with an unfinished area and an older one.
- [x] 2.2 The report leaves out the partial fields and keeps its score change. The report route test checks both.
- [x] 2.3 The MCP tool returns the coverage of every report. The same test compares it with the route.
- [x] 2.4 The report email leaves out the partial label. A test reads the email of a finished and of a partial report.

## 3. Show the missed checks

- [x] 3.1 The shared report shows each gap under its own name and says that checks are still due. A test reads the
      rendered text.
- [x] 3.2 Web and mobile leave out an empty second line, and mobile an empty description. Both apps get a story of a
      report with missed checks, and its web play checks pass.
- [x] 3.3 Leads without a verdict show on their own if no area is unfinished. The report route test reads a report with
      and without an unfinished area.

## 4. Documents

- [x] 4.1 The Inspection docs, the agent guides and the telemetry coverage say when a report is partial. `bun run
      check` passes.

## 5. Check the whole change

- [x] 5.1 Undo each rule once and see a test fail.
- [x] 5.2 Run the rule on production's stored reports, read-only, and compare each label before and after.
- [x] 5.3 Look at the web story at desktop and phone width, and at the mobile story in the simulator.
