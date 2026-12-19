# Restore shared dev and prevent schema drift

## Why

Dev has experimental schema changes from concurrent feature work. A matching latest migration timestamp concealed differences in the catalog and the ledger.

## What Changes

Preserve the frozen dev database and isolate feature work. Build a clean dev database from committed migrations, copy shared data once and switch only after full verification. Guard the migrator itself, compare replay paths in CI and report live dev drift.

## Capabilities

### New Capabilities

- `development-database` covers branch isolation, verified copies and schema checks.

### Modified Capabilities

- `deploy-mechanics` requires the release to wait for migration replay.

## Impact

Bun, Drizzle, Neon dev branches, Doppler development configuration, CI and the deployment guide. No production database operation, new user interface or change to published migrations.
