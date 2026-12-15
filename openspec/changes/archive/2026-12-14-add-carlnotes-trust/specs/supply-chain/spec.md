# Spec Delta

## MODIFIED Requirements

### Requirement: The repository says how to report a vulnerability

`SECURITY.md` SHALL tell a researcher to report privately, through GitHub's private vulnerability reporting or the
email address `security@carlnotes.com`, SHALL state the response times, and SHALL list the checks above.
The site's `/.well-known/security.txt` SHALL publish that same address as its only Contact.

#### Scenario: A researcher finds the policy

- **WHEN** a researcher opens the repository's Security tab
- **THEN** the policy names a private channel and what to expect after reporting

#### Scenario: The published security contacts agree

- **WHEN** a researcher compares the site's security file with `SECURITY.md`
- **THEN** the file contains `Contact: mailto:security@carlnotes.com` with a future expiry, canonical URL and preferred language
- **AND** the policy names that address and private GitHub reporting
- **AND** it retains acknowledgement within three days and a fix or plan within two weeks for confirmed reports
