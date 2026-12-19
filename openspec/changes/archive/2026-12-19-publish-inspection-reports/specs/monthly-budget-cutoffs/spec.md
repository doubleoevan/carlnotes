## REMOVED Requirements

### Requirement: Manual Inspections pause at the manual Inspections cutoff

**Reason** The Budget is advisory for Inspections.
**Migration** Keep the existing meter row as a reminder. Continue accounting for owner spend.

### Requirement: Paid starts check the monthly budget before the manual cutoff and start gate

**Reason** Manual, creation and automatic starts share one soft Budget.
**Migration** Keep repository, owner, plan, service and provider checks in place.

## ADDED Requirements

### Requirement: Show an advisory Inspection Budget

An authorized Inspection SHALL keep one Run action at any remaining monthly balance. Keep the meter’s existing reminder value and disclose the estimated overage once, on the existing confirmation. The billing owner’s spending and reservations SHALL continue to count.

#### Scenario: A member starts after the reminder

- **WHEN** a member confirms a full read after the owner reaches the reminder or exhausts the monthly Budget
- **THEN** reserve the guarded full read and charge the owner for the actual work

#### Scenario: The first or scheduled read exceeds the remaining Budget

- **WHEN** an otherwise eligible first or scheduled read costs more than the remaining Budget
- **THEN** start the full planned read without requiring another selection
