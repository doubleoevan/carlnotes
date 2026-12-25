## MODIFIED Requirements

### Requirement: A key is recorded before the row that named it goes

A `pending_object_deletions` table SHALL hold each object key that is to be deleted, with the time it was recorded, the
time the sweep may first try it, the attempt count, the last error, and the time the key was reported, keyed by the
object key with no foreign key to any user, team, or topic. A write that deletes or fails the row naming an object SHALL
record the object's key in the same transaction, before the row change commits. A row change with no transaction SHALL
get one. A delete of a Topic, of a Team, of an account, or of a chat's attachments SHALL record every key and delete
every row in one transaction, then delete the objects after the commit, inserting the keys in batches so a Topic with
thousands of attachments records them all. A Podcast Episode's audio and chapter keys SHALL be computed from its id and
its script's chapter count before the script is cleared, and recorded inside the publish or removal transaction. An
avatar replacement SHALL read the previous key and write the new key in one transaction, so two uploads at once cannot
leave an object that no row names. An account close SHALL record the account's chat attachment keys and its avatar key
in the transaction that deletes the user row. A Team deleted because its last leader closed their account SHALL record
its keys, and the sweep SHALL delete the objects.

#### Scenario: A failed delete is retried by the sweep

- **WHEN** a Topic attachment's row is deleted and its object's delete fails
- **THEN** a pending row names the key, and the next sweep deletes the object and clears the row

#### Scenario: An account close with the bucket unreachable records everything

- **WHEN** an account is closed while the bucket cannot be reached
- **THEN** every key the account owned, its avatar, its chat attachments, its Topics' attachments, room attachments, and
  Podcast Episode audio, is recorded as pending before the account's rows are gone

#### Scenario: A Topic with thousands of attachments records every key

- **WHEN** a Topic holding more keys than one insert's batch is deleted
- **THEN** every key is recorded in batches inside the deleting transaction, and every object is deleted after it

#### Scenario: Two avatar uploads at once orphan nothing

- **WHEN** a user's two avatar uploads replace the same previous key at the same moment
- **THEN** the previous key is recorded once, and the key the losing upload wrote is recorded and deleted too
