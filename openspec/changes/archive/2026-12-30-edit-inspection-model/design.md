# Design

## Context

The repository holds the next model. Each running Inspection has its own model and admitted finding Budget. New and Edit already share the workspace rows and reading cards already handle long content.

## Goals / Non-Goals

Preserve existing reads, history, payer rules and controls. Keep the work within the existing schema and approved models.

## Decisions

1. Put the select beside the shared workspace estimate. Only owners with a platform reader may change the selection. Recheck permissions at the write.
2. Compute a selection price immediately from measured files. Use the existing read preview for the final edited price. Match the reader, model history, shared notes, Skill work and range. Discard stale requests.
3. Pin the old reader for work in progress. Invalidate stored prices and identify a model change separately from missing evidence.
4. Protect finishing work once, limit finding work by approved funds and twice the estimate, and use $500 only without a price. Check a new reservation against the remaining Budget. Resume only the admitted amount.
5. Reuse the existing section controls on both clients. Keep the install action outside the toggle and the reading controls inside.

## Risks / Trade-offs

A slow preview may cross a second selection. Separate previews by model and scope. Test late results, payer changes, concurrent saves, exhausted funds and checkpoint recovery. Limit screenshot approval to the reviewed release changes.
