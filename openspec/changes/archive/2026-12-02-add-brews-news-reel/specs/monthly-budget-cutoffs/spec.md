# Monthly budget cutoffs

## ADDED Requirements

### Requirement: Reel speech bills the account that presses Play

Each paid reel speech call SHALL have one dated spend row for its actual cost. A signed-in user’s call SHALL count once as that user’s Podcast Episode spend and use their monthly podcast episodes cutoff. A public visitor’s shared recording SHALL count as platform spend. The row SHALL carry no Topic or Podcast Episode charge. Reading the news, replaying recordings and playing existing clips SHALL incur no reel speech cost.

#### Scenario: A member watches another person’s profile

- **WHEN** a signed-in member presses Play and the two bookends need recording
- **THEN** each paid call bills that member, the Topic and profile owners incur no charge, and the existing films’ display costs stay accurate

#### Scenario: Speech would exceed the user’s budget

- **WHEN** the user has reached the monthly podcast episodes cutoff or lacks the budget for a new recording
- **THEN** an authorized cached pair plays if available, otherwise the clips play by themselves

#### Scenario: A visitor watches a public profile

- **WHEN** two signed-out visitors open the same public profile or the same public Team, window and ordered clip list
- **THEN** the platform pays for one pair, the visitors share that public pair, and the charge is excluded from user monthly spend and free-plan daily spend
