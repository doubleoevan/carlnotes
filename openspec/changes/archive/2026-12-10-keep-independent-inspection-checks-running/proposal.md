# Keep independent inspection checks running

## Why

A single failed judgment could prevent Performance and Code Quality inspections from publishing valid findings. A refusal in one subject could leave every later subject unread.

## What Changes

- Continue independent subjects within the existing budget after an isolated failure.
- Keep each verified finding that passes confirmation. Leave unchecked stored issues at their prior status.
- Show **Partial read** when coverage is incomplete and allow a new inspection on the same commit.

## Capabilities

### New Capabilities

### Modified Capabilities

- `inspection-findings` keeps independent work running when a subject or judgment fails.
- `repository-inspections` permits a manual inspection after a partial read.

## Impact

The worker records incomplete work on its existing checkpoint and inspection row. Web and mobile use the same read label. The change needs no new database columns or model prompts.
