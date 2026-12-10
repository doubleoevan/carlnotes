# Design

## Context

The package reader currently saves one boolean. The comparison drops every review from the grade.

## Goals / Non-Goals

Explain missing evidence and grade confirmed deprecations. Keep historical reports intact.

## Decisions

Use the published package change fingerprint to identify a deprecation, including a deprecated call. Reuse the scoring formula. Filter eval repositories during file selection. Collect safe reasons at each evidence boundary and store them in the encrypted publication. Render them in the shared report.

## Risks / Trade-offs

Upstream results change over time. A replay can reproduce missing evidence but cannot recover unrecorded network failures. Keep package checks separate from issue counts and preserve the older warning.
