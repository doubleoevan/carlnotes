# Spec Delta

## ADDED Requirements

### Requirement: The report names the Skills used
The authorized report SHALL show each Skill used with its package, registry, installed version and link to the matching Skill Topic. Distinguish versions, collapse duplicates and retain the underlying public commit. Use the same content on web and mobile beside existing report details. Keep unresolved versions in existing coverage. Add no dialog, warning or notice.

#### Scenario: A report with several versions
- **WHEN** an Inspection uses several entries for one version and another version of the same package
- **THEN** show one linked row per distinct Skill and installed version with consistent order and accessible labels on both clients
- **AND** if the original Skill Topic is unavailable retain the recorded name without linking a replacement

#### Scenario: A partial or older report
- **WHEN** the report has no numeric score, has no Skills or predates the feature
- **THEN** show actual use even without a grade, omit empty lists and keep all existing coverage and actions

#### Scenario: A Security Topic
- **WHEN** a visitor or a non-member requests Security details
- **THEN** return the existing missing-Topic response with no report, package association or Skill link
- **AND** keep those details out of badges, public caches, feeds, previews and notifications
