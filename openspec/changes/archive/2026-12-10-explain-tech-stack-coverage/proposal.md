# Explain Tech Stack coverage

## Why

A full inspection can show 100% despite verified deprecations. Readers cannot tell which package checks were incomplete. Synthetic eval repositories can also contribute issues.

## What Changes

- Grade verified deprecations under Stack health and keep optional features neutral.
- Exclude eval fixture repositories from Tech Stack inspections.
- Show package and workspace evidence gaps with their reasons in the report.

## Capabilities

### New Capabilities

### Modified Capabilities

- `inspection-upgrades` reports incomplete checks and excludes eval fixtures.
- `inspection-report-cards` counts deprecations toward Stack health.

## Impact

The inspection worker records details with encrypted package changes. The API and shared web and mobile report read them. Existing reports keep their original evidence.
