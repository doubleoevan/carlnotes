# Spec Delta

## MODIFIED Requirements

### Requirement: The operator's contact is published in both apps

Both apps SHALL use `support@carlnotes.com` for general Contact links, matching Terms and Privacy.
The footer SHALL show Contact beside Privacy, Trust, Terms and License. Mobile Settings SHALL keep Contact
with its legal links. Each Contact entry SHALL open the device's mail app addressed to support.
Security inquiries SHALL use the dedicated address on Trust and in the Security FAQ.

#### Scenario: The footer reaches the operator

- **WHEN** a visitor chooses Contact in either app's footer
- **THEN** a mail draft to support@carlnotes.com opens

#### Scenario: The Settings screen reaches the operator

- **WHEN** a user opens the mobile Settings screen
- **THEN** a Contact row sits beside Privacy and Terms and opens the same mail draft

#### Scenario: Reading Trust does not affect acceptance

- **WHEN** a mobile customer opens Trust while reviewing Terms and Privacy
- **THEN** the acceptance statement continues to cover only Terms and Privacy
- **AND** the accepted version and time remain unchanged
