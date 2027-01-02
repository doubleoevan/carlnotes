# topic-creation-chat Specification

## Purpose
TBD - created by archiving change chat-topic-creation. Update Purpose after archive.

## Requirements

### Requirement: A private conversation bound to no Topic makes one
The api SHALL serve a private chat conversation bound to no Topic and no Team at `GET`, `DELETE`, and `POST /api/chat/new-topic`, for a signed-in user. Its chat turns SHALL be saved in `chat_turns` with no Topic and no Team, metered against the user's monthly spend budget, kept when the gate grants `chat:persist` or a Topic Tool fired, and cleared the way a Topic conversation is. The `POST` route SHALL sit under the per-caller rate limit. The conversation payload SHALL say whether the user owns no Topic yet.

#### Scenario: A visitor is sent to sign up
- **WHEN** a request with no session reaches the new-topic chat
- **THEN** the conversation returns sign-up required and no chat turn spends

#### Scenario: A turn is saved against the user alone
- **WHEN** a signed-in user sends a turn to the new-topic chat
- **THEN** a `chat_turns` row is written for the user with no Topic and no Team, and the spend meter counts it

#### Scenario: The conversation says whether this is the first Topic
- **WHEN** a user who owns no Topic loads the conversation
- **THEN** the payload's `isFirstTopic` is true, and it is false once they own one

### Requirement: The plan's topic limit is said up front
The new-topic conversation payload SHALL include how many more Topics the user's plan holds and the plan's limit, and each turn's prompt SHALL tell Carl the same. When the plan holds no more, the panel SHALL show the limit with a link to the plans page in place of the draft card, and Carl SHALL say so before anything else instead of running the wizard. An admin SHALL read as unlimited.

#### Scenario: A user at the limit hears it first
- **WHEN** a user who holds as many Topics as their plan allows opens the new-topic chat
- **THEN** the panel shows the limit with the plans link, and Carl's first reply says no Topic can be made until they pick up more room or drop one

#### Scenario: A user with room is told when it runs low
- **WHEN** a user with one Topic left on their plan asks Carl for a Topic
- **THEN** Carl mentions it is their last one and runs the wizard

### Requirement: Carl runs the wizard in words and fills the Topic Draft

The new-topic chat's reply SHALL be built from a versioned `chat-new-topic.md` prompt with the docs block and no Topic
material, with the web search tool, `suggestSources`, `draftTopic`, and `proposeNewTopic` on, and no tool that creates
the Topic. The prompt SHALL tell Carl to ask what the user wants to follow, to propose a title and a prompt in the
user's words, to call `suggestSources` with them and offer what comes back, to ask whether anyone should read along by
email and whether any file is worth attaching as optional steps, to write each settled answer into the draft with
`draftTopic`, and to read the draft back, call `proposeNewTopic`, and wait. `proposeNewTopic` SHALL save nothing. The
server SHALL create the Topic from the draft only if the user's next message agrees to the draft that turn left, under
the proposal rule, and Carl SHALL be told whether it was created. The prompt SHALL include the rule that only a
draftTopic call or a server create in this turn is a save. A user who answers several questions at once SHALL be taken
ahead, and one who changes an answer SHALL be taken back.

#### Scenario: Carl proposes before he creates

- **WHEN** a user says what they want to follow
- **THEN** Carl answers with a title, a prompt, and the Sources the suggestion flow verified, asks about invites, and
  nothing is created until he has called `proposeNewTopic` and the user's next message agrees

#### Scenario: A user skips the invites

- **WHEN** a user says nobody, or agrees to the Topic without naming anyone
- **THEN** the Topic is created with no invites

#### Scenario: An app question still gets an answer

- **WHEN** a user asks what a brew is mid-wizard
- **THEN** Carl answers from the glossary and the docs block and returns to the wizard

### Requirement: A created Topic lands the user on it
When `createTopicFromDraft` saves from the new-topic chat, the tool calls the reply stream ends with SHALL name the created Topic, the chat SHALL toast the save, or an error toast naming what stopped a rejected create, the app SHALL navigate to the new Topic's page while the panel stays open on the new-topic chat, and the browser SHALL upload each file in the draft through the topic attachment upload route, reloading the page when they land and toasting a rejected upload's reason.

#### Scenario: The first Topic opens
- **WHEN** Carl creates a Topic in the new-topic chat
- **THEN** a toast names it, the app is on `/topics/<id>`, and the panel still shows the new-topic chat, open and unchanged

#### Scenario: A rejected create says why
- **WHEN** the plan holds all the topics it allows, or the draft holds more sources than a Topic can
- **THEN** an error toast names the reason, and the draft card stays for the next turn

#### Scenario: The draft's files become the Topic's attachments
- **WHEN** the draft held two files at the save
- **THEN** both upload to the new Topic and the page shows them once they land

#### Scenario: A rejected create stays in the wizard
- **WHEN** the create path returns a quota, a daily-frequency limit, or a rejected invitee
- **THEN** nothing is written, no navigation happens, and Carl says why and offers the next step

### Requirement: The homepage welcomes a first Topic
The homepage SHALL register a chat page context for a signed-in user once the feed has loaded, saying whether the user's feed is empty: no Topic of their own and none followed. When it is empty, the panel SHALL open itself on the new-topic chat once per page load, and a panel the user closed SHALL stay closed until the next load. The composer placeholder SHALL read "Let's make your first topic. You know the one." while the user owns no Topic, and "Let's make a topic. You know the one." once they own one. A user whose feed holds anything SHALL find the panel closed until they open it.

#### Scenario: A fresh signup lands in the chat
- **WHEN** a user who has just signed up is sent to the homepage
- **THEN** the panel is open on the new-topic chat with the first-topic placeholder, and stays closed after they close it until the next page load

#### Scenario: A user with a feed is left alone
- **WHEN** a user who owns or follows a Topic loads the homepage
- **THEN** the panel stays as they left it

#### Scenario: An invited reader is not welcomed
- **WHEN** a user who signed up through a Topic invite visits the homepage
- **THEN** the panel stays closed, since their feed holds the Topic they were invited to

### Requirement: The new-topic chat is one turn away everywhere
The chat menu SHALL offer a "Give Carl a topic. You know the one." row to a signed-in user on every page, opening the new-topic chat. A signed-in user with no chat room and no page Topic or Team SHALL open the panel on the new-topic chat instead of a call to action. A visitor SHALL keep the sign-up call to action.

#### Scenario: A user with no chat room opens the panel
- **WHEN** a signed-in user with no Team opens the panel on their profile page
- **THEN** it shows the new-topic chat

#### Scenario: A Topic page reaches it through the menu
- **WHEN** a user on a Topic page picks "Give Carl a topic. You know the one." in the chat menu
- **THEN** the panel shows the new-topic chat, and the Topic's own chats stay in the menu

### Requirement: The wizard asks who should see the Topic
The `chat-new-topic.md` prompt SHALL tell Carl to ask, after the Sources and before the invites, whether the Topic is
for everyone, for people the user invites, or for the user alone, and to write the answer into the draft with
`draftTopic` as `public`, `invite`, or `private`. The Topic Draft SHALL hold a `visibility` that defaults to `invite`,
the draft card SHALL show it, and `createTopicFromDraft` SHALL create the Topic with it.

#### Scenario: A public Topic is asked for
- **WHEN** a user says anyone should be able to read it
- **THEN** the card reads Public, and the created Topic's visibility is `public`

#### Scenario: The visibility is skipped
- **WHEN** a user who leads a team says yes to the Topic without answering who should see it
- **THEN** the Topic is created shared by invite, on the team the user picked

### Requirement: The New Topic button offers the chat
The New Topic button on the home, activity, profile, and Podcast Episode pages, on a Topic page for a signed-in user who
may not scan the Topic, and the actions menu's New topic option SHALL open a dialog that offers making the Topic in the
form and making it with Carl, in that order, after the Inspection choice. Carl's choice SHALL open the panel on the
new-topic chat. The team page's Add Topic SHALL keep opening its picker, whose New topic option opens the same dialog.

On web and mobile, the outlined Inspection control SHALL keep its position, dimensions and responsive labels. For an
admin only, it SHALL gain a chevron and open the existing options menu with Inspection, Skill and, while no Releases
Topic exists, Releases, each with its own icon. Inspection SHALL open the usual Inspection dialog. Skill SHALL open the
same manual form as "Do it myself" in New skill mode. Releases SHALL create and open the Open Source Releases Topic at
once. Keep the other choices in place. Show no additional button.

The scenario names about plan redirects or hiding the choice identify legacy cases. Their assertions below cover current
behavior on both clients.

#### Scenario: A user chooses Carl
- **WHEN** a signed-in user presses New Topic on the home page and picks making it with Carl
- **THEN** the dialog closes and the panel opens on the new-topic chat

#### Scenario: A user chooses the form
- **WHEN** a signed-in user presses New Topic and picks making it themselves
- **THEN** the create form opens in place of the dialog

#### Scenario: Every user on the web sees the third choice
- **WHEN** a user on the free plan presses New Topic on the web
- **THEN** the dialog shows "Let's get started" above one row of "Inspection" with the inspection icon, the form
  choice, and the Carl choice, in that order

#### Scenario: A user who passes the gate chooses an inspection
- **GIVEN** a user on the Enterprise plan, who passes `inspection:create`
- **WHEN** the user presses New Topic and picks "Inspection"
- **THEN** the choice dialog closes and the new inspection dialog opens on its repository url field

#### Scenario: A user at the repository limit still opens the new inspection dialog
- **GIVEN** a user on the Enterprise plan whose inspection Topics already name `repositoryLimit` distinct
  repositories
- **WHEN** the user presses New Topic and picks "Inspection"
- **THEN** the new inspection dialog opens, because the gate is asked with no repository known
- **AND** a refusal for the repository limit comes later, inside that dialog, once the repository is known

#### Scenario: A user who does not pass the gate is led to the plans page on the web
- **GIVEN** a signed-in non-admin on the Premium plan
- **WHEN** the user picks the plain Inspection button on the web
- **THEN** the new inspection dialog opens directly with its existing eligibility rules and no Skill option

#### Scenario: The app shows the third choice to a user who passes the gate
- **GIVEN** a user on the Enterprise plan, who passes `inspection:create`
- **WHEN** the user presses New Topic in the app and picks "Inspection"
- **THEN** the dialog showed three choices, and the new inspection dialog opens

#### Scenario: The app leaves the third choice out for a user who does not pass the gate
- **GIVEN** a signed-in non-admin on the Premium plan
- **WHEN** the user presses New Topic in the app
- **THEN** the plain Inspection button opens the usual inspection dialog, with no Skill menu or purchase path

#### Scenario: An admin sees the third choice in the app
- **GIVEN** an admin on the free plan
- **WHEN** the admin presses New Topic and opens the outlined Inspection control
- **THEN** the options are Inspection, Skill and, while no Releases Topic exists, Releases, and picking Inspection opens
  the new inspection dialog

#### Scenario: An admin chooses Skill on either client
- **WHEN** an admin opens the menu in New topic on web, iOS or Android
- **THEN** the first option is Inspection with its current icon and the second is Skill with a package icon
- **AND** choosing Skill closes the menu and chooser and opens New skill in the ordinary Topic form

#### Scenario: An admin dismisses the menu
- **WHEN** the admin dismisses it before choosing an action
- **THEN** the original choices remain available, focus returns to the trigger and no form opens

#### Scenario: Ordinary creation paths stay ordinary
- **WHEN** an admin chooses Do it myself or Build with Carl, opens a suggested Topic or uses an MCP creation tool
- **THEN** no path offers Skill or Releases or sends a package assignment, and reopening the manual form has no prior
  Skill state

#### Scenario: No admin role is available
- **WHEN** an account lacks a confirmed admin role on either client
- **THEN** the ordinary Inspection button has no menu, no chevron and neither a Skill nor a Releases action

#### Scenario: An admin chooses Releases on either client
- **WHEN** an admin picks Releases in the menu on web, iOS or Android
- **THEN** the menu and the chooser close and the Open Source Releases Topic opens, with no form
- **AND** a failure shows its reason in a toast and keeps the chooser open

### Requirement: The team page's New topic option offers the chat
The New topic option at the end of the team page's Add Topic picker SHALL open the chooser, its form choice SHALL open the create form with the team preset as today, and its Build with Carl choice SHALL open the new-topic chat with that team already on the draft, so Carl keeps it without asking.

#### Scenario: Carl is chosen from a team page
- **WHEN** a leader picks New topic in the team's Add Topic picker and then Build with Carl
- **THEN** the panel opens on the new-topic chat with the team on the draft card, and the yes creates the Topic on that team

### Requirement: The draft takes the topic's settings
The Topic Draft SHALL hold `tags`, `frequency`, and `maxTopicFindings`, defaulting to none, weekly, and ten, which `draftTopic` writes, the card shows, and `createTopicFromDraft` saves. The `chat-new-topic.md` prompt SHALL offer the three once, as optional, before the read-back.

#### Scenario: A reader asks for daily
- **WHEN** a reader says the topic should brew every day and keep twenty
- **THEN** the card reads daily and twenty, and the created Topic has that frequency and results count

#### Scenario: The settings are skipped
- **WHEN** a reader says nothing about them
- **THEN** the Topic is created weekly with ten results and no tags

### Requirement: The new-topic chat stores the Topic Draft and shows it as a card
The new-topic chat SHALL hold one Topic Draft, a name, a prompt, Sources as source option and value pairs, invite emails, the settings, and the files the user attached, send it with every turn, replace it with the draft a reply's tool calls bring back, and show it as a card above the composer with each field and each file, a file removable until the save. Every field except the files SHALL be stored for the user, one draft each, and read back when the conversation loads, so a reload does not lose what Carl wrote. The card SHALL show the app's loading in place of its fields while Carl owes the chat a reply, and each field Carl rewrites SHALL fade in when the reply ends. Its fields SHALL read in the edit modal's own order, so the card and the edit modal match. A file attached in the new-topic chat SHALL reach Carl for that turn and stay in the draft. Pasted text SHALL reach Carl and not the draft.

#### Scenario: The card shows the loading while Carl replies
- **WHEN** Carl owes the chat a reply
- **THEN** the card shows the app's loading in place of its fields, and the fields return when the reply ends

#### Scenario: The card fills in when Carl's reply ends
- **WHEN** Carl calls `draftTopic` with a title and a prompt
- **THEN** the card shows them once the reply ends, and only the fields he rewrote fade in

#### Scenario: A file waits in the draft
- **WHEN** a user attaches a PDF while talking to Carl
- **THEN** Carl reads it in that turn, the card lists it, and no Topic attachment exists yet

#### Scenario: A reload keeps an unsaved draft but not its files
- **WHEN** the page reloads before the save
- **THEN** the card shows the stored draft again, and the files the user attached are gone, since no Topic holds them yet

#### Scenario: A team alone is not a draft
- **WHEN** a reader opens the new-topic chat from a team page, creates a Topic, and the cleared draft holds only that team
- **THEN** the card is hidden, and the next topic still starts on that team

### Requirement: A created Topic ends the conversation that made it
Once `createTopic` returns and the reply finishes, the new-topic chat SHALL delete its stored Topic Draft and clear its
conversation, so the next topic starts from nothing instead of from the one just made. The reply announcing the create
SHALL stay on screen until the reader asks the next question, which SHALL then start the new conversation on screen as
well, sending none of the cleared one. The clear SHALL run after the turn is saved. A reader who stops the reply SHALL
keep the conversation, since a stop returns before the server has written that turn and the clear would race it.

#### Scenario: The next topic starts from nothing
- **WHEN** a reader creates a topic and then asks for another without reloading
- **THEN** Carl reads none of the created topic's conversation, the card is empty, and the screen shows the new question alone

#### Scenario: The create is still announced
- **WHEN** `createTopic` returns
- **THEN** Carl's reply naming the created topic stays on screen, and the topic's page opens

#### Scenario: A stopped reply keeps the conversation
- **WHEN** the reader presses stop while Carl is still writing the reply that created the topic
- **THEN** nothing is cleared, so the turn the server is still writing is not half removed

### Requirement: Every page offers a way to create a topic

Every page with the search bar SHALL let a user start a Topic. The pages with their own New Topic button are the home
page, the Podcast Episode page, a user's own activity and profile pages, and a Topic page for a signed-in user who may
not scan the Topic. The team page has its Add Topic button for a leader. A page with either button SHALL keep that
button as the way in. Every other page SHALL offer New topic in the search bar's actions menu, which SHALL open the
same new topic dialog and SHALL send a visitor to sign up first.

#### Scenario: A user starts a topic from a topic page

- **WHEN** a Topic's owner opens the actions menu on the Topic's page and picks New topic
- **THEN** the new topic dialog opens with its choices, and a saved topic opens its page

#### Scenario: A page with its own button leaves the option out

- **WHEN** a user opens the actions menu on the home page
- **THEN** the menu offers no New topic

#### Scenario: A visitor is sent to sign up

- **WHEN** a visitor opens the actions menu on the plans page and picks New topic
- **THEN** the sign-up page opens

### Requirement: A shared draft starts on the default team

The `chat-new-topic.md` prompt SHALL list the teams the user leads, the default team first and marked. A public or
invite draft SHALL go on the default team when the chat loads it and when `draftTopic` writes it, unless it names
another led team. Carl SHALL NOT ask which team the Topic goes on. A private draft holds no team, and a user who leads
no team gets the Topic at the visibility they chose on no team.

#### Scenario: A public draft goes on the default team

- **WHEN** a user who leads two teams makes a Topic public with Carl
- **THEN** the draft is on the led team they joined first, and Carl does not ask which team

#### Scenario: The user leads no team

- **WHEN** a user on no team, or a member of teams they do not lead, makes a public Topic with Carl
- **THEN** the Topic is created public on no team

### Requirement: Carl's read-back names the draft's team

Carl SHALL say which team a shared draft is on and, if the user leads other teams, name them as the teams it could go
on instead, without asking first. His read-back before the yes SHALL do the same. A user who picks another team gets
it written with `draftTopic` as `{ teamId, name }`.

#### Scenario: Another led team is offered and picked

- **WHEN** Carl names the default team and the user asks for their other team
- **THEN** the card shows that team, and the created Topic is on it

### Requirement: The draft holds its team

The Topic Draft SHALL hold a `team`, the draft card SHALL show its name, and `createTopicFromDraft` SHALL add the
created Topic to it through the leader-only add-to-team path, reporting a rejected add beside the created Topic.

#### Scenario: The add is rejected at the save

- **WHEN** the draft names a team the user no longer leads
- **THEN** the Topic is created, an error toast says it was not added to the team, and Carl says so

### Requirement: An empty new-topic chat suggests an example topic

An empty new-topic chat that can create a topic SHALL suggest one example topic from a short fixed list, with no model
call. The example SHALL stay the same until the page changes. A plan with no topics left, a visitor, and the `off`
rollout setting SHALL show no example.

#### Scenario: An empty chat shows an example

- **WHEN** a signed-in user with topics left opens an empty new-topic chat
- **THEN** the empty box shows one example topic from the list, and no model call is made

#### Scenario: A full plan shows none

- **WHEN** the user's plan holds no more topics
- **THEN** the box shows no example and the topic limit notice shows as it does today

#### Scenario: The examples are safe

- **WHEN** the example list is checked
- **THEN** no example holds an email, a url, or an account handle, and each fits the suggestion limit

### Requirement: The new-topic chat's suggestion counts are separable

The new-topic chat's shown and accepted counts SHALL be readable apart from every other chat kind's, so its acceptance rate can
be compared with the topic, team, and Topic Post private chats.

#### Scenario: Its counts are separable

- **WHEN** an operator reads the shown and accepted events
- **THEN** the new-topic chat's events can be told apart from every other chat kind's

### Requirement: A new-topic suggestion answers Carl's step and says yes to the proposal

In the new-topic chat, a Suggested Reply SHALL answer the step Carl just asked about in the user's voice. When Carl
asks who should see the topic, it SHALL suggest making it public. When Carl proposes the topic and asks whether to go
ahead, it SHALL suggest "Yes, create it". It SHALL never name anyone to invite or agree to add a source nobody
discussed. When Carl asks about invites, it SHALL suggest skipping them.

#### Scenario: Each step gets a short answer

- **WHEN** Carl asks for the topic's name, what to watch for, which sources, or how often to scan
- **THEN** the suggestion is one short answer to that question, drawn from the conversation, or there is none

#### Scenario: A proposal gets a yes

- **WHEN** Carl proposes creating a topic from the draft and asks whether to go ahead
- **THEN** the suggestion is "Yes, create it", and accepting it puts it in the box without sending

#### Scenario: Invites suggest skipping

- **WHEN** Carl asks whom to invite
- **THEN** the suggestion is a line such as "Skip invites for now", never a name, an email, or a handle

#### Scenario: Visibility suggests public

- **WHEN** Carl asks who should see the topic
- **THEN** the suggestion is a line such as "Make it public", and accepting it sends nothing

#### Scenario: An undiscussed source is never added

- **WHEN** Carl offers to add a source the user never mentioned
- **THEN** the suggestion does not agree to add it

### Requirement: Every proposal gets a suggestion

The server SHALL make the suggestion call after every turn that leaves a proposal standing, whatever the draft's
visibility, invites, or team. A turn that created the topic SHALL get none. A sent yes SHALL create the topic in that
turn, through the agreement check that reads it as the user's own message.

#### Scenario: Public, inviting, and team proposals each get one

- **WHEN** Carl proposes a public topic on the user's team, an invite topic with an invite email, or a private topic
- **THEN** the suggestion call runs for each, and the composer can show "Yes, create it"

#### Scenario: A created topic gets none

- **WHEN** the user's message agrees and the turn creates the topic
- **THEN** no suggestion call runs and no suggestion shows when the conversation ends

#### Scenario: A sent yes creates the topic at once

- **WHEN** the user accepts "Yes, create it" and sends it
- **THEN** the agreement check reads it as agreeing, the topic is created in that turn, and Carl does not ask again

### Requirement: The team page's chooser opens the new inspection dialog with that Team preset

The "Inspection" choice of the chooser that the team page's New topic option opens SHALL open the new
inspection dialog with that Team preset, as the chooser's other choices preset it, so the inspection Topic is created
on that Team. The choice SHALL show and open by the rule of the New Topic dialog's third choice, which the requirement
"The New Topic button offers the chat" states.

The plans redirect scenario names the previous behavior to guard against.

#### Scenario: An inspection is chosen from a team page
- **GIVEN** a Team's leader who passes `inspection:create`
- **WHEN** the leader picks New topic in the team's Add Topic picker and then "Inspection"
- **THEN** the new inspection dialog opens with that Team preset, and the create writes the inspection Topic on that
  Team

#### Scenario: A leader who does not pass the gate is led to the plans page from a team page
- **GIVEN** a signed-in non-admin leader on the web
- **WHEN** the leader picks New topic and presses Inspection
- **THEN** the existing inspection setup opens with the Team preset without a plans redirect and applies normal authorization

#### Scenario: An admin chooses Skill on a team page
- **WHEN** an admin who can add a Topic to a Team chooses New topic and then Skill
- **THEN** the ordinary Topic form opens as New skill with the same Team preset, and the normal team assignment follows a successful save

### Requirement: Confirm New Topic edits from tool results
The New Topic reply SHALL correct direct claims of changes unsupported by the relevant completed tool before speech, display and storage. The check SHALL distinguish a draft edit from creating a Topic.

#### Scenario: The draft contains an instruction
- **WHEN** the reply says a line is gone from the draft after a suggestion alone
- **THEN** Carl reports that he did not remove it and keeps the rest of the answer

#### Scenario: A different field was saved
- **WHEN** a successful draft call changes the title and the reply claims to have edited the prompt
- **THEN** the claim about the prompt is corrected

#### Scenario: A true reply
- **WHEN** a reply describes a confirmed save, current value, release, or list of changes in another product
- **THEN** the reply keeps that text
