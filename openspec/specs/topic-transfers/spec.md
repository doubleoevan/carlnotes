# topic-transfers Specification

## Purpose
Hand an Inspection over to another account with its report, its history and its first full read, so that a company
starts from a finished Inspection and pays only for what changes next.

## Requirements

### Requirement: An admin offers an Inspection that they own

The actions menu of a Topic on web and mobile SHALL show Transfer inspection to an admin who owns the Inspection, and to
nobody else. The server SHALL refuse the request of everybody else, an admin who doesn't own the Topic included.
Ordinary Topics, Skills and Releases SHALL have no transfer. An offer SHALL need a finished report.

#### Scenario: An owner who is no admin

- **WHEN** an owner without the admin role opens the menu, or sends the request from the web, the mobile app, the API or
  an MCP client
- **THEN** the item is absent, the server refuses, and nothing changes

#### Scenario: An admin opens somebody else's Inspection

- **WHEN** an admin opens an Inspection that another user owns
- **THEN** the item is absent, and the server refuses the request

#### Scenario: Another kind of Topic

- **WHEN** an admin opens an ordinary Topic, a Skill or Open Source Releases that they own
- **THEN** the item is absent, and the server refuses the request

### Requirement: One offer names one person

An offer SHALL name one account or one email address as its recipient, who alone SHALL be able to accept it. The search
SHALL find people of every role by username or email, leave out the owner, and offer a full email address without an
account as that address. An address SHALL count as theirs only once they have verified it.

#### Scenario: The person is an admin

- **WHEN** the sender types the username of another admin
- **THEN** the list shows that person

#### Scenario: A company without an account

- **WHEN** the sender types a full email address that no account has
- **THEN** the list offers that address, and the offer names it

#### Scenario: A forwarded email

- **WHEN** another person opens the address of the offer and signs in
- **THEN** the page says that the offer is for somebody else, and the server refuses to accept

#### Scenario: An address that is not verified

- **WHEN** a person signs up with the offered address and hasn't verified it
- **THEN** the page asks them to verify it, and it shows no more than a stranger sees until they do

### Requirement: The modal hands over a repository at once

The modal SHALL pick every Inspection of the same repository that the sender owns, and each can be left out. It SHALL
say at Security that the new owner will see its findings. Short lines SHALL say what moves, what stays and until when
the first full read counts. An Inspection SHALL have one open offer at most. While it is open, the modal SHALL show the
person, the end date and Withdraw.

#### Scenario: Four Inspections of one repository

- **WHEN** the sender opens the modal on one of them
- **THEN** all four are picked, and one offer and one email cover them

#### Scenario: One now and three later

- **WHEN** the sender leaves three out, the first one is taken over, and the sender then offers the three
- **THEN** both offers work, and the three stay with the sender in between

#### Scenario: Withdraw

- **WHEN** the sender presses Withdraw
- **THEN** the offer ends for all its Inspections, and its page says that it was withdrawn

### Requirement: An offer ends on a date that it states

An offer SHALL end after 30 days, or 90 days after the start of the oldest last full read among its Inspections,
whichever comes first. The modal, the page and the email SHALL state the date. A full read that is already older SHALL
not shorten the offer. One sender SHALL make at most 20 offers a day.

#### Scenario: A full read of 80 days ago

- **WHEN** the sender offers an Inspection whose last full read started 80 days ago
- **THEN** the offer ends in 10 days

#### Scenario: A full read that is too old

- **WHEN** the last full read is more than 90 days old
- **THEN** the offer lasts 30 days, and the modal says that the next run reads everything

#### Scenario: Too many offers

- **WHEN** a sender makes the twenty-first offer of a day
- **THEN** it is refused with a plain message, and no email goes out

### Requirement: The takeover page shows each person only what they may see

For a public repository the page SHALL show anyone the repository, the report cards and the number of open issues of
Performance, Code Quality and Tech Stack, and say that the first full Inspection is already done. Security's report card
and number, the text of any issue and the estimates SHALL be shown to the recipient alone, once signed in. The
response SHALL not hold what the person may not see.

#### Scenario: A stranger

- **WHEN** a person without an account opens the page
- **THEN** it shows the repository, three report cards, how many issues wait and one button, Take it over, and Security
  says that they have to sign in

#### Scenario: The recipient

- **WHEN** the recipient opens the page signed in
- **THEN** it also shows Security's report card and the first three open issues of each Inspection

#### Scenario: Sign-up in between

- **WHEN** the recipient presses Take it over without an account and signs up
- **THEN** they come back to this page and not to the home page

#### Scenario: Every other place

- **WHEN** a stranger, another account or an account with an unverified address reads the page, the API, the search, the
  feed, the email, the page head or the share image
- **THEN** none of them holds the title or the text of a Security finding, or Security's grade

### Requirement: A private repository stays unnamed until access is proven

If GitHub reports a repository as private, or its visibility can't be read, the page, its head, its share image and the
emails SHALL name nothing about it. The recipient SHALL prove access through their own installation of the CarlNotes
GitHub App before the page shows anything about the repository and before they can accept.

#### Scenario: A public repository turned private

- **WHEN** a repository is made private after the offer went out
- **THEN** the page names nothing about it from the next read of its visibility on, at most ten minutes later
- **AND** a takeover asks GitHub at once and needs the person's own access

#### Scenario: Without access

- **WHEN** the recipient's GitHub account can't read the repository
- **THEN** the page shows no name, no grade and no count, and accepting is refused

#### Scenario: With access

- **WHEN** the recipient connects the App and it can read the repository
- **THEN** the page shows everything, and the takeover binds the Topic to that person's grant

#### Scenario: GitHub does not answer

- **WHEN** the visibility can't be read
- **THEN** the page names nothing and asks to try again

### Requirement: The page says what the next run costs

Before the recipient accepts, the page SHALL show for each Inspection an estimate of the next run at their own plan
or provider key, and the plan that runs it. If that run would be full, it SHALL show the reason and the full estimate.
It SHALL say that nothing runs and nothing is charged until they start it. It SHALL hold no payment form, no countdown
and no warning.

#### Scenario: Little has changed

- **WHEN** the next run would be incremental
- **THEN** the page says that it reads only what changed since the last run, with "Estimate: between $x and $y"

#### Scenario: A release changes the rules while the offer is open

- **WHEN** the app's rules for a read change
- **THEN** the page shows a full read with that reason and its estimate, and the estimate counts every file note that is
  still valid

#### Scenario: The person uses another model

- **WHEN** the person's own provider key runs another model
- **THEN** the next run stays incremental, and the model of the first read stays selected on the Inspection

#### Scenario: The estimate fails

- **WHEN** the estimate can't be worked out
- **THEN** the page says that it isn't available and names no reason for a full read

### Requirement: Taking over is free and starts nothing

Accepting SHALL need a signed-in account and no plan, no payment and no admin role. The person SHALL read every report,
the history and the Fix Prompts at once. The Inspections SHALL arrive paused, and no run SHALL start before the new
owner starts one or resumes the schedule. A new owner who is no admin SHALL see no transfer.

#### Scenario: A free account takes over

- **WHEN** a user on the free plan accepts
- **THEN** the Inspections are theirs with every report and Fix Prompt, and nothing is charged

#### Scenario: The next run

- **WHEN** that user starts an Inspection
- **THEN** it is refused until their plan allows Inspections, as for every owner

#### Scenario: The schedule waits for the new owner

- **WHEN** the new owner opens **Edit inspection** from the Inspection's page
- **THEN** the form shows that the schedule is paused, and turning the pause off resumes it

### Requirement: The Inspection moves with everything that belongs to it

The Topic SHALL keep its id and its address. Its reports, report cards, findings with state and reason, comments, Topic
Posts, podcast episodes, films, README badge, settings, schedule and read history SHALL stay on it for the new owner. It
SHALL leave the old owner's Teams and every featured place.

#### Scenario: Links keep working

- **WHEN** anybody opens an address of the Topic, a finding, an episode or the badge from before the takeover
- **THEN** it opens the same thing, if the person may see it

#### Scenario: A dismissed finding

- **WHEN** the new owner opens a finding that the old owner dismissed with a reason
- **THEN** it is still dismissed with that reason, and the next run doesn't report it as new

### Requirement: What people paid and wrote stays with them

What each past run cost SHALL stay with the person who paid for it, in their history, their Budget and the admin's
views, and the new owner SHALL see none of it. Chats with Carl, notes, bookmarks, ratings and reactions SHALL stay with
the person who wrote them. The old owner's provider connection, API key, GitHub grant and Budget SHALL never serve this
Topic again.

#### Scenario: The month of both owners

- **WHEN** an Inspection that cost $40 this month is taken over
- **THEN** the old owner's month still counts $40, and every place that shows the new owner a cost shows nothing for it

#### Scenario: A run on the old owner's key

- **WHEN** the new owner opens the log of a past run that used the old owner's provider key
- **THEN** it shows neither that cost nor the state of that key

#### Scenario: A private note

- **WHEN** the new owner opens the Topic
- **THEN** no private note, chat, bookmark or rating of the old owner is there

### Requirement: The old owner reads on only where everybody may

For a public repository the old owner SHALL become a follower who can read, leave and be removed by the new owner, and
the other followers SHALL stay. For a private repository and for every Security Inspection the old owner and all
followers SHALL lose access at once, with their invites and private podcast addresses. The old owner's open invites
SHALL end in both cases.

#### Scenario: A Topic that only its owner could open

- **WHEN** a Topic of a public repository has the visibility private and is taken over
- **THEN** its visibility is invite, the old owner can read it, and the page said so before the takeover

#### Scenario: Security

- **WHEN** a Security Inspection is taken over
- **THEN** the old owner and every earlier follower get from the page, the API, the search, the feed and the podcast
  address what a stranger gets: nothing, or for an invite Topic the notice that it needs an invite

#### Scenario: The old owner is an admin

- **WHEN** the old owner of a Security Inspection has the admin role
- **THEN** the role gives them no access to it, and an invite that they make for it is refused as for a missing Topic
- **AND** neither their own posts and drafts on it nor the new owner's profile, news and Activity show them more of it
  than its name in a table

#### Scenario: The new owner removes the old one

- **WHEN** the new owner of an Inspection of a public repository removes the old owner from their sent invites
- **THEN** the old owner gets what a stranger gets, and the other followers stay

#### Scenario: The new owner invites them again

- **WHEN** the new owner invites the old owner to the Security Inspection
- **THEN** the old owner can read it as any invited person can

### Requirement: A takeover is one step that checks everything again

The owner SHALL change in one transaction. It SHALL check again that the offer is open, that both accounts exist and are
neither closing nor blocked, that the person is the named one, that no run or its media is open, that they have no
Inspection of the same kind on the same repository, that the file notes are copied, and private access. If one check
fails, nothing SHALL change and the page SHALL say why in one sentence.

#### Scenario: They already inspect this repository

- **WHEN** the person has an Inspection of the same kind on the same repository
- **THEN** nothing moves, and the page names it and links to theirs

#### Scenario: Two presses

- **WHEN** the recipient presses twice, or in two windows at once
- **THEN** the Topic moves once, and both open it

#### Scenario: The offer is gone

- **WHEN** the offer was withdrawn, declined or has ended, or its Topic was deleted
- **THEN** the page says which, and nothing moves

#### Scenario: A blocked or closing account

- **WHEN** one of the two blocked the other, is blocked everywhere or is closing their account
- **THEN** nothing moves, and the page gives a plain message that names no reason about the other person

#### Scenario: A run starts at the same moment

- **WHEN** the old owner starts a run while the person accepts
- **THEN** either the run starts and the takeover is refused, or the takeover wins and the start is refused

#### Scenario: The scheduler chose a run just before

- **WHEN** the scheduler picked the Inspection for a run, and the takeover pauses its schedule before the run starts
- **THEN** nothing starts, and the new owner is charged nothing

#### Scenario: A write from before the takeover

- **WHEN** the old owner, a follower or a Team leader was allowed to edit, follow, invite or share, and that write
  arrives while the takeover runs
- **THEN** it changes nothing about the Inspection, and an edit, a follow or an invite is refused with the reason that
  the Topic has a new owner

#### Scenario: The server stops halfway

- **WHEN** the server stops during the copy or during the transaction
- **THEN** both accounts see exactly what they saw before, and the next press finishes the takeover

#### Scenario: A podcast episode or a film hangs

- **GIVEN** a recording or a film of the Topic that nothing has changed for more than a day
- **WHEN** the named person takes the Inspection over
- **THEN** the Inspection moves, the recording or the film is saved as failed, and nobody is charged for it

### Requirement: Both people hear of a transfer

The recipient SHALL get one email and a notice in the app. The sender SHALL get one email and a notice when it is
taken over, and a notice when it is declined. The first email SHALL hold the repository, the grades except Security's
and the end date. If it can't be sent, no offer SHALL stay open.

#### Scenario: The offer goes out

- **WHEN** an offer is made to a user of the app
- **THEN** they get one email, and Activity shows the offer on web and mobile and opens its page

#### Scenario: The email fails

- **WHEN** the email provider refuses the email
- **THEN** the offer has ended, and the modal says that nothing was offered

#### Scenario: The mobile app opens an offer

- **WHEN** a person opens the address of an offer in the mobile app
- **THEN** the app shows the offer and opens its page in the browser, and nothing is accepted by itself
