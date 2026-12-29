# Design

## Context

Two consecutive CI runs and saved Dashboard regrades show both grading errors and writer mistakes. The existing ledger already reserves and settles each paid request. The test and production paths must agree on what counts as a readable Source and a supported fact.

## Goals / Non-Goals

Measure all seven suites three times with unchanged grading standards. Give priority to invented speech. Preserve useful detail, privacy, existing functionality, independent grading and stop conditions. Leave topic-memory-search and Inspections alone.

## Decisions

- Encode the answer once at the promptfoo boundary so its JSON decode reconstructs the exact string. Exercise the real assertion path, calibration pairs and fixed-output replay before editing writers.
- Use the same evidence, checks, retries and cost handling in the app and evaluations. Compare raw proposals with verified Sources in both environments.
- Start with instructions and checks. Change only a writer that fails on the available evidence and price any change using measured calls.
- Keep one named record capped at $100. Preserve the $15 default and test the explicit range through $200. Reserve every call before dispatch.

## Risks / Trade-offs

Calibration examples cannot prove agreement on every future answer. Report any disagreements and their causes. An external site can refuse a CI address. Keep the read check and distinguish admission, transport and parsing failures. Keep failed attempts and their costs visible.
