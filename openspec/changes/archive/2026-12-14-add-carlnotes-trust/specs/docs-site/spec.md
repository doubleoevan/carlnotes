# Spec Delta

## MODIFIED Requirements

### Requirement: The Health Code Inspection page explains how to create an inspection

The page SHALL explain Enterprise access, the New Topic dialog's Inspection choice, and how to select a public or private GitHub repository.
It SHALL explain the estimate before creation, confirmation before charging and the visibility choices for each repository.

#### Scenario: A reader asks what an inspection costs

- **WHEN** a reader looks for the cost of an inspection
- **THEN** the page says that the dialog shows the estimated cost before the create, as "About $24.30", that the
  estimate grows with the size of what is inspected, that nothing is charged until the create is confirmed, and that
  the charge is the real cost
- **AND** it says that the topic's owner pays it from the monthly budget whoever started the inspection, and that an
  inspection starts only if the budget left can pay the estimate and holds at least $30

#### Scenario: A reader asks who can see a new inspection

- **WHEN** a reader looks for who can open a new Health Code Inspection
- **THEN** the page says that a private repository allows only private or invite visibility, with invite selected by default
- **AND** it explains the initial visibility for a public repository and how its owner changes
  the visibility and the schedule from Edit topic

#### Scenario: A reader has a private repository

- **WHEN** a reader looks for how to inspect a private repository
- **THEN** the page explains connecting the CarlNotes GitHub App and choosing the repository
- **AND** it distinguishes public repositories that customers can add by URL

## ADDED Requirements

### Requirement: Customers can read the Security FAQ

The docs SHALL publish the complete “Security FAQ (customer copy)” callout from
[CarlNotes Trust](https://app.notion.com/p/43662400378d81528c23d7a61368ea19) verbatim at
`/docs/topics/security-faq/`. Trust and the Health Code Inspections guide SHALL each link to it.

#### Scenario: A reader follows either link

- **WHEN** a visitor selects Security FAQ from Trust or the Health Code Inspections guide
- **THEN** the same public docs page opens with the title “Security FAQ”
- **AND** all 15 questions and answers appear once in the original order with the original wording and punctuation
- **AND** both email links point to `mailto:security@carlnotes.com`
- **AND** the page excludes internal notes, planning references and publishing instructions
