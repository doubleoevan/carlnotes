## REMOVED Requirements

### Requirement: Starts require a current funded estimate

**Reason** Inspections can exceed the remaining monthly Budget.
**Migration** Continue checking access, current selection and payer identity. Separate the monthly reminder from customer-provider authorization.

## ADDED Requirements

### Requirement: Starts preserve the requested scope

An Inspection SHALL check repository access, owner entitlement, current selection, billing identity, configured feature switches and any applicable customer-provider limit. A missing live price SHALL use the kind’s default estimate. The existing Run action SHALL start the selected scope. Worker contention SHALL leave the request queued.

#### Scenario: A quote exceeds the pass limit

- **WHEN** an authorized quote exceeds the kind’s maximum pass cost
- **THEN** admit the work with the maximum pass guard and reserved finishing work
- **AND** publish the report even if the guard is reached

#### Scenario: The billing identity changes

- **WHEN** a confirmation refers to a different billing owner or credential
- **THEN** reject that stale authorization before any call
