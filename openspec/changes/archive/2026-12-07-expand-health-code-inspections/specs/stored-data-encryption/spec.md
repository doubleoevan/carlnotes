## ADDED Requirements

### Requirement: New inspection data participates in rotation

The encryption registry SHALL cover repository maps and notes, repository memories, corrections, fix guidance, private repository metadata, protected media metadata and customer credentials. Enforce ciphertext at rest and include new object locations in rotation and deletion.

#### Scenario: Rotation

- **WHEN** records and objects exist under the previous key
- **THEN** rotate, verify authorized reads and confirm a second pass rewrites nothing without exposing raw content or secrets

#### Scenario: Storage inspection

- **WHEN** a private repository and account use distinctive canary text
- **THEN** find no plaintext in database projections, object names, indexes, metrics, traces, error responses or workflow payloads

#### Scenario: Cleanup

- **WHEN** a private Topic is deleted or an account closes
- **THEN** purge its scoped snapshots, checkpoints, derived data and credentials as applicable without deleting another owner’s data

### Requirement: No extra model transcripts are retained

The system SHALL keep operational usage separate from content and suppress provider payload logs. It SHALL disclose retained evidence and temporary encrypted recovery artifacts and their lifetimes.

#### Scenario: A call fails

- **WHEN** a provider response includes the input or an authorization value
- **THEN** retain only safe diagnostics and no additional request or response transcript

## MODIFIED Requirements

### Requirement: A podcast episode's text is stored as ciphertext

Every podcast episode's script, inspection visuals, and image prompt, each chapter's title and source url, and each
film's image prompt SHALL be stored encrypted, and the database SHALL reject a plaintext value in any of them. For private repositories the episode title and description SHALL also be encrypted and excluded from search. Other searchable titles and descriptions stay plaintext.

#### Scenario: A script is ciphertext and the player reads it

- **WHEN** a podcast episode is published
- **THEN** its stored script is an `enc2:` value, and its page shows the same chapters and lines as before

#### Scenario: The site search still finds a title

- **WHEN** a reader searches for words in a published searchable public podcast episode's title
- **THEN** the site search returns that podcast episode as it did before

#### Scenario: A private episode title is protected

- **WHEN** an installed private repository publishes an episode
- **THEN** only authorized playback can recover the protected title and description, and search holds neither
