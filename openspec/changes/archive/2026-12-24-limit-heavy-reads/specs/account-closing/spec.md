## MODIFIED Requirements

### Requirement: The close's workflow deletes the owned Topics four at a time

The workflow SHALL delete the owned Topics four at a time, one Topic after another, each group a retried activity that
heartbeats while it runs. A group SHALL clean up after each delete that committed and delete its stored objects before
the next group starts. Once the groups are done, the workflow SHALL purge the Topics' edge cache tags a hundred a step,
in purge requests of at most 30 tags, rebuild their Dashboards once, and then delete the `users` row.

#### Scenario: The groups run one after another

- **WHEN** an account that owns 102 Topics is closed
- **THEN** 26 groups run one after another with no two Topic deletes at once, two purge steps send the tags at most 30 a
  request, the Dashboards are rebuilt once, and the `users` row goes last

#### Scenario: A retried group continues the work of its earlier attempts

- **WHEN** a group's attempt fails after two of its deletes committed
- **THEN** those deletes' cleanups run and their stored objects are deleted, and the next attempt returns their edge
  cache tags and Dashboard subjects with its own
