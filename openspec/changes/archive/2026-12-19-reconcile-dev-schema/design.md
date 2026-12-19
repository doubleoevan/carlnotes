## Context

Dev serves one owner and coding agents. Active Calendar work needs its current schema. The archive owns every unknown object and value.

## Goals / Non-Goals

Use one paused copy. Do not delete objects, edit other worktrees, reset a ledger or make a production copy. No rehearsal or post-switch reconciliation.

## Decisions

Create the archive and feature branches before copying. Migrate an empty database on a new dev branch. Check the actual database and Neon branch before any write. Copy stored columns through Drizzle in dependency order and preserve sequences. Verify each table in stable key order. Scope feature connections outside Git.

Compare a base upgrade, a clean install and the Drizzle model in isolated CI. In trusted runs replay only the exact prefix attested by dev. Report unapplied main migrations separately. Keep hosted credentials out of pull requests. Require replay success before release.

## Risks / Trade-offs

If a writer appears, identity is unexpected or verification fails, keep the existing connection. The archive becomes the rollback target after cutover. New dev writes are disposable.

## Migration Plan

Follow the task order. Resume only previously active safe consumers. Smoke checks must not start work or contact paid services.
