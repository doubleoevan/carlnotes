## MODIFIED Requirements

### Requirement: Topics and profiles carry a flag control routed to the admin inbox, with a daily flag limit

A Topic a reader can open, a public profile, a Team a reader can open, a chat room message, a note, and a note comment
SHALL each show a report control where the reader sees them. A submitted report SHALL be stored with its subject, the
subject's author, the reporter, the reason if the reporter gave one, and the subject's text at the time of the report,
and SHALL be delivered over the existing Resend sender to the address `SUPPORT_EMAIL` names, including enough to
identify what was reported and who reported it. Only a signed-in reader may report, so every report names an account,
and each account SHALL be limited to a fixed number of reports over a rolling day. The count SHALL live in Redis through
the Redis store's fixed-window counter, keyed by the account, with the day starting at the account's first report, so
every api replica counts against one window and a deploy does not reset it. The report's email SHALL be sent after the
response. A report whose email fails SHALL stay stored, open, and counted toward the limit, and the sweep's reminder
SHALL send it again. Only a repeat of an unchanged report SHALL give its slot back. While Redis is unreachable the
counter counts in each replica's memory, so an account is bounded at the limit per replica and a report inside the limit
is still accepted.

Whether a subject may be reported SHALL be decided by the same visibility rule that decides whether it may be read: a
Topic by the Topic view rule, a Team by its membership or public state, a profile by the username existing, a chat room
message by the room's access rule, and a note or note comment by the note's view rule. Anything a reader can be shown, a
reader can report.

#### Scenario: Flagging a Topic reaches the moderation address

- **WHEN** a reader reports a Topic they can open
- **THEN** an email reaches the moderation address identifying that Topic, and the report is stored

#### Scenario: An invited reader may flag an invite Topic

- **WHEN** a reader who was invited to an invite Topic reports it
- **THEN** the report is accepted and reaches the moderation address

#### Scenario: The daily limit rejects further flags

- **WHEN** an account submits a report after reaching its daily limit
- **THEN** the report is rejected with an answer naming the limit, nothing is stored, and nothing is mailed

#### Scenario: The limit holds across replicas

- **WHEN** an account's reports are split across two api processes inside one day
- **THEN** the reports past the limit are rejected whichever process receives them

#### Scenario: A rejected send gives the slot back

- **WHEN** the mailer rejects a report
- **THEN** the report stays stored, open, and counted toward the limit, and the sweep's reminder emails it
- **AND** the slot comes back only for a repeat of a report whose text has not changed

#### Scenario: Flagging a profile reaches the moderation address

- **WHEN** a reader reports a public profile
- **THEN** an email reaches the moderation address identifying that profile

#### Scenario: A subject the reader could not have seen is refused

- **WHEN** a report names a Topic, Team, note, comment, or room message the sender cannot see, or a subject that does
  not exist
- **THEN** the report is rejected in the same words for every one of those cases, disclosing nothing about which it was

#### Scenario: Redis down bounds one replica

- **WHEN** Redis is unreachable and an account submits more reports than the daily limit to one replica
- **THEN** the reports past the limit are rejected, and the ones inside it are stored and mailed

#### Scenario: A room message is reported from its bubble

- **WHEN** a member of a chat room reports one of its messages
- **THEN** the report is stored with the message's text and author, and the email names the room and the author

#### Scenario: A note comment is reported from its thread

- **WHEN** a reader who can see a note reports one of its comments
- **THEN** the report is stored with the comment's text and author, and the email names the note and the author

### Requirement: An open report is answered within a day, and the sweep reminds the inbox

The operator named by `SUPPORT_EMAIL` SHALL own reports, with a response within one day of the report as the target. The
sweep SHALL send one reminder email for each report still open twelve hours after it was made, naming the report and
linking into the console, and SHALL never send a second reminder for the same report. One sweep SHALL send at most 50
reminders, oldest report first, and SHALL stop after two rejected sends in a row, leaving those reports and the rest to
later sweeps.

#### Scenario: A report left open gets one reminder

- **WHEN** a report is still open twelve hours after it was made
- **THEN** the next sweep mails one reminder for it, and later sweeps mail nothing for it

#### Scenario: A resolved report gets no reminder

- **WHEN** a report is resolved before twelve hours pass
- **THEN** no reminder is sent for it

#### Scenario: A backlog larger than one sweep

- **GIVEN** 60 reports open for more than twelve hours with no reminder
- **WHEN** a sweep runs
- **THEN** it sends the reminders of the 50 oldest, and the next sweep sends the other ten

#### Scenario: One rejected reminder does not stop the rest

- **WHEN** the mailer rejects one reminder and accepts the next
- **THEN** the sweep goes on, and a later sweep sends the rejected one again

### Requirement: The admin console lists open reports and resolves each one

The admin console SHALL show a Reports view listing open reports newest first, each with its subject kind, the content's
text, links to the content and to the author's and reporter's profiles, the reason, and its age, and SHALL offer Remove,
which deletes the content through the same path its author or a leader would use, and Keep, which closes the report and
unhides nothing. A resolved report SHALL record who resolved it, when, and how. The view SHALL load one page at a time
with the count of all open reports. A report that a link names SHALL lead the first page, and a page past the last SHALL
show the last.

#### Scenario: An admin removes a reported message

- **WHEN** an admin chooses Remove on a reported room message
- **THEN** the message is deleted for everyone through the room's delete path, and the report closes as removed

#### Scenario: An admin keeps reported content

- **WHEN** an admin chooses Keep on a report
- **THEN** the report closes as kept, the content stays for everyone else, and it stays hidden for the reporter

#### Scenario: The removed content's report cannot be acted on twice

- **WHEN** a report's content was already deleted by its author before an admin resolves it
- **THEN** the report shows the content as already gone and closes on Keep or Remove without error

#### Scenario: A reminder's link opens an old report

- **GIVEN** more open reports than one page holds
- **WHEN** an admin opens the link in the reminder of the oldest report
- **THEN** that report leads the first page
