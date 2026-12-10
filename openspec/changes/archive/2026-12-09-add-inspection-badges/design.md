# Design

## Context

The inspection report reads the two newest stored report cards. The score is a percentage. The existing trend arrows describe changes between inspections. The overall score needs a separate color rule shared with the badge. The apps share the findings list and have a separate title action slot on the inspection page.

## Goals / Non-Goals

Give a public inspection a stable, embeddable score and the four requested copy formats. Keep the feature confined to the public image and inspection page.

## Decisions

- Use the existing public document router and visitor visibility rules. Allow only performance, quality and upgrades. Use one missing response for all excluded Topics.
- Read the existing overall score and reuse its formatting. Draw the outlined mug and steam from the login page in CarlNotes orange beside the white inspection kind on dark gray. Share the Shields coverage percentage bands between the badge and the overall report score. Keep trend arrows independent. Until a successful inspection exists, return a gray pending value. Use the same badge URL across inspections of that Topic.
- Give the badge the outline button’s border and card shadow on the shared inspection page. Keep the README image flat. Use the existing title aside, dialog, sheet, tabs and clipboard adapters. Build all four formats from one URL pair using the canonical Topic path.
- Generate the small SVG directly from fixed labels and formatted scores. The page redraws a completed inspection’s badge from its current report. For a provisional score, the public endpoint checks whether any inspection has succeeded. The badge needs no additional storage.

## Risks / Trade-offs

A cached image can lag the report by five minutes. The origin checks public access on each request. The README image URL remains stable when the Topic name changes.
