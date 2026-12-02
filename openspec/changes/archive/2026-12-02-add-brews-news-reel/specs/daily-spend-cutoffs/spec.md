# Daily spend cutoffs

## ADDED Requirements

### Requirement: The podcast cutoff gates new reel speech

At the free-plan podcast episodes daily cutoff, the reel SHALL skip new speech calls for free, non-admin users and for platform-funded public visitor recordings. Paid users and admins SHALL follow their ordinary budget rules. Authorized cached recordings and the films SHALL remain playable. Where recordings are unavailable, the reel SHALL play the selected chapters and stop after the last one.

#### Scenario: The first play arrives after the cutoff

- **WHEN** a free user opens an uncached reel after the podcast episodes cutoff
- **THEN** the clips play immediately without bookends, the first-episode exemption does not apply, and no recording is charged

#### Scenario: A cached reel is opened during the cutoff

- **WHEN** a user opens a window with an authorized cached pair after the daily cutoff
- **THEN** the intro, clips and outro play with no new speech call

#### Scenario: Generation becomes available again

- **WHEN** a window previously played without recordings due to the cutoff and a later press passes the current budget checks
- **THEN** that press can generate its missing bookends
