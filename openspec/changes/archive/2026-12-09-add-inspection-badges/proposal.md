## Why

Maintainers want README readers to see a public inspection’s current score and open the inspection without updating the README after each run.

## What Changes

- Use matching Shields percentage colors on the report and badge. Serve a flat SVG badge with the orange CarlNotes coffee cup and white inspection kind on a dark gray label for each public Performance, Code Quality or Tech Stack inspection. Keep other Topics indistinguishable from missing Topics.
- Place the badge beside Issues on web and mobile. Let readers copy Markdown, HTML, the image URL or a prompt for a coding agent.

## Capabilities

### New Capabilities

- `inspection-badges` covers badge reads, presentation and copying.

### Modified Capabilities

## Impact

The public document route reads existing inspection reports. Shared display and copy logic serves both apps. This change requires no database migration or model call.
