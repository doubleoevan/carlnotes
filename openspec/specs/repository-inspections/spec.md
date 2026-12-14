# repository-inspections Specification

## Purpose
Read a public GitHub repository for an inspection Topic: create the Topic and its Inspection Repository, measure and pick
what is inspected, start each Inspection at one pinned commit on its schedule, and follow the repository as it changes.

## Requirements

### Requirement: An inspection Topic is created from a public GitHub repository url and an inspection kind

This requirement and its scenarios apply to the public URL path. A user who passes `inspection:create` SHALL create an inspection Topic from a repository url and an inspection kind
from `inspectionKinds`, which includes `performance` and `quality`. The create SHALL write the Topic with its `inspection_kind`, its
Inspection Repository, and its first Inspection together, or nothing. A visitor's create SHALL be refused with a 401.

#### Scenario: A user on the Enterprise plan creates a Performance inspection

- **GIVEN** a user on the Enterprise plan who inspects no repository
- **WHEN** they create an inspection Topic from `https://github.com/acme/shop` with the inspection kind `performance`
- **THEN** a Topic with `inspection_kind` `performance` is written
- **AND** its `topic_repositories` row holds GitHub's repository id, the GitHub owner `acme`, the name `shop`, the
  default branch, and the visibility `public`

#### Scenario: An unknown inspection kind is refused

- **WHEN** a create names an inspection kind that `inspectionKinds` does not hold
- **THEN** the create is refused and no Topic is written

#### Scenario: A refused create writes nothing

- **WHEN** a create is refused for any reason
- **THEN** no Topic, no Inspection Repository, and no Inspection is written

#### Scenario: A visitor is refused

- **WHEN** a visitor sends a create for `https://github.com/acme/shop`
- **THEN** the response is 401, and no request is sent to GitHub

### Requirement: A repository url names one repository on github.com

The url SHALL name one repository on `github.com` by its owner and its name, as `https://github.com/acme/shop` does.
A url on another host, or one that names no owner and name, SHALL be refused as not a GitHub repository url before
any request is sent. The owner and the name SHALL be checked as GitHub names before they enter a request path.

#### Scenario: A url on another host is refused

- **WHEN** a user submits `https://gitlab.com/acme/shop`
- **THEN** the create is refused as not a GitHub repository url, and no request is sent to GitHub

#### Scenario: A url with no repository name is refused

- **WHEN** a user submits `https://github.com/acme`
- **THEN** the create is refused as not a GitHub repository url

### Requirement: Only a public repository that is not archived is inspected

This requirement and its scenarios apply to the public URL path. A create SHALL be refused if the repository reader reports the repository as archived, as not found, or with a
visibility that is not public. The GitHub reader's token reads a private repository as not found, as it reads a deleted
one, so a private repository SHALL be refused as not found. Each refusal SHALL name its reason, and no Topic SHALL be
written.

#### Scenario: A private repository is refused as not found

- **WHEN** GitHub returns not found to the reader's token for a private repository at the url's owner and name
- **THEN** the create is refused as not found, as the url of a deleted repository is

#### Scenario: A reader that reports a private repository

- **WHEN** a repository reader reports the repository's visibility as private
- **THEN** the create is refused as not public

#### Scenario: An archived repository is refused

- **WHEN** the repository reader reports the repository as archived
- **THEN** the create is refused as an archived repository

#### Scenario: A repository GitHub does not find is refused

- **WHEN** GitHub finds no repository at the url's owner and name
- **THEN** the create is refused as not found

### Requirement: A preview reads the repository and writes nothing

Before a create, the preview SHALL read the repository by its url and optional module paths. It SHALL return the
GitHub owner and name, each module's inspectable size, the measured size of what is picked against the limit, and the
estimate for that size. It SHALL write, reserve, and charge nothing, and SHALL refuse what the create would refuse. The
new inspection dialog and `create_inspection` SHALL call the same preview.

#### Scenario: A preview writes nothing

- **WHEN** a user on the Enterprise plan previews `https://github.com/acme/shop`
- **THEN** the preview returns `acme/shop`, its repository modules with their sizes, its measured size of 2,900,000
  bytes, and an inspection estimate of 3880 cents
- **AND** no Topic, no Inspection Repository, and no Inspection is written, and nothing is reserved or charged

#### Scenario: A preview of picked modules estimates what they pick

- **GIVEN** a repository of 14,800,000 measured bytes whose `apps/api` is 3,000,000 bytes
- **WHEN** a user previews it with the module path `apps/api`
- **THEN** the preview returns a measured size of 3,000,000 bytes and an inspection estimate of 4000 cents

#### Scenario: A preview refuses what the create refuses

- **WHEN** a user previews the url of an archived repository
- **THEN** the preview is refused as an archived repository, as the create would be

### Requirement: inspection:create is asked with no repository known

The new inspection dialog's opening, the preview, and the create SHALL each ask `inspection:create`, which
`authorization` rules, with the requested entitlement and no repository. The repositories a user already inspects SHALL NOT change its result. A
user who fails it SHALL be refused as a plan without inspections, and no request SHALL be sent to GitHub for them.

#### Scenario: A user on the Premium plan is refused

- **GIVEN** a user on the Premium plan, who requests paid Performance and fails `inspection:create`
- **WHEN** they send a preview or a create
- **THEN** it is refused as a plan without inspections, and no request is sent to GitHub

#### Scenario: A user who already inspects a repository still opens the dialog

- **GIVEN** a user on the Enterprise plan who owns an inspection Topic for `acme/shop`
- **WHEN** they open the new inspection dialog
- **THEN** `inspection:create` is asked with no repository and passes, and the dialog shows its url field

### Requirement: Paid inspection creation checks the repository limit after lookup

Preview and creation SHALL count distinct GitHub repository IDs across the owner’s current paid inspection Topics. Multiple kinds on one repository count once. Exclude free public allowance Topics from the limit and active paid repository choices. After lookup, refuse a non-admin at `repositoryLimit` only for a repository outside that set. Admins are exempt.

#### Scenario: A second repository is refused

- **GIVEN** a user on the Enterprise plan, whose `repositoryLimit` is 1, who owns an inspection Topic for `acme/shop`
- **WHEN** they submit the url of `acme/billing` in the new inspection dialog
- **THEN** the preview is refused as over the repository limit, and the dialog shows that reason and keeps its url field

#### Scenario: The limit is asked again at the create

- **GIVEN** a user whose preview of `acme/billing` passed while they inspected no repository
- **WHEN** they create an inspection Topic for `acme/shop` in another tab and then send the create for `acme/billing`
- **THEN** the create is refused as over the repository limit, and nothing is written

#### Scenario: A repository the user already inspects is not over the limit

- **GIVEN** a user on the Enterprise plan who owns a Performance inspection Topic for `acme/shop`
- **WHEN** they submit the url of `acme/shop` again
- **THEN** the preview is not refused as over the repository limit
- **AND** it is refused as a duplicate, because they already own a Performance inspection Topic for `acme/shop`

#### Scenario: Two inspection kinds of one repository count once

- **WHEN** an owner's inspection Topics of two inspection kinds name one GitHub repository id
- **THEN** the owner inspects one repository

#### Scenario: A deleted inspection Topic frees its repository

- **GIVEN** a user on the Enterprise plan who deleted their one inspection Topic, which was for `acme/shop`
- **WHEN** they submit the url of `acme/billing`
- **THEN** the preview is not refused as over the repository limit, because the limit counts the Topics they own now

#### Scenario: An admin is not refused for the limit

- **GIVEN** an admin who owns an inspection Topic for `acme/shop`
- **WHEN** the admin creates an inspection Topic for `acme/billing`
- **THEN** the create is not refused as over the repository limit

### Requirement: An owner has one inspection Topic for each repository and inspection kind

An inspection Topic SHALL be unique on its owner, the GitHub repository id, and the inspection kind. A create that
matches an inspection Topic the user already owns SHALL be refused as a duplicate. Two owners SHALL each be able to
inspect the same repository.

#### Scenario: The same repository and inspection kind again

- **GIVEN** an owner with a Performance inspection Topic for `acme/shop`
- **WHEN** they create a Performance inspection Topic from the same url
- **THEN** the create is refused as a duplicate

#### Scenario: The repository's new name is still a duplicate

- **GIVEN** an owner with a Performance inspection Topic for a repository that was renamed after the Topic was made
- **WHEN** they create a Performance inspection Topic from the url of the new name
- **THEN** the create is refused as a duplicate, because the GitHub repository id is the same

#### Scenario: Another module of the same repository

- **GIVEN** an owner with a Performance inspection Topic for `acme/shop` whose module paths hold `packages/api`
- **WHEN** they create a Performance inspection Topic for `acme/shop` with the module path `packages/web`
- **THEN** the create is refused as a duplicate, because the picked modules belong to the one Inspection Repository

#### Scenario: Two owners inspect one repository

- **GIVEN** an owner with a Performance inspection Topic for `acme/shop`
- **WHEN** another user on the Enterprise plan creates a Performance inspection Topic for `acme/shop`
- **THEN** the create passes

### Requirement: A paid inspection Topic counts against the Topic limit

A paid inspection Topic SHALL count against its owner's `topicLimit` like any Topic, and a create by an owner at their
topic limit SHALL be refused as any Topic's create is.

#### Scenario: An owner at the topic limit is refused

- **GIVEN** a user on the Enterprise plan who owns as many Topics as their `topicLimit`
- **WHEN** they create an inspection Topic
- **THEN** the create is refused for the topic limit

#### Scenario: An inspection Topic takes one of the owner's Topics

- **WHEN** an owner creates an inspection Topic
- **THEN** the Topics they have left to create go down by one

### Requirement: An inspection Topic's name and prompt are written by code

The Topic's name SHALL default to the repository's name without its owner, in capitalized words split at each dash,
underscore, or dot, then the inspection kind's name. Its prompt SHALL be written by code from the repository's name,
the inspection kind, and the repository's description, with no model call, and SHALL never be empty. Both SHALL pass
the save checks that any Topic's name and prompt pass, so the topic image, search, and moderation work unchanged.

#### Scenario: The default name

- **WHEN** a Performance inspection Topic is created for `acme/shop`
- **THEN** its name is "Shop Performance"

#### Scenario: A repository name with separators

- **WHEN** a Performance inspection Topic is created for `roastery/bean-market_v2`
- **THEN** its name is "Bean Market V2 Performance"

#### Scenario: A repository with no description

- **WHEN** the repository has no description
- **THEN** the Topic's prompt still names the repository and the inspection kind

### Requirement: An inspection Topic has no Sources and no Scans

Creating an inspection Topic SHALL write no Source and no `scans` row. No path SHALL start a Scan for it: the Scan sweep
SHALL leave it out, and a manual Scan from the web, the app, or MCP `start_scan` SHALL be refused. Personal sources
SHALL never match it.

#### Scenario: A manual Scan is refused

- **WHEN** the owner asks for a manual Scan of an inspection Topic
- **THEN** the request is refused, and no `scans` row is written

#### Scenario: The Scan sweep leaves it out

- **GIVEN** an inspection Topic, which has no completed Scan
- **WHEN** the Scan sweep loads the Topics to scan
- **THEN** the inspection Topic is not among them

#### Scenario: Personal sources pass it by

- **WHEN** a Personal sources item is matched to its sender's Topics
- **THEN** no inspection Topic is offered or matched

### Requirement: An inspection Topic's podcast is always on

An inspection Topic's podcast SHALL always be on, and nothing SHALL turn it off. No podcast switch SHALL be shown for
it, on its page or in its edit form, on the web and in the app. Sharing a Comment with the podcast SHALL NOT be
offered on an inspection Topic.

#### Scenario: No podcast switch

- **WHEN** the owner opens an inspection Topic's page or its edit form
- **THEN** neither shows a podcast switch

#### Scenario: A Comment has no share control

- **WHEN** an editor reads a Comment on an inspection Topic
- **THEN** the Comment offers no sharing with the podcast

### Requirement: An inspection Topic's edit form holds its name, schedule, visibility, Team, image, tags, and workspaces

The edit form of an inspection Topic, titled "Edit your inspection", SHALL offer its name, the new inspection dialog's
schedule field, its Team, its image, its tags, and its workspaces table last, on the web and in the app, and its
visibility unless its kind fixes it, and `performance` fixes none. It SHALL have no prompt field, no Sources, no max
results, and no podcast switch, and its edit SHALL open the form with no choice and no chat panel.

#### Scenario: The owner opens the edit form

- **WHEN** the owner opens an inspection Topic's edit form on the web or in the app
- **THEN** it is titled "Edit your inspection" and shows the name, the schedule, the visibility, the Team, the image,
  the tags, and the workspaces table at the bottom
- **AND** it shows no prompt field, no Sources, no max results, and no podcast switch

#### Scenario: The owner moves the schedule

- **WHEN** the owner saves the second Friday at 2:00 PM from the edit form
- **THEN** the Topic's scheduled week is `second`, its scheduled day is `friday`, and its scheduled time is `14:00`,
  and its Clipboard card reads "Monthly on the second Friday at 2:00 PM UTC"

#### Scenario: The owner saves a new pick with the form

- **WHEN** the owner switches on a workspace in the edit form and saves
- **THEN** the pick is saved before the Topic's other fields, and a refused pick shows under the table and keeps the
  form open with nothing else saved

#### Scenario: The edit opens the form with no choice

- **WHEN** the owner picks the edit of an inspection Topic, on the web or in the app
- **THEN** the form opens, and no choice between the form and the chat is shown

#### Scenario: The owner renames the Topic

- **WHEN** the owner saves a new name from the edit form
- **THEN** the Topic has the new name, and its Inspection Repository, its module paths, and its schedule are as they were

#### Scenario: The owner changes the tags

- **WHEN** the owner saves new tags from the edit form
- **THEN** the Topic has the new tags, as any Topic's edit saves them

### Requirement: A change to an inspection Topic's prompt, frequency, max results, or Sources is refused

The api SHALL refuse a save that changes an inspection Topic's prompt, its frequency, or its max results, or that adds,
changes, or removes a Source, and SHALL write nothing. The MCP `edit_topic` tool and the chat's Topic Tools SHALL refuse
the same changes.

#### Scenario: A Source edit is refused

- **WHEN** an editor saves an inspection Topic with a Source added
- **THEN** the save is refused, and the Topic has no Source

#### Scenario: A new prompt is refused

- **WHEN** an editor sends the api a save with a new prompt for an inspection Topic
- **THEN** the save is refused, and the Topic keeps the prompt that code wrote

#### Scenario: edit_topic is refused

- **WHEN** an AI Agent calls `edit_topic` with a frequency for an inspection Topic
- **THEN** the tool refuses the change, and the Topic's `frequency` column still holds the default

#### Scenario: A Topic Tool is refused

- **WHEN** a chat's Topic Tool asks to change an inspection Topic's max results or to add a Source
- **THEN** the change is refused, and nothing is written

### Requirement: An inspection Topic's visibility works like any Topic's

An inspection Topic for a public repository SHALL start private. Its owner may change visibility unless the kind fixes it. Performance has no fixed visibility. An `unavailable` pause sets the Topic private and blocks changes. Invites, Teams and Subscriptions work like any Topic’s. A public repository grants no access to its inspection. Return 404 to anyone who cannot view the private Topic.

#### Scenario: A private inspection Topic of a public repository

- **GIVEN** a private inspection Topic for the public repository `acme/shop`
- **WHEN** a non-member requests the Topic
- **THEN** the response is 404, identical to a Topic id that matches nothing

#### Scenario: The owner makes it public

- **WHEN** the owner sets a Performance inspection Topic's visibility to public
- **THEN** the Topic's visibility is public, and its own url opens for a visitor

#### Scenario: A new inspection Topic is private

- **WHEN** an inspection Topic is created
- **THEN** its visibility is private

#### Scenario: An unavailable pause is the one exception

- **GIVEN** a public inspection Topic whose Inspection Repository is paused as `unavailable`
- **WHEN** the owner sets its visibility to public
- **THEN** the change is refused while that pause lasts, where any other Topic's owner may change the visibility

### Requirement: Leaving Enterprise stops paid inspections and preserves read access

If the owner leaves the Enterprise plan, their paid inspection Topics SHALL stay, and their podcast episodes, Inspection
Findings, and Fix Prompts SHALL stay readable as before. No scheduled Inspection SHALL start for them, and a manual
start SHALL be refused as a plan without inspections. Nothing SHALL be deleted.

#### Scenario: The owner moves to the Premium plan

- **GIVEN** an owner with an inspection Topic whose plan changes from Enterprise to Premium
- **WHEN** 30 days have passed since the Topic's last Inspection started
- **THEN** the sweep starts nothing for it, and the Topic's page still shows its podcast episodes and findings

#### Scenario: A manual start after leaving

- **WHEN** an editor asks for a manual Inspection of a Topic whose owner's plan allows no inspection
- **THEN** the gate rejects `inspection:start`, and the start is refused as a plan without inspections

#### Scenario: The owner comes back

- **WHEN** the owner's plan allows inspections again
- **THEN** the Topic is scheduled again by the 30 day rule

### Requirement: Every repository read goes through one repository reader

A `RepositoryReader` SHALL be the one boundary to a repository's bytes. It SHALL read the repository's metadata by url,
the default branch's commit SHA, the tree listing with each blob's path and size, a few small files, the archive at a
commit as a stream, the latest releases with each body as text, and the count of commits between two commit SHAs.
Nothing outside a reader SHALL know where the bytes come from.

#### Scenario: The metadata read

- **WHEN** the reader reads a repository by url
- **THEN** it returns the GitHub repository id, the GitHub owner, the name, the default branch, the visibility, the
  archived flag, the homepage, and the description

#### Scenario: The releases read

- **WHEN** the reader reads a repository's latest three releases
- **THEN** it returns each release with its body as text, which GitHub's releases api returns

#### Scenario: A later reader for private repositories

- **WHEN** a reader that holds a GitHub App installation token is added
- **THEN** no code outside the readers changes

### Requirement: The GitHub reader sends a token that is granted no permission

This requirement and its scenarios apply to the public URL path. The GitHub reader SHALL send its requests to the GitHub REST api with `GITHUB_PUBLIC_TOKEN`, a token that is granted no
permission. It SHALL NOT send the release sync's `GITHUB_TOKEN`. The token SHALL read what an anonymous request reads,
so a private repository SHALL return not found to it, as a deleted one does. With no `GITHUB_PUBLIC_TOKEN` set the
reader SHALL fail and SHALL send no request.

#### Scenario: No token is set

- **GIVEN** no `GITHUB_PUBLIC_TOKEN`
- **WHEN** a create or an Inspection asks the GitHub reader for a repository
- **THEN** the read fails, and no unauthenticated request is sent

#### Scenario: The token cannot read a private repository

- **WHEN** the GitHub reader reads a private repository with `GITHUB_PUBLIC_TOKEN`
- **THEN** the read returns not found, as an anonymous read would

#### Scenario: The release sync's token is not sent

- **GIVEN** an instance with `GITHUB_TOKEN` set and no `GITHUB_PUBLIC_TOKEN`
- **WHEN** an Inspection asks the GitHub reader for a repository
- **THEN** the read fails, and `GITHUB_TOKEN` is sent in no request

### Requirement: The GitHub reader sends its token to api.github.com alone

The GitHub reader SHALL build each `api.github.com` url from a parsed owner and name. It SHALL follow a redirect only to
`api.github.com` or `codeload.github.com`, and SHALL send `Authorization` to `api.github.com` alone.

#### Scenario: A redirect to another host is not followed

- **WHEN** a response from `api.github.com` redirects to a host that is neither `api.github.com` nor
  `codeload.github.com`
- **THEN** the reader follows no redirect, sends that host no request, and the read fails

#### Scenario: The archive's redirect is sent no token

- **WHEN** the archive read is redirected from `api.github.com` to `codeload.github.com`
- **THEN** the reader follows it and sends `codeload.github.com` no `Authorization` header

#### Scenario: A rename's redirect is followed

- **WHEN** `api.github.com` redirects a renamed repository's read to its new url on `api.github.com`
- **THEN** the reader follows it with its token

### Requirement: The fixture reader serves a folder with no network

A fixture reader SHALL implement the same reads over a folder, for the evaluation and the tests, with no network. It
SHALL serve a fixture's releases from its `releases/` folder, and a fixture's context pages SHALL come from the files
that its manifest lists.

#### Scenario: The evaluation needs no GitHub

- **WHEN** the evaluation reads a fixture repository
- **THEN** every read is served from the fixture's folder, and no request leaves the process

#### Scenario: A fixture's releases come from its folder

- **GIVEN** a fixture whose `releases/` folder holds two files
- **WHEN** the fixture reader reads its latest three releases
- **THEN** it returns those two, each with its file's text as the body

### Requirement: Nothing from a repository is executed

Nothing from a repository SHALL ever be executed, installed, or imported. The worker SHALL hold no `git` binary and
SHALL clone nothing. A repository's files SHALL be read as bytes alone.

#### Scenario: A repository with an install script

- **GIVEN** a repository whose `package.json` has a `postinstall` script
- **WHEN** an Inspection reads it
- **THEN** no script starts, and no dependency is installed

### Requirement: A file is inspectable by its module, its size, and its extension

A file SHALL belong to a picked module or the whole selected repository and contain at most 200,000 bytes. Keep approved source, config and schema extensions and a `README` at the repository or selected module root. Quality also admits its scoped rulebook and other text source languages. Performance SHALL also admit the deployment and infrastructure paths below. All existing exclusions still apply.

#### Scenario: A large source file is left out

- **WHEN** a source file is 250,000 bytes
- **THEN** it is not inspectable

#### Scenario: An image is left out

- **WHEN** an image has no listed extension and matches no allowed name or path
- **THEN** it is not inspectable

#### Scenario: A README at a module's root is kept

- **WHEN** a picked repository module has a `README` at its root
- **THEN** the `README` is inspectable

#### Scenario: A file outside the picked modules is left out

- **GIVEN** an Inspection Repository whose module paths hold `packages/api`
- **WHEN** a source file is at `packages/web/src/cart.ts`
- **THEN** it is not inspectable

#### Scenario: A Performance selection contains deployment files

- **WHEN** a selected service contains `Dockerfile`, `Dockerfile.worker`, `api.Dockerfile`, `Procfile`, `Procfile.production`, `main.tf` and `worker.tf.json`
- **THEN** Performance includes those files in both its measured size and its snapshot
- **AND** unrelated extensionless files, Terraform state and local environment files stay out

### Requirement: Dependency, build, lock, minified, and generated files are not inspectable

A file SHALL NOT be inspectable if it is under `node_modules`, `vendor`, `dist`, `build`, `out`, `target`, `coverage`,
`.git`, or `__pycache__`, or if it is a lockfile, a minified file, a test snapshot file, or generated code. Generated
code SHALL be recognized by its path alone: a name that holds `.gen.`, `.generated.`, `_pb2.`, or `.pb.`, a
`generated` or `__generated__` folder above it, or a `.json` file under a `migrations` folder. No rule SHALL read a
file's content.

#### Scenario: A vendored dependency is left out

- **WHEN** a source file is under a `vendor` folder
- **THEN** it is not inspectable

#### Scenario: A lockfile is left out

- **WHEN** a file is a package manager's lockfile
- **THEN** it is not inspectable

#### Scenario: Generated code is left out by its name

- **WHEN** a source file is named `routeTree.gen.ts` or `orders_pb2.py`
- **THEN** it is not inspectable

#### Scenario: A generated folder is left out

- **WHEN** a source file is under a `__generated__` folder
- **THEN** it is not inspectable

#### Scenario: A migration snapshot is left out

- **WHEN** a file is `packages/db/migrations/meta/0042_snapshot.json`
- **THEN** it is not inspectable, while `packages/db/migrations/0042_orders.sql` beside it is

#### Scenario: A first line that says generated leaves nothing out

- **GIVEN** a source file at `src/schema.ts` whose first line says that it is generated
- **WHEN** the inspectable files are listed
- **THEN** the file is inspectable, because its path matches no generated rule

### Requirement: Quality reads selected tests for duplicated fixtures and setup

For Quality only, admit selected tests for fixture and setup duplication. The following exclusions apply to other kinds. A file SHALL NOT be inspectable if it is under a `test`, `tests`, or `__tests__` folder or its name holds `.test.` or
`.spec.`, because a slow test is not an Inspection Finding.

#### Scenario: A test beside its source

- **WHEN** a file is named `cart.test.ts`
- **THEN** it is not inspectable

#### Scenario: A tests folder

- **WHEN** a source file is under a `tests` folder
- **THEN** it is not inspectable

### Requirement: A repository's size is measured from the tree listing with no download

The measured size SHALL be the sum of the blob sizes of the inspectable files, read from GitHub's tree listing at a
commit. Measuring SHALL download no file. A listing that GitHub cuts short SHALL be read again folder by folder. Every
inspectable rule reads a path or a blob size, so the measured size and the snapshot SHALL hold the same files. The size
SHALL NOT be a token count, a line count, or GitHub's `size` field.

#### Scenario: A repository with large binaries

- **GIVEN** a repository with 400,000 bytes of inspectable files and 300 MB of images
- **WHEN** its size is measured
- **THEN** the measured size is 400,000 bytes

#### Scenario: Measuring reads no file

- **WHEN** a repository is measured for the picker
- **THEN** the reader's tree listing and its manifest read are the only reads

#### Scenario: A listing that GitHub cuts short

- **GIVEN** a repository whose tree listing GitHub cuts short at 100,000 entries
- **WHEN** its size is measured
- **THEN** the tree is read again folder by folder, and the measured size counts every inspectable file

#### Scenario: The measured size and the snapshot hold the same files

- **GIVEN** a repository measured at 900,000 bytes at commit `abc1234`
- **WHEN** an Inspection stores its snapshot of `abc1234` with the same module paths
- **THEN** the snapshot holds every file the measure counted and no other, 900,000 bytes in all

### Requirement: The measured size is stored at the create and at each pin

The measured size SHALL be stored as `topic_repositories.inspectable_bytes` at the create and at each pin, and as
`inspections.inspectable_bytes` on the row whose pin measured it.

#### Scenario: A pin stores the measured size

- **GIVEN** an Inspection Repository whose `inspectable_bytes` is 14,800,000 from its create
- **WHEN** an Inspection's pin measures its module paths at 15,100,000 bytes
- **THEN** the Inspection Repository's `inspectable_bytes` and the Inspection's `inspectable_bytes` are both 15,100,000

### Requirement: The inspection size limit is 40,000,000 bytes, against abuse alone

`INSPECTION_SIZE_LIMIT_BYTES` in `packages/contracts/inspections.ts` SHALL be 40,000,000, the one copy of the
inspection size limit. The limit SHALL stop abuse alone: the finding pass's spend limit bounds what an Inspection reads,
and no byte count SHALL. An Inspection SHALL read at most that measured size, and the size SHALL be measured again at
every pin.

#### Scenario: A repository at the limit

- **WHEN** a repository's measured size is exactly 40,000,000 bytes
- **THEN** it is at the limit and not over it

#### Scenario: The limit is shown in megabytes

- **WHEN** the picker shows the limit
- **THEN** it reads "40.0 MB", in megabytes of 1,000,000 bytes with one decimal

#### Scenario: A repository of CarlNotes's size is read whole

- **GIVEN** a repository of 14,800,000 measured bytes whose `apps/api` and `apps/web` are 3,000,000 bytes each
- **WHEN** an inspection Topic is created for it with no module picked
- **THEN** the create is not refused for its size, and its Inspections may read every inspectable file

### Requirement: A repository whose tree is over 1 GB is refused at the create and paused at the pin

The archive is the whole repository whatever is picked. So the create and the pin SHALL also sum every blob size in the
tree. A create of a repository whose sum is over 1 GB SHALL be refused as over 1 GB, and a pin that finds one SHALL
pause the Inspection Repository with the reason `oversized`.

#### Scenario: A repository of large assets is refused at the create

- **GIVEN** a repository with 400,000 bytes of inspectable files and 2 GB of datasets
- **WHEN** a user submits its url
- **THEN** the preview and the create are refused as over 1 GB, and no archive is read

#### Scenario: A repository that grows past 1 GB is paused at the pin

- **GIVEN** an inspection Topic whose repository's tree has grown to 1.2 GB
- **WHEN** its next Inspection's pin sums the tree
- **THEN** the Inspection Repository is paused with the reason `oversized`, and no archive is read

#### Scenario: A repository under 1 GB passes

- **GIVEN** a repository with 400,000 bytes of inspectable files and 300 MB of images
- **WHEN** a user creates an inspection Topic for it
- **THEN** the create is not refused for the tree's size

### Requirement: Repository modules are detected from four workspace manifests and the top-level folders

Repository modules SHALL be detected from the tree listing and four manifests read through the repository reader:
`package.json` `workspaces`, `pnpm-workspace.yaml` `packages`, `go.work` `use`, and `Cargo.toml` `[workspace]
members`, with their globs matched against the tree. Each file SHALL belong to exactly one module.

#### Scenario: A package.json workspace

- **GIVEN** a root `package.json` whose `workspaces` holds `packages/*`, and folders `packages/api` and `packages/web`
- **WHEN** the repository modules are detected
- **THEN** `packages/api` and `packages/web` are each a repository module

### Requirement: Every file outside the workspace members is the module `.`

Every file outside the workspace members, the files at the root among them, SHALL be one repository module, `.`. A
repository with none of the manifests SHALL group its files by top-level folder, and its files at the root SHALL be the
module `.`.

#### Scenario: A folder outside the workspace members

- **GIVEN** the same workspace and a top-level `scripts` folder
- **WHEN** the repository modules are detected
- **THEN** `scripts` is no repository module of its own, and its files and the files at the root are the module `.`

#### Scenario: A repository with no workspace manifest

- **WHEN** a repository has none of the four manifests
- **THEN** its top-level folders and its root files are its repository modules

#### Scenario: A file of a workspace member

- **WHEN** a file is under a workspace member and under that member's top-level folder
- **THEN** it belongs to the workspace member alone

### Requirement: Module paths are stored on the Inspection Repository, and null means the whole repository

`topic_repositories.module_paths` SHALL be null for the whole repository, or else sorted repository-relative folder
paths with `.` for the files at the root. A create that picks no repository module SHALL store null, so a repository
module added later is inspected without anyone picking it.

#### Scenario: A create with no pick stores null

- **WHEN** an inspection Topic is created for a repository of 600,000 measured bytes with no module picked
- **THEN** its Inspection Repository's module paths are null

#### Scenario: A module added to a small repository

- **GIVEN** an Inspection Repository whose module paths are null
- **WHEN** a later commit adds a top-level folder of source files
- **THEN** the next Inspection reads that folder

#### Scenario: Picked paths are sorted

- **WHEN** a user picks the root files and `packages/web` and `packages/api`
- **THEN** the stored module paths are `.`, `packages/api`, `packages/web`

### Requirement: The module picker is optional, and a repository over the limit must pick

The module picker SHALL be an option for every repository. It SHALL list each module with its inspectable size and a
running total of the picked modules against the limit, as "12.4 MB of 40.0 MB". A repository at or under the limit
SHALL be read whole unless the user picks modules. A create SHALL be refused if its picked modules total over the
limit, if it names a path that is no detected module, or if it picks none for a repository over the limit.

#### Scenario: The running total

- **GIVEN** a repository of 60,000,000 measured bytes
- **WHEN** a user picks modules that total 12,400,000 bytes
- **THEN** the picker reads "12.4 MB of 40.0 MB"

#### Scenario: A pick over the limit is refused

- **WHEN** a create names module paths that total 41,000,000 measured bytes
- **THEN** the create is refused as over the inspection size limit

#### Scenario: A repository at or under the limit is read whole unless the user picks

- **WHEN** a user submits the url of a repository at or under the limit and picks no module
- **THEN** the create stores no module paths, and its Inspections read the whole repository

#### Scenario: A repository at or under the limit may still pick

- **GIVEN** a repository of 14,800,000 measured bytes
- **WHEN** a user opens the picker and picks `apps/api` alone
- **THEN** the create stores `apps/api` as the module paths

#### Scenario: A repository over the limit must pick

- **WHEN** a create of a repository of 60,000,000 measured bytes names no module path
- **THEN** the create is refused as over the inspection size limit

#### Scenario: A path that is no module is refused

- **WHEN** a create names a module path that the detection did not return
- **THEN** the create is refused

### Requirement: The module picker says workspaces and lists the rest as Everything else

The picker's copy SHALL call a module a workspace, as "Pick workspaces". Each row SHALL show the module's path in a
monospace font, except the module `.`, which SHALL read "Everything else" in the body font and SHALL be listed last.

#### Scenario: A workspace repository's rows

- **GIVEN** a repository whose modules are `packages/api`, `packages/web`, and `.`
- **WHEN** the picker opens
- **THEN** it lists `packages/api`, `packages/web`, and "Everything else", in that order

### Requirement: An editor picks the modules again

A user who passes `topic:edit` SHALL be able to pick an Inspection Repository's modules again in the workspaces table of the
edit form that "Edit inspection" opens, which takes the place of "Edit topic" in the action menu of the Topic's page and
of its podcast episode pages, in both apps. A save of module paths at or under the limit SHALL store them, a save of no
module path SHALL store null if the whole repository is at or under the limit, and a save over the limit SHALL be
refused.

#### Scenario: The action menu offers Edit inspection

- **WHEN** an editor opens the action menu of an inspection Topic's page or of one of its podcast episode pages, in
  either app
- **THEN** "Edit inspection" is its one option that edits the Topic, with no "Edit topic", and it opens the edit form
  with the saved workspaces switched on in the table at the bottom
- **AND** a follower's action menu shows no "Edit inspection"

#### Scenario: An editor drops a module

- **GIVEN** an Inspection Repository whose picked modules grew to 41,000,000 measured bytes
- **WHEN** an editor saves module paths that total 30,000,000 bytes
- **THEN** the Inspection Repository stores the new module paths

#### Scenario: An editor goes back to the whole repository

- **GIVEN** an Inspection Repository whose module paths hold `apps/api` in a repository of 14,800,000 measured bytes
- **WHEN** an editor saves no module path
- **THEN** the Inspection Repository's module paths are null

#### Scenario: A subscriber cannot pick

- **WHEN** a subscriber with no role on the Topic saves module paths
- **THEN** the save is refused

### Requirement: An Inspection Repository keeps how many workspaces its repository has

An Inspection Repository SHALL store `module_count`, how many workspaces the repository has, at its create, at each pin, and
at each save of picked module paths. An Inspection Repository written before the column SHALL read null until one of those,
and its Clipboard SHALL read the picked count with no total.

#### Scenario: A pin counts the workspaces

- **GIVEN** an Inspection Repository with two picked workspaces in a repository of five
- **WHEN** an Inspection pins its commit
- **THEN** the Inspection Repository's `module_count` is 5, and its Clipboard reads "Workspaces · 2 of 5"

#### Scenario: A row from before the column

- **GIVEN** an Inspection Repository whose `module_count` is null, with two picked workspaces
- **WHEN** a user views its page
- **THEN** its Clipboard reads "Workspaces · 2"

### Requirement: Each Inspection copies the module paths it read

Each Inspection SHALL copy onto its own `inspections` row the module paths it read, as they were at its pin. A later
change to the Inspection Repository's module paths SHALL NOT change an earlier Inspection's row.

#### Scenario: The module paths change after an Inspection

- **GIVEN** an Inspection that read `packages/api`
- **WHEN** an editor later picks `packages/api` and `packages/web`
- **THEN** the earlier Inspection's row still holds `packages/api` alone

### Requirement: An Inspection is one execution at one commit in its own workflow

An Inspection SHALL be one `inspections` row: one execution at one commit SHA, with a status of `running`, `succeeded`,
or `failed` and a failure reason if it failed. It SHALL be its own workflow, `runInspectionWorkflow`: it SHALL write no
`scans` row, and the Scan workflow's commands SHALL NOT change.

#### Scenario: An Inspection writes no Scan

- **WHEN** an Inspection succeeds
- **THEN** the Topic has no `scans` row

#### Scenario: A failed Inspection says why

- **WHEN** an Inspection fails
- **THEN** its row has the status `failed` and a failure reason

### Requirement: A start checks, inserts the row, reserves, and starts the workflow in that order

The api and the sweep SHALL start an Inspection through one function, in this order: the refusals, the insert of the
`inspections` row as `running`, the reservation, and the start of `runInspectionWorkflow` with the id
`inspection-<inspectionId>`. A refusal SHALL write no row and reserve nothing. A reservation that is rejected or a
workflow start that fails SHALL mark the row `failed` and release the reservation.

#### Scenario: The row comes first

- **WHEN** an Inspection is started
- **THEN** its `inspections` row exists with the status `running` before anything is reserved and before its workflow
  starts

#### Scenario: A refusal writes no row

- **WHEN** a start is refused for a pause, a spent budget, the cutoff, the start gate, or an unchanged commit
- **THEN** no `inspections` row is written, and nothing is reserved

#### Scenario: A rejected reservation marks the row failed

- **GIVEN** a start that passed the start gate and wrote its `running` row
- **WHEN** its reservation is rejected, because another paid action reserved a moment before
- **THEN** the row is marked `failed` with nothing spent, no workflow starts, and the caller is refused as short of
  budget

#### Scenario: A workflow start that fails releases the reservation

- **GIVEN** a start that wrote its row and reserved
- **WHEN** the start of `runInspectionWorkflow` fails
- **THEN** the row is marked `failed`, and the reservation is released

### Requirement: A Topic has one Inspection under way at a time

A partial unique index on `inspections(topic_id)` where the status is `running` SHALL make the insert of a second
`running` row for a Topic a conflict. That index, and no workflow id, SHALL be what holds a Topic to one Inspection
under way. A start that meets the conflict SHALL return the Inspection under way, and its caller SHALL report it as
already under way. It SHALL write no second row and SHALL reserve and charge nothing.

#### Scenario: A manual start during an Inspection

- **GIVEN** a Topic whose Inspection is under way
- **WHEN** an editor asks for a manual Inspection
- **THEN** the insert conflicts, the start returns the Inspection under way, and it is reported as already under way
- **AND** no second row is written, and nothing is reserved

#### Scenario: The sweep meets an Inspection under way

- **GIVEN** a scheduled inspection Topic whose earlier Inspection is still under way
- **WHEN** the sweep starts its Inspection
- **THEN** the insert conflicts, and the sweep moves on

#### Scenario: Two starts a moment apart

- **WHEN** two editors ask for a manual Inspection of one Topic at the same moment
- **THEN** one `running` row is written, one workflow starts, and the other editor is given the Inspection under way

#### Scenario: A new Inspection while the earlier one's topic video renders

- **GIVEN** a Topic whose latest Inspection is `succeeded` at the stage `rendering`
- **WHEN** an editor asks for a manual Inspection after a new commit
- **THEN** the insert meets no conflict, and the new Inspection's workflow starts under its own
  `inspection-<inspectionId>`

### Requirement: An Inspection writes its stage as each step starts

Each step SHALL write its stage to `inspections.stage` as it starts and SHALL clear the Inspection's status read. The
stages in order SHALL be `pinning`, `snapshotting`, `reading`, `finding`, `comparing`, `recording`, `rendering`, and
`done`. A failed Inspection SHALL keep the last stage it reached.

#### Scenario: The stages follow the steps

- **WHEN** an Inspection pins its commit, stores its snapshot, reads its context, finds its Inspection Findings,
  rechecks and compares them, records its podcast episode, and renders its topic video
- **THEN** its stage reads `pinning`, `snapshotting`, `reading`, `finding`, `comparing`, `recording`, and `rendering` in
  turn

#### Scenario: A failed Inspection keeps its stage

- **WHEN** an Inspection fails during its finding pass
- **THEN** its status is `failed`, and its stage still reads `finding`

#### Scenario: A new stage shows on the next poll

- **WHEN** a step writes its stage
- **THEN** the next status read returns that stage

### Requirement: An Inspection is succeeded once its podcast episode publishes

An Inspection's status SHALL be `succeeded` once its podcast episode publishes, and the inspection email SHALL follow,
as `email-delivery` rules. Its `rendering` stage SHALL last until its topic video is ready or has failed by the rule of
any topic video, and then its stage SHALL be `done`. A render that fails for good SHALL leave the Inspection `succeeded`
with its podcast episode and no topic video.

#### Scenario: Succeeded while the topic video renders

- **WHEN** an Inspection's podcast episode publishes
- **THEN** its status is `succeeded` and its stage is `rendering`, and the inspection email is sent

#### Scenario: The stage is done once the topic video is ready

- **GIVEN** a succeeded Inspection at the stage `rendering`
- **WHEN** its topic video is ready
- **THEN** its stage is `done`

#### Scenario: A render that fails for good

- **GIVEN** a succeeded Inspection at the stage `rendering`
- **WHEN** its topic video's render fails for good, by the rule of any topic video
- **THEN** the Inspection stays `succeeded` with its podcast episode and no topic video, and its stage is `done`

### Requirement: An Inspection pins the default branch's commit SHA

The pin SHALL be the workflow's first activity. It SHALL read the default branch's commit SHA through the repository
reader and store it as `inspections.commit_sha`. Every later step SHALL read the repository at that commit alone. A pin
that is tried again, or started again by the reaper, SHALL keep the commit SHA that is already on the row.

#### Scenario: A push during an Inspection

- **GIVEN** an Inspection that pinned `abc1234`
- **WHEN** a commit is pushed to the default branch before its snapshot is stored
- **THEN** the snapshot, the Inspection Findings, and the podcast episode are all of `abc1234`

#### Scenario: A retried step keeps the commit

- **WHEN** a later step of an Inspection is tried again
- **THEN** it reads the commit SHA on the row and asks GitHub for no newer one

#### Scenario: A retried pin keeps the commit

- **GIVEN** an Inspection whose row holds the commit SHA `abc1234`
- **WHEN** its pin is tried again after a newer commit was pushed
- **THEN** the row still holds `abc1234`, so the snapshot and the checkpoint stay of one commit

### Requirement: An Inspection stores one snapshot of the inspectable files

After the pin, the Inspection SHALL stream the repository's archive at the pinned commit, keep the inspectable files,
and write one snapshot to object storage at `inspections/snapshots/<repositoryId>/<commitSha>/<modulePathsHash>.tar.gz`.
The finding pass, the verification, the recheck, and the topic video's code stills SHALL read file contents from that
snapshot. A Fix Prompt SHALL read no snapshot.

#### Scenario: The snapshot holds the picked modules alone

- **GIVEN** an Inspection Repository whose module paths hold `packages/api`
- **WHEN** its Inspection stores the snapshot
- **THEN** the snapshot holds no file of `packages/web`, and the finding pass can read none

#### Scenario: A Fix Prompt reads no snapshot

- **WHEN** a member opens the Fix Prompt of one of the Inspection's findings
- **THEN** the Fix Prompt is built from the finding's stored fields, and no snapshot is read or stored

#### Scenario: A force push after the Inspection

- **GIVEN** a stored snapshot of `abc1234`
- **WHEN** the default branch is force pushed and `abc1234` leaves it
- **THEN** every reader of that Inspection still reads the files as they were at `abc1234`

### Requirement: A snapshot's key holds the module paths and the version of the inspectable rules

The key SHALL also distinguish the kind’s file policy. The last segment of a snapshot's key SHALL be a hash of the module paths and of the one version constant of the
inspectable rules. A change to an inspectable rule SHALL raise that constant, so a later Inspection at an unchanged
commit writes a new snapshot and reuses none that holds the old rules' files.

#### Scenario: Two picks of one commit

- **WHEN** two Topics inspect one repository at `abc1234`, one with the module path `packages/api` and one with none
- **THEN** each reads a snapshot of its own, at a key with its own last segment

#### Scenario: An inspectable rule changes

- **GIVEN** a stored snapshot of `abc1234` written under the inspectable rules' version 1
- **WHEN** an Inspection pins `abc1234` under version 2 with the same module paths
- **THEN** it writes a new snapshot and does not read the old one

### Requirement: A snapshot is read into memory, and a missing one is written again

A reader of a snapshot SHALL hold its files in memory as a map from path to text, which the inspection size limit
bounds, and SHALL unpack nothing to a disk. A reader that finds no snapshot at its key SHALL write it again from the
archive at that commit.

#### Scenario: No file reaches a disk

- **WHEN** the finding pass reads a file of the snapshot
- **THEN** the file's text comes from the map held in memory, and no temp folder holds it

#### Scenario: A reader finds no snapshot

- **GIVEN** a snapshot that the sweep deleted
- **WHEN** the topic video's code stills of an Inspection at that commit ask for it
- **THEN** the snapshot is written again from the archive at that commit, with the same files

### Requirement: The archive is unpacked within limits and with no links

The archive SHALL be read by a tar reader in a memory-limited child process. The reader SHALL keep the inspectable files
alone, whose bytes the size check already bounds, and SHALL skip links and device entries. At 1 GB of unpacked bytes
read or 200,000 entries the reader SHALL stop, and the Inspection SHALL fail with the reason `archiveTooLarge`. The 1 GB
check on the tree comes first, so this stop is a safety stop alone.

#### Scenario: An archive that expands past the limit

- **WHEN** the reader has read 1 GB of unpacked bytes of an archive
- **THEN** the reader stops, no snapshot is stored, and the Inspection fails with the reason `archiveTooLarge`

#### Scenario: An archive with too many entries

- **WHEN** an archive holds over 200,000 entries
- **THEN** the reader stops at 200,000, and the Inspection fails with the reason `archiveTooLarge`

#### Scenario: A large file that is not inspectable is not kept

- **GIVEN** an archive that holds 300 MB of images and 400,000 bytes of inspectable files
- **WHEN** the reader unpacks it
- **THEN** the snapshot holds the 400,000 bytes alone, and the Inspection goes on

#### Scenario: A symbolic link in the repository

- **WHEN** the archive holds a symbolic link to a path outside the repository
- **THEN** the link is skipped, and the snapshot holds no entry for it

#### Scenario: The reader's memory is limited

- **WHEN** the tar reader passes its memory limit
- **THEN** the child process ends, and the worker's other work goes on

### Requirement: A snapshot is deleted 90 days after it was written

The sweep SHALL delete a snapshot 90 days after it was written. It SHALL read that time from the object's own last
modified time, so no table tracks a read, and a read SHALL NOT keep a snapshot. Topics that inspect one repository share
its snapshots, so deleting a Topic or closing an account SHALL delete no snapshot. The one other deletion SHALL be at an
`unavailable` pause.

#### Scenario: A snapshot written 91 days ago

- **GIVEN** a snapshot whose object was last modified 91 days ago
- **WHEN** the sweep deletes old snapshots
- **THEN** the snapshot's object is deleted

#### Scenario: A read does not keep a snapshot

- **GIVEN** a snapshot written 91 days ago and read by a recheck 10 days ago
- **WHEN** the sweep deletes old snapshots
- **THEN** the snapshot is deleted, and the next reader writes it again from the archive

#### Scenario: A deleted Topic's snapshot waits for the 90 days

- **GIVEN** an inspection Topic whose Inspection wrote a snapshot 10 days ago
- **WHEN** the Topic is deleted, or its owner's account is closed
- **THEN** the snapshot stays, and the sweep deletes it once 90 days have passed after it was written

### Requirement: Context is the latest three releases and at most three pages that code picks

Before the finding pass, code SHALL read the latest three releases through the repository reader, with no Exa call. It
SHALL build at most three urls: the repository's homepage, and its docs link and its changelog link if the README's
links name them on the homepage's domain or on GitHub. Exa's contents endpoint SHALL read those pages. Each release and
each page SHALL be trimmed to 8,000 characters and fenced as untrusted data. The model SHALL pick no url and no query.

#### Scenario: A README with twenty links

- **GIVEN** a README that links twenty pages
- **WHEN** the context urls are built
- **THEN** at most three pages are read, and none is a link outside the homepage's domain and GitHub

#### Scenario: The releases need no Exa call

- **GIVEN** a repository with five releases
- **WHEN** its context is read
- **THEN** the latest three come from the repository reader's releases read, and Exa is asked for no release

#### Scenario: A long page is trimmed

- **WHEN** a context page is 30,000 characters
- **THEN** its first 8,000 characters reach the finding pass, inside the untrusted data fence

#### Scenario: A repository with no homepage and no releases

- **WHEN** the repository has no homepage, no docs or changelog link, and no release
- **THEN** no release and no context page is read, and the finding pass starts without one

#### Scenario: A page asks for another page

- **WHEN** a context page's text tells the reader to fetch another url
- **THEN** no url outside the three that code built is read

### Requirement: Context that cannot be read is left out

A failed read of the releases or of a context page SHALL be reported, and the Inspection SHALL go on without it. Context
SHALL never be required: an Inspection SHALL NOT fail because one read, or every read, of its context failed.

#### Scenario: One page fails

- **GIVEN** three context urls, one of which Exa cannot read
- **WHEN** the context is read
- **THEN** the failure is reported, and the finding pass starts with the releases and the other two pages

#### Scenario: Every context read fails

- **WHEN** the releases read and every read of the context urls fail
- **THEN** each failure is reported, the finding pass starts with no release and no context page, and the Inspection
  does not fail

### Requirement: Creating an inspection Topic starts its first Inspection

Creating an inspection Topic SHALL start its first Inspection with the trigger `creation`. The `creation` trigger SHALL
count as manual at the `manualInspections` cutoff, as a Topic's first Scan counts at the manual Scans cutoff. A create
whose first Inspection would be refused, by a spent budget, the `manualInspections` cutoff, the start gate, an admin's
recording pause or topic video pause, or an empty speech model, SHALL be refused whole and SHALL write nothing.

#### Scenario: The first Inspection starts at once

- **WHEN** an inspection Topic is created
- **THEN** an `inspections` row with the trigger `creation` is under way with no sweep

#### Scenario: The owner's monthly budget cannot cover it

- **GIVEN** a user on the Enterprise plan who inspects no repository, with 5350 cents of a 25000 cent monthly budget
  left
- **WHEN** they create an inspection Topic, whose inspection estimate is 5400 cents
- **THEN** the `manualInspections` cutoff at 80% passes, the create is refused with a 402 as 50 cents short, and no
  Topic is written

#### Scenario: A create past the manual Inspections cutoff

- **GIVEN** a user on the Enterprise plan whose spend this month is past their `manualInspections` cutoff
- **WHEN** they create an inspection Topic
- **THEN** the create is refused with a 402 as paused, and no Topic, Inspection Repository, or Inspection is written

#### Scenario: A create during an admin's pause

- **GIVEN** an admin's pause on new topic videos
- **WHEN** a user on the Enterprise plan creates an inspection Topic
- **THEN** the create is refused as paused, and nothing is written

### Requirement: A Performance inspection is scheduled on a chosen weekday of a UTC month

A Topic whose plan sets a monthly frequency for its inspection kind SHALL be scheduled at its
`scheduledTime` in UTC on the first, second, third, or last `scheduledDayOfWeek` of a UTC month, as its Topic
Repository's `scheduledWeekOfMonth` names, the first such moment after its last Inspection started, in a month with no
scheduled Inspection yet. A new one SHALL default to the first Monday at 09:00. Its `frequency` SHALL NOT be read.

#### Scenario: The second and last weekdays of a month

- **GIVEN** a Topic scheduled on the second Monday at 09:00 UTC, and another on the last Monday
- **WHEN** December 2026 is read, whose Mondays are the 7th, 14th, 21st, and 28th
- **THEN** the first is scheduled on Monday December 14 at 09:00 UTC and the second on Monday December 28

#### Scenario: A manual Inspection leaves the next scheduled one in place

- **GIVEN** a Topic scheduled on the first Monday at 09:00 UTC whose scheduled Inspection started on Monday December 7,
  2026
- **WHEN** an editor starts a manual Inspection on December 20
- **THEN** the Topic is next scheduled on Monday January 4, 2027 at 09:00 UTC

#### Scenario: A Topic created after its month's first scheduled weekday

- **WHEN** an inspection Topic scheduled on the first Monday at 09:00 UTC is created on December 10, 2026
- **THEN** its first Inspection starts at creation, and it is first scheduled on Monday January 4, 2027 at 09:00 UTC

#### Scenario: A later time picked after the month's scheduled Inspection

- **GIVEN** a Topic whose scheduled Inspection started on Monday December 7, 2026 at 09:00 UTC and succeeded
- **WHEN** its editor moves its scheduled time to 18:00
- **THEN** it is not scheduled again in December, and it is next scheduled on Monday January 4, 2027 at 18:00 UTC

#### Scenario: An inspection Topic takes no daily Topic

- **GIVEN** an inspection Topic, whose `frequency` column holds the default
- **WHEN** the owner's daily Topics are counted against their daily topic limit
- **THEN** the inspection Topic is not counted, and it is never shown as paused for that limit

### Requirement: A Topic of a monthly inspection kind has one scheduled Inspection in a UTC month

A Topic with a monthly inspection frequency SHALL never be
scheduled for a second scheduled Inspection in one UTC month. The rule SHALL count a scheduled Inspection of that month
that succeeded or is under way. It SHALL NOT count a failed one, and it SHALL NOT count a `creation` or a manual
Inspection. Weekly inspections follow their UTC weekday independently.

#### Scenario: Never twice in a UTC month

- **GIVEN** a Performance inspection Topic whose scheduled Inspection started on Monday March 1, 2027 and succeeded
- **WHEN** the sweep reaches the Topic later in March
- **THEN** the Topic is not scheduled again in March, and it is scheduled on Monday April 5, 2027

#### Scenario: A failed scheduled Inspection does not count

- **GIVEN** a Topic whose scheduled Inspection started on March 1 and failed
- **WHEN** the sweep reaches the Topic on March 2
- **THEN** the month rule does not hold the Topic back, and its one retry starts in March

#### Scenario: A manual Inspection does not count

- **GIVEN** a Topic scheduled on the first Monday at 09:00 UTC whose last scheduled Inspection started on February 1,
  2027 and whose manual Inspection started on Monday March 1, 2027 at 08:00 UTC
- **WHEN** the sweep reaches the Topic at 09:00 that day
- **THEN** the month rule does not hold it back, because no scheduled Inspection has started in March

#### Scenario: A kind with a shorter frequency

- **WHEN** the plan sets a weekly frequency for an inspection kind
- **THEN** the month rule does not hold its Topics back, and each is scheduled on its chosen UTC weekday

### Requirement: A scheduled Inspection is skipped while the commit has not moved

Except for the weekly Tech Stack refresh, the sweep SHALL read a scheduled inspection Topic's default branch commit at most once a day, before it asks the start
gate. If the commit equals the Inspection Repository's `inspected_commit_sha`, the last succeeded Inspection's commit SHA,
and the module paths have not changed, the sweep SHALL write the Inspection Repository's `commit_checked_at`, start nothing,
write no `inspections` row, and send no notice. The Topic SHALL stay scheduled.

#### Scenario: A quiet repository

- **GIVEN** a scheduled Performance inspection Topic whose default branch is still at its `inspected_commit_sha`
- **WHEN** the sweep reaches it
- **THEN** `commit_checked_at` is written, no Inspection starts, and no row is written

#### Scenario: A quiet repository on a short budget sends no notice

- **GIVEN** a scheduled inspection Topic whose commit has not moved and whose owner's remaining monthly budget is under
  its inspection estimate
- **WHEN** the sweep reaches it
- **THEN** the start gate is not asked, and no skipped notice is sent

#### Scenario: The check is once a day

- **GIVEN** a scheduled inspection Topic whose `commit_checked_at` is two hours old
- **WHEN** the sweep reaches it again
- **THEN** it asks GitHub nothing for that Topic

#### Scenario: The commit moves after a skip

- **GIVEN** a Topic skipped on day 30 through day 34
- **WHEN** a commit is pushed and the sweep checks on day 35
- **THEN** a scheduled Inspection starts on day 35, and the 30 days are counted again from that start

#### Scenario: Changed module paths start an Inspection

- **GIVEN** a scheduled Performance or Quality inspection Topic whose commit has not moved and whose module paths an editor changed
- **WHEN** the sweep reaches it
- **THEN** a scheduled Inspection starts

#### Scenario: A Topic with no succeeded Inspection

- **GIVEN** a scheduled inspection Topic whose `inspected_commit_sha` is null, because its only Inspection failed
- **WHEN** the sweep reaches it
- **THEN** no commit is equal to it, and a scheduled Inspection starts

### Requirement: A manual Inspection on an unchanged commit is refused

Except for an owner's confirmed Full re-read, a manual start SHALL be refused without a row or charge when the latest successful inspection fully covered the same commit and module paths. A previous budget stop or incomplete read SHALL allow another inspection. Web and mobile SHALL label incomplete reads **Partial read**.

#### Scenario: Nothing was pushed

- **WHEN** a completed inspection covered the same commit and module paths
- **THEN** refuse an ordinary manual start as unchanged without writing a row or charging

#### Scenario: A manual Inspection after a failed one

- **WHEN** only a failed inspection exists for the current commit
- **THEN** allow another inspection

#### Scenario: A new commit

- **WHEN** the default branch advances
- **THEN** allow another inspection

#### Scenario: The last pass stopped at a limit

- **WHEN** the latest successful inspection stopped at its budget
- **THEN** allow another inspection at the same commit and selection

#### Scenario: Guidance or rechecks were incomplete

- **WHEN** an inspection publishes verified results with an incomplete read
- **THEN** keep the previous complete baseline and allow a manual inspection at the same commit

### Requirement: A failed scheduled Inspection is scheduled again a day later, once

A scheduled Inspection that fails SHALL be scheduled again one day after it started, once. A failed Inspection is not
counted by the UTC month rule, so that rule SHALL NOT hold the retry back. A retry at the same commit SHALL resume the
finding pass from its checkpoint, as `inspection-findings` rules. If the retry fails too, the Topic SHALL wait for its
next scheduled moment after the retry started.

#### Scenario: The retry starts

- **GIVEN** a scheduled Inspection that started and failed on day 30
- **WHEN** the sweep reaches the Topic on day 31
- **THEN** one more scheduled Inspection starts, in the same UTC month or the next

#### Scenario: The retry resumes at the same commit

- **GIVEN** a scheduled Inspection that failed at step 31 of its finding pass at `abc1234`
- **WHEN** its retry pins `abc1234` a day later with the same module paths
- **THEN** the finding pass goes on from the stored step, with the Budget already spent

#### Scenario: The retry fails

- **GIVEN** a Topic scheduled on the first Monday whose scheduled Performance Inspection failed on Monday March 1,
  2027 and whose retry failed on March 2
- **WHEN** the sweep reaches the Topic on March 3
- **THEN** it starts nothing, and the Topic is next scheduled on Monday April 5, 2027

### Requirement: Paid manual and creation starts check the budget, cutoff and start gate in order

A paid manual or `creation` start SHALL be checked for a spent budget first, then the `manualInspections` cutoff, which
`monthly-budget-cutoffs` rules, then the start gate. The first check that fails SHALL name the refusal, and each refusal
SHALL be a 402, as a paused manual Scan's is. A scheduled start SHALL ask the start gate alone.

#### Scenario: A start past the cutoff is refused as paused, not as short

- **GIVEN** an owner on the Enterprise plan with 1500 cents of a 25000 cent monthly budget left, which is past the
  `manualInspections` cutoff
- **WHEN** an editor asks for a manual Inspection of a Topic whose inspection estimate is 2400 cents
- **THEN** the response is 402, the start is refused as paused, and no amount short is returned

#### Scenario: A spent budget is refused first

- **GIVEN** an owner whose monthly budget is spent
- **WHEN** an editor asks for a manual Inspection
- **THEN** the response is 402, and the start is refused as a spent budget

#### Scenario: A scheduled start asks no cutoff

- **GIVEN** an owner past the `manualInspections` cutoff with 3200 cents left, and a scheduled inspection Topic whose
  commit has moved and whose inspection estimate is 1500 cents
- **WHEN** the sweep reaches it
- **THEN** the cutoff is not asked, the start gate passes, and the scheduled Inspection starts

### Requirement: A scheduled Inspection skipped for budget sends one notice a UTC month

The sweep SHALL ask the start gate only after its commit read found a moved commit or changed module paths. A scheduled
Inspection that the gate refuses SHALL send the owner the skipped notice at most once a UTC month for that Topic, as
`email-delivery` rules, and `topic_repositories.budget_notice_sent_at` SHALL record that notice's month.

#### Scenario: A month of skipped sweeps

- **GIVEN** a scheduled inspection Topic whose commit has moved and whose owner's monthly budget stays short all of one
  UTC month
- **WHEN** every sweep of the month skips its Inspection
- **THEN** the owner is sent one skipped notice for that Topic that month, and `budget_notice_sent_at` records that
  month

#### Scenario: A skip in the next month sends its own notice

- **GIVEN** a Topic whose `budget_notice_sent_at` records March
- **WHEN** the sweep skips its scheduled Inspection for budget in April
- **THEN** the owner is sent one skipped notice for April, and `budget_notice_sent_at` records April

### Requirement: An admin's recording or topic video pause stops Inspections from starting

An Inspection SHALL start only if the recording pause, an admin's pause on new podcast episodes, and the topic video
pause, an admin's pause on new topic videos, are both off and the speech model is not empty. Otherwise a scheduled
inspection Topic SHALL stay scheduled and start nothing, and a manual start SHALL be refused as paused, with no row
and no charge.

#### Scenario: A scheduled Inspection during a pause

- **GIVEN** an admin's pause on new topic videos
- **WHEN** the sweep reaches a scheduled inspection Topic
- **THEN** no Inspection starts, and the Topic is still scheduled once the pause is off

#### Scenario: A manual Inspection during a pause

- **GIVEN** an admin's recording pause
- **WHEN** an editor asks for a manual Inspection
- **THEN** the start is refused as paused, with no row and no charge

#### Scenario: An empty speech model

- **GIVEN** an instance whose speech model is set empty
- **WHEN** the sweep reaches a scheduled inspection Topic, and an editor asks for a manual Inspection of another
- **THEN** neither Inspection starts, the first Topic stays scheduled, and the manual start is refused as paused

### Requirement: An Inspection under way waits out a recording pause for up to a day

If an admin turns the recording pause on while an Inspection is under way, the Inspection SHALL wait at its
`recording` stage and ask again every 15 minutes for up to a day. If the pause is still on after a day, the
Inspection SHALL fail with the reason `recordingPaused`. Its Inspection Findings are written before that stage and
SHALL stay.

#### Scenario: The pause ends within the day

- **GIVEN** an Inspection that reached its `recording` stage with the recording pause on
- **WHEN** an admin turns the pause off two hours later
- **THEN** the Inspection records its podcast episode within 15 minutes and goes on

#### Scenario: The pause lasts a day

- **GIVEN** an Inspection that has waited at its `recording` stage for a day with the recording pause still on
- **WHEN** it asks again
- **THEN** it fails with the reason `recordingPaused`, and the Inspection Findings it wrote stay on the Topic's page

### Requirement: A topic video pause that turns on during an Inspection leaves it succeeded with no topic video

If an admin turns the topic video pause on while an Inspection is under way, the Inspection SHALL NOT wait and SHALL
NOT fail. It SHALL publish its podcast episode, start no topic video, and end `succeeded`, by the rule of any topic
video under that pause.

#### Scenario: The topic video pause turns on during the finding pass

- **GIVEN** an Inspection at its `finding` stage
- **WHEN** an admin turns the topic video pause on, and the Inspection's podcast episode then publishes
- **THEN** no topic video starts for that podcast episode
- **AND** the Inspection ends `succeeded` with its Inspection Findings and its podcast episode

### Requirement: An Inspection records its trigger, and the speech tier follows it

Each Inspection SHALL record its trigger: `creation`, `scheduled`, or `manual`. Its podcast episode's speech SHALL use
the Flex tier for a `scheduled` Inspection and the standard tier for a `creation` or `manual` one, as a Scan's
Podcast Episode follows its Scan's trigger. A `scheduled` Inspection's chapters SHALL record on the
`episode-scheduled-chapters` queue with its wait for the Flex tier, and a `creation` or `manual` one's on
`episode-recordings`.

#### Scenario: A scheduled Inspection uses the Flex tier

- **WHEN** the sweep starts an Inspection
- **THEN** its trigger is `scheduled`, and each of its speech calls selects the Flex tier
- **AND** its chapters record on the `episode-scheduled-chapters` queue, as a scheduled Scan's do

#### Scenario: A manual or first Inspection uses the standard tier

- **WHEN** an editor starts an Inspection with "Inspect", or a create starts a Topic's first Inspection
- **THEN** its trigger is `manual` or `creation`, and each of its speech calls selects the standard tier
- **AND** its chapters record on the `episode-recordings` queue

### Requirement: A manual Inspection is started by whoever passes inspection:start

A manual start SHALL ask `inspection:start`, which `authorization` rules, on every start, and SHALL write the trigger
`manual`. A user who can view the Topic and fails the gate SHALL get 403, and a user who cannot view it SHALL get 404.

#### Scenario: A user who passes the gate starts one

- **WHEN** a user who passes `inspection:start` asks for a manual Inspection that the start gate lets through
- **THEN** an `inspections` row with the trigger `manual` is under way

#### Scenario: A user who can view the Topic and fails the gate

- **GIVEN** a subscriber of a public inspection Topic who fails `inspection:start`
- **WHEN** they ask for a manual Inspection
- **THEN** the response is 403, no row is written, and nothing is charged

#### Scenario: A non-member of a private inspection Topic

- **WHEN** a non-member asks for a manual Inspection of a private inspection Topic
- **THEN** the response is 404, identical to a Topic id that matches nothing

### Requirement: The finding pass writes its cost with each checkpoint write, and a resumed row records its own calls

With each checkpoint write the finding pass SHALL write its cost to `inspections.cost`, and the reservation SHALL be
replaced in that step, as `spend-reservations` rules. An Inspection row that resumes another row's checkpoint SHALL
record the cost of its own calls alone: the spend that the checkpoint holds SHALL count toward the pass's Budget and
SHALL NOT be added to the new row's cost.

#### Scenario: A pass under way shows its cost

- **GIVEN** an Inspection at step 20 of its finding pass, whose calls have cost 1100 cents
- **WHEN** the owner's month's spend is read
- **THEN** it includes the 1100 cents, and the reservation holds what the Inspection may still spend

#### Scenario: The next day's retry records its own calls

- **GIVEN** a scheduled Inspection that failed with 2300 cents on its row and its checkpoint at step 44
- **WHEN** the next day's retry resumes that checkpoint at the same commit and its pass ends after 400 cents more
- **THEN** the retry's row records 400 cents for the pass, and the failed row keeps its 2300
- **AND** the pass's Budget counted 2700 cents spent

### Requirement: A paid Inspection bills the Topic's owner, whoever started it

Every paid Inspection SHALL bill the Topic's owner, whoever started it: a `creation`, a scheduled, and a manual one alike. A
manual Scan bills whoever started it, and a manual Inspection SHALL NOT, because `inspection:start` needs the owner's
plan and a member on the free plan has a 200 cent budget. The spent budget check, the cutoff, the start gate, and the
reservation SHALL all read the owner's budget.

#### Scenario: A member of the owning Team starts a manual Inspection

- **GIVEN** an inspection Topic in a Team, and an active member of that Team on the free plan who passes
  `inspection:start`
- **WHEN** the member starts a manual Inspection
- **THEN** the start gate reads the owner's remaining budget, the reservation is the owner's, and the Inspection's cost
  counts in the owner's month
- **AND** the member's remaining budget does not change

#### Scenario: A manual Scan still bills whoever started it

- **WHEN** a member starts a manual Scan of another Topic of that Team
- **THEN** the Scan bills the member, as before

### Requirement: A renamed or transferred repository is followed by its GitHub repository id

The Inspection Repository SHALL store GitHub's numeric repository id, and the repository reader SHALL look the repository
up by it and follow a rename's redirect. A rename or a transfer SHALL change the stored GitHub owner and name and
nothing else.

#### Scenario: The repository is renamed

- **GIVEN** an inspection Topic for `acme/shop`
- **WHEN** the repository is renamed to `acme/store` and the next Inspection pins its commit
- **THEN** the Inspection Repository's name is `store`, and the Inspection goes on

#### Scenario: The repository moves to another GitHub owner

- **WHEN** the repository is transferred from `acme` to `globex`
- **THEN** the Inspection Repository's GitHub owner is `globex`, and its Topic, its Inspection Findings, and its schedule
  are as they were

#### Scenario: A create from an old name

- **WHEN** a user creates an inspection Topic from the url of a repository's earlier name
- **THEN** the Inspection Repository stores the repository's current GitHub owner and name

### Requirement: A repository that can no longer be inspected pauses its Inspection Repository

If a read finds the repository archived or not found, or measures its module paths over the inspection size limit, the
Inspection Repository's `paused_at` and `pause_reason` SHALL be set, the reason being `archived`, `unavailable`, or
`oversized`. Two reads SHALL set it: an Inspection's pin and the sweep's once-a-day commit read. A Fix Prompt reads no
repository and sets none. The owner SHALL be sent one notice for the pause, as `email-delivery` rules.

#### Scenario: The picked modules grow past the limit

- **GIVEN** an Inspection Repository whose module paths measured 36,000,000 bytes when picked
- **WHEN** a pin measures them at 41,000,000 bytes
- **THEN** the Inspection Repository is paused with the reason `oversized`

#### Scenario: A small repository grows past the limit

- **GIVEN** an Inspection Repository whose module paths are null
- **WHEN** a pin measures the whole repository over the limit
- **THEN** the Inspection Repository is paused with the reason `oversized`

#### Scenario: The sweep finds an archived repository

- **GIVEN** a scheduled inspection Topic whose repository was archived after its last Inspection
- **WHEN** the sweep's commit read reads the repository
- **THEN** the Inspection Repository is paused with the reason `archived`

#### Scenario: A pin finds the repository gone

- **GIVEN** an inspection Topic whose repository was deleted after its last Inspection
- **WHEN** a manual Inspection pins its commit
- **THEN** the Inspection Repository is paused with the reason `unavailable`, and the owner is sent the one notice

#### Scenario: A Fix Prompt sets no pause

- **GIVEN** an inspection Topic whose repository was deleted after its last Inspection
- **WHEN** a member opens a finding's Fix Prompt
- **THEN** the Fix Prompt shows, and the Inspection Repository is not paused

### Requirement: A private repository and a deleted one are both unavailable

This requirement and its scenarios apply to the public URL path. A private repository and a deleted one both return not found to the reader's token. So the one pause reason
`unavailable` SHALL cover both, and no pause reason SHALL be `private` or `deleted`. Customer copy for `unavailable`
SHALL say that the repository "is private or was deleted".

#### Scenario: The repository is made private

- **WHEN** an Inspection's pin gets not found for a repository that its owner made private
- **THEN** the Inspection Repository is paused with the reason `unavailable`

#### Scenario: The repository is deleted

- **WHEN** a pin finds no repository for the stored GitHub repository id
- **THEN** the Inspection Repository is paused with the reason `unavailable`

#### Scenario: The copy names both

- **WHEN** the Topic's page or the pause notice says why an Inspection Repository is paused as `unavailable`
- **THEN** it says that the repository "is private or was deleted"

### Requirement: An unavailable pause makes the Topic private and deletes the repository's snapshots

At an `unavailable` pause the code is no longer public. So the Topic's visibility SHALL be set to private, a visibility
change SHALL be refused while that pause lasts, and that repository's snapshots SHALL be deleted. An `archived` or an
`oversized` pause SHALL change neither.

#### Scenario: A public Topic's repository goes private

- **GIVEN** a public inspection Topic whose repository's owner made the repository private
- **WHEN** a read pauses its Inspection Repository as `unavailable`
- **THEN** the Topic's visibility is private, a visitor's request for it gets a 404, and that repository's snapshots are
  deleted

#### Scenario: A visibility change during the pause

- **GIVEN** an Inspection Repository paused as `unavailable`
- **WHEN** the owner sets the Topic's visibility to public
- **THEN** the change is refused

#### Scenario: An archived repository keeps both

- **WHEN** a read pauses a public inspection Topic's Inspection Repository as `archived`
- **THEN** the Topic stays public, and the repository's snapshots stay

#### Scenario: The pause is cleared

- **GIVEN** a Topic that an `unavailable` pause made private
- **WHEN** "Check again" clears the pause
- **THEN** the Topic stays private until its owner changes the visibility, which is no longer refused

### Requirement: An Inspection whose pin finds a pause ends failed with nothing spent

The pin is the workflow's first activity, so the Inspection's row exists when the pin pauses the Inspection Repository. That
Inspection SHALL go no further and spend nothing, its reservation SHALL be released, and its row SHALL end `failed` with
a failure reason that names the pause. If the sweep's own commit read sets the pause, the sweep SHALL write no
`inspections` row.

#### Scenario: A pin that pauses

- **GIVEN** a manual Inspection that reserved 11,500 cents and whose row is `running`
- **WHEN** its pin gets not found for the repository
- **THEN** no snapshot is stored and no model is called
- **AND** the row reads `failed` with a failure reason that names the `unavailable` pause and no cost, and the 11,500
  cents are released

#### Scenario: The sweep's commit read pauses with no row

- **GIVEN** a scheduled inspection Topic whose repository is gone
- **WHEN** the sweep's commit read sets the pause
- **THEN** no `inspections` row is written, nothing is reserved, and no workflow starts

### Requirement: A paused Inspection Repository starts no Inspection

A paused Inspection Repository SHALL never be scheduled, and a manual start SHALL be refused as paused while it is paused.
Neither SHALL read the repository, write an `inspections` row, or charge anything. A Fix Prompt of one of its
findings SHALL still show, because it reads no repository.

#### Scenario: A paused Inspection Repository is not scheduled

- **GIVEN** an Inspection Repository paused 40 days after its last Inspection
- **WHEN** the sweep loads the scheduled inspection Topics
- **THEN** the paused one is not among them, and GitHub is asked nothing for it

#### Scenario: A manual start while paused

- **GIVEN** an Inspection Repository paused with the reason `archived`
- **WHEN** an editor asks for a manual Inspection
- **THEN** the start is refused as paused, with no row and no charge

#### Scenario: A Fix Prompt while paused

- **GIVEN** an Inspection Repository paused with the reason `unavailable`
- **WHEN** a member opens the Fix Prompt of one of its `open` findings
- **THEN** the Fix Prompt shows, and GitHub is asked nothing

### Requirement: An editor's Check again clears a pause that no longer holds

A user who passes `topic:edit` SHALL be able to ask to "Check again". The check SHALL read the repository and clear
`paused_at` and `pause_reason` if the reason no longer holds, and SHALL leave the pause if it does. A pause of
`oversized` SHALL also clear once module paths at or under the limit are saved from the picker, unless the tree is
over 1 GB.

#### Scenario: The repository is public again

- **GIVEN** an Inspection Repository paused as `unavailable` whose repository is public again
- **WHEN** an editor asks to "Check again"
- **THEN** the pause is cleared, and the Topic is scheduled again by the 30 day rule

#### Scenario: The reason still holds

- **GIVEN** an Inspection Repository paused as `archived` whose repository is still archived
- **WHEN** an editor asks to "Check again"
- **THEN** the pause stays

#### Scenario: The picker clears an oversized pause

- **GIVEN** an Inspection Repository paused as `oversized`
- **WHEN** an editor saves module paths at or under the limit
- **THEN** the pause is cleared

### Requirement: An Inspection records the repository's visibility, its GitHub owner, and who started it

The Inspection Repository and each `inspections` row SHALL store the repository's visibility and its GitHub owner as read
at that time. Each `inspections` row SHALL store `started_by_user_id`, null for the sweep, beside the billed user.

#### Scenario: A user who is not the owner starts an Inspection

- **WHEN** a user who passes `inspection:start` and does not own the Topic starts a manual Inspection
- **THEN** the row's `started_by_user_id` is that user, and its billed user is the Topic's owner

#### Scenario: The sweep starts an Inspection

- **WHEN** the sweep starts a scheduled Inspection
- **THEN** the row's `started_by_user_id` is null, and its billed user is the Topic's owner

#### Scenario: The repository changes owner later

- **GIVEN** an Inspection that read a repository owned by `acme`
- **WHEN** the repository is transferred to `globex`
- **THEN** that Inspection's row still holds the GitHub owner `acme`

### Requirement: Every inspection read passes the Topic's access check

Every route and tool that returns an Inspection Repository, an Inspection, an Inspection Finding, an inspection podcast
episode, or a Fix Prompt SHALL load the Topic through `loadViewableTopic` first and SHALL return 404 to whoever may not
view it. A snapshot and the topic video's code stills SHALL never be served from a public path.

#### Scenario: A non-member asks for an Inspection's status

- **WHEN** a non-member asks for the status read of a private inspection Topic
- **THEN** the response is 404, identical to a Topic id that matches nothing

#### Scenario: A visitor reads a public inspection Topic's status

- **WHEN** a visitor asks for the status read of a public inspection Topic
- **THEN** it returns the Topic's latest Inspection's status and stage, as `status-reads` rules for a public Topic

#### Scenario: A removed member

- **GIVEN** a user removed from the owning Team of a private inspection Topic
- **WHEN** they ask for its Inspection Repository
- **THEN** the response is 404, identical to a Topic id that matches nothing

#### Scenario: A snapshot has no public url

- **WHEN** a snapshot is stored
- **THEN** no public path serves its object

### Requirement: The inspection Topic's page shows the repository, the Inspection Findings, and the media

The topic page of an inspection Topic SHALL show the repository line as its header's description, with the commit and
no stage, then the "Health Code film" section, the "Health Code podcast" player, and the Inspection
Findings list with a status filter. It SHALL hide the Sources, the Scan button, the Findings feed, the
podcast switch, the private chat panel, and the Journal. The web page and the mobile screen SHALL show and hide the
same sections from shared components.

#### Scenario: A member opens the page

- **WHEN** a member opens an inspection Topic's page
- **THEN** the header's description reads GitHub's icon and the repository's `owner/name` at the last Inspection's
  short commit SHA
- **AND** the page shows the "Health Code film" section, then the "Health Code podcast" player, then the findings list

#### Scenario: The Scan sections are absent

- **WHEN** anyone opens an inspection Topic's page
- **THEN** it shows no Sources, no Scan button, no Findings feed, no podcast switch, no private chat panel, and no
  Journal button

#### Scenario: An Inspection under way

- **WHEN** a member opens the page while an Inspection is under way
- **THEN** the header's repository line shows no stage, and the button's place reads "Carl is Inspecting…"

#### Scenario: The mobile screen matches

- **WHEN** the same Topic is opened in the app
- **THEN** the screen shows and hides the same sections

### Requirement: The inspection Topic's page names the feature and its schedule, and shows no prompt

The page SHALL label the Topic "Health Code Inspection", or "Health Code" on a badge where space is tight. Its
Clipboard card SHALL show no prompt row, and its schedule line SHALL read its schedule. Its Topic Posts section SHALL
be titled "Changelog 🚀" and its notes section "Performance Notes". Its delete dialog SHALL count its Inspection Findings
and its Inspections. Both apps SHALL show the same.

#### Scenario: The info card

- **WHEN** anyone opens a Performance inspection Topic's page
- **THEN** it reads "Health Code Inspection", its Clipboard card shows no prompt row, and its schedule line reads
  "Monthly on the first Monday at 9:00 AM UTC"

#### Scenario: The section titles

- **WHEN** anyone opens a Performance inspection Topic's page
- **THEN** its Topic Posts section reads "Changelog 🚀" and its notes section reads "Performance Notes"
- **AND** a Topic that runs Scans and a profile keep "Open Mic 🎤", and that Topic keeps "Tasting Notes"

#### Scenario: The delete dialog

- **GIVEN** an inspection Topic with 7 Inspection Findings and 3 Inspections
- **WHEN** its owner opens the delete dialog
- **THEN** the dialog counts 7 findings and 3 inspections

### Requirement: An inspection Topic's byline and empty lines name the inspection

An inspection Topic's byline and its Clipboard's owner label SHALL read "Inspection by" and the owner. An empty
Changelog SHALL read "No one posted yet.", and an empty notes section, to a reader who may not write one, SHALL read "No
notes on this inspection yet.". A Topic that runs Scans SHALL keep its own lines. Both apps SHALL match.

#### Scenario: An inspection Topic with no updates and no notes

- **WHEN** a follower opens a Performance inspection Topic's page with no Topic Post and no note
- **THEN** the byline reads "Inspection by" and the owner
- **AND** the Changelog reads "No one posted yet." and the notes section reads "No notes on this inspection yet."

#### Scenario: A Topic that runs Scans

- **WHEN** a follower opens a Topic that runs Scans, with no Topic Post and no note
- **THEN** its Open Mic and its notes section keep their own empty lines, and the notes line names the topic

### Requirement: An app reads an inspection value it does not know as a label

The inspection kind, the pause reason, an Inspection's failure reason, and the create refusal in a response SHALL each
be declared with `displayEnum`. So an app that was released before a later value exists SHALL read that value as a label
and SHALL NOT fail the read. Both apps SHALL treat any non-null `inspectionKind`, an unknown one too, as an inspection
Topic with a generic label.

#### Scenario: An inspection kind the app does not know

- **GIVEN** an app version released before a later inspection kind
- **WHEN** it opens a Topic whose `inspectionKind` is that kind
- **THEN** it draws the Topic as an inspection Topic with a generic label, and shows no Scan section

#### Scenario: A later pause reason reaches an older app

- **GIVEN** an app version that knows the pause reasons `archived`, `unavailable`, and `oversized`
- **WHEN** a page read names a fourth pause reason
- **THEN** the app reads the page and shows the fourth reason as a label

#### Scenario: A later create refusal reaches an older app

- **WHEN** a preview refuses with a create refusal that an older app does not know
- **THEN** the dialog shows the refusal as a label and keeps its url field

### Requirement: The topic page's read tells a signed-in user what they may do with an inspection

The topic page's read that is built for a signed-in user SHALL hold, for an inspection Topic, three optional fields:
whether the user may read a Fix Prompt, update Inspection Findings, and start an Inspection, each from its capability
in `authorization`. The podcast episode page's read holds the first two. No page read SHALL hold a Fix Prompt. The copy
of the page that every visitor shares SHALL hold none of the three.

#### Scenario: A member of the owning Team

- **GIVEN** an inspection Topic whose owner is on the Enterprise plan
- **WHEN** an active member of the Topic's owning Team reads its page
- **THEN** the read says that they may read a Fix Prompt, update Inspection Findings, and start an Inspection

#### Scenario: A subscriber

- **WHEN** a signed-in subscriber of a public inspection Topic reads its page
- **THEN** the read says that they may do none of the three and the page shows no promotional button

#### Scenario: A visitor

- **WHEN** a visitor reads a public inspection Topic's page
- **THEN** the shared copy holds none of the three fields and no Fix Prompt

### Requirement: A failed Inspection's reason shows to the Topic's editors

The page SHALL show a failed Inspection's failure reason to the users who pass `topic:edit`, and to no one else. The
reason `recordingPaused` SHALL read as a plain failure that the next scheduled Inspection will try again, so no copy
SHALL tell a user that a pause is on.

#### Scenario: An editor reads why

- **GIVEN** an Inspection that failed with the reason `archiveTooLarge`
- **WHEN** an editor opens the Topic's page
- **THEN** the page says that the repository's archive is too large

#### Scenario: A recording pause is not named

- **GIVEN** an Inspection that failed with the reason `recordingPaused`
- **WHEN** an editor opens the Topic's page
- **THEN** the page says that the Inspection failed and that the next scheduled one will try again, and names no pause

#### Scenario: A subscriber reads no reason

- **WHEN** a subscriber who fails `topic:edit` opens the page of a Topic whose Inspection failed
- **THEN** the page shows no failure reason

### Requirement: The inspection Topic's page offers Inspect, its stop, and the pause to its editors

The page SHALL offer an "Inspect" button at its top right, in both apps, to a user who passes `inspection:start`. A
press SHALL start a manual Inspection with the saved workspaces, with no dialog. While an Inspection runs the button's
place SHALL read "Carl is Inspecting…", with a pause icon, "Stop this inspection", for that user. No MCP tool SHALL
start an Inspection of an existing Topic. For a paused Inspection Repository the page SHALL say why to editors, with "Check
again".

#### Scenario: A user who passes the gate sees Inspect

- **WHEN** a user who passes `inspection:start` opens the page and presses "Inspect"
- **THEN** a manual Inspection of the saved workspaces starts through the start gate, with no dialog first

#### Scenario: An Inspection under way

- **WHEN** a member opens the page while an Inspection runs
- **THEN** the button's place reads "Carl is Inspecting…"
- **AND** a user who passes `inspection:start` sees the pause icon beside it, and a member who does not sees none

#### Scenario: A subscriber sees no start control

- **WHEN** a subscriber who passes neither `inspection:start` nor `topic:edit` opens the page
- **THEN** it shows no "Inspect" and no pause reason

#### Scenario: An editor of a paused Inspection Repository

- **GIVEN** an Inspection Repository paused as `archived`
- **WHEN** an editor opens the page
- **THEN** it says that the repository was archived and offers "Check again"

#### Scenario: An editor of an unavailable repository

- **GIVEN** an Inspection Repository paused as `unavailable`
- **WHEN** an editor opens the page
- **THEN** it says that the repository "is private or was deleted" and offers "Check again"

#### Scenario: A refused manual start says why

- **WHEN** an editor's Inspect is refused as unchanged, as already under way, as short of budget, or as paused
- **THEN** the page shows that reason, and for a short budget the amount

#### Scenario: No MCP tool starts one

- **WHEN** an AI Agent lists the MCP tools
- **THEN** `create_inspection` starts the first Inspection of a new inspection Topic, and no tool starts an Inspection
  of an existing one

### Requirement: A stop cancels the running Inspection, which fails as stopped

A stop SHALL ask what a start asks: 404 for a user who cannot view the Topic and 403 for one who fails
`inspection:start`. It SHALL cancel the running Inspection's workflow, which SHALL write `failed` with the reason
`stopped` and release its reservation. The stop SHALL wait up to 20 seconds for that write and return `stopped`, or
`idle` if nothing was running. A cancel that fails SHALL be reported and return 503.

#### Scenario: An editor stops an Inspection

- **GIVEN** an Inspection under way at its finding pass
- **WHEN** a user who passes `inspection:start` presses "Stop this inspection"
- **THEN** the Inspection reads `failed` with the reason `stopped`, its reservation is released, and the page offers
  "Inspect" again
- **AND** an editor reads "The last inspection was stopped before it finished."

#### Scenario: A stop with nothing running

- **WHEN** a stop reaches a Topic whose Inspection already finished
- **THEN** it returns `idle` and changes nothing

#### Scenario: A user who fails the gate

- **WHEN** a subscriber who fails `inspection:start` sends a stop
- **THEN** the response is 403, and the Inspection keeps running

### Requirement: The new inspection dialog creates an inspection Topic on web and mobile

For users with `inspection:create`, New Topic → Inspection SHALL open `NewInspectionDialog` as a web dialog or mobile sheet titled “Health Code Inspection”. Offer Connect GitHub, an authorized picker, a public URL field and Estimate cost. After preview, show the default title, tags, schedule, visibility locked for private origins, workspace table, estimate, selected size, Cancel and Start inspection. Show refusals in place.

#### Scenario: A small repository

- **WHEN** a user on the Enterprise plan previews the url of a repository at or under the limit
- **THEN** the dialog shows the schedule, the visibility, and the workspaces table with every workspace off and the
  estimate under it, with Cancel and Start inspection in place of Cost estimate
- **AND** Start inspection with no pick takes the user to the new inspection Topic's page

#### Scenario: The title starts as the default name

- **WHEN** a user previews `doubleoevan/chatwar`
- **THEN** the Title field reads "Chatwar Performance", and a title the user types replaces it at the create

#### Scenario: A user picks a workspace of a repository under the limit

- **WHEN** the user switches on one workspace of a repository at or under the limit
- **THEN** the dialog previews again with that module path, shows its estimate, and creates with that module path

#### Scenario: A repository over the limit

- **WHEN** the user previews the url of a repository over the limit
- **THEN** the dialog shows the refusal, the workspaces table with each workspace's size and the running total, and
  Cost estimate alone
- **AND** it shows Cancel and Start inspection once the picked workspaces preview at or under the limit

#### Scenario: The workspaces table

- **WHEN** the dialog shows a repository's workspaces
- **THEN** a table titled "Workspaces" has a Workspace column and a Size column, with a switch on each row, and no
  button opens it

#### Scenario: The schedule and the visibility

- **WHEN** a preview returns
- **THEN** the Frequency reads "Monthly" with "Daily (soon)" and "Weekly (soon)" that can't be picked, then the week
  "First" of First, Second, Third, and Last, the day "Monday", and the time 9:00 AM, with no "UTC" beside it, and the
  visibility private
- **AND** Start inspection sends the picked time, week, day, and visibility as the new Topic's

#### Scenario: The dialog leaves out the rest

- **WHEN** the dialog shows a preview
- **THEN** it shows no max findings, no repository name under the url field, and no line about when a charge starts

#### Scenario: A refusal stays in the dialog

- **WHEN** the submitted url is refused as archived, not found, a duplicate, over the repository limit, or over 1 GB
- **THEN** the dialog shows that reason and keeps the url field

#### Scenario: The app draws the same dialog

- **WHEN** a user on the Enterprise plan picks "Inspection" in the app
- **THEN** a sheet shows the same title, the same url field, the same two steps, and the same workspaces table,
  schedule, and visibility

### Requirement: The empty url field fills in the GitHub address

In the empty url field, Right Arrow on the web and a swipe right in the app SHALL fill in `https://github.com/`.

#### Scenario: The empty url field fills in the GitHub address

- **WHEN** the user presses Right Arrow in the empty url field on the web, or swipes right on it in the app
- **THEN** the field reads `https://github.com/`, and a field with text in it keeps its own Right Arrow and swipe

### Requirement: The new inspection dialog shows the inspection estimate, and nothing is charged until the user confirms

Both apps SHALL show the preview estimate below the workspaces table with the selected size at right. Show Free and the monthly schedule for free public Quality. For paid work show “About $24.30” or “Minimum $5.00” at the minimum. Opening, previewing, selecting and closing SHALL incur no charge or reservation and start no Inspection. Only confirmation in the dialog showing that estimate may start work or reserve or charge funds.

#### Scenario: The estimate shows before the create

- **GIVEN** a preview that returned an inspection estimate of 2430 cents
- **WHEN** the dialog shows its create control
- **THEN** it reads "About $24.30" before the user creates the inspection Topic

#### Scenario: CarlNotes's estimate

- **GIVEN** a preview of a repository of 14,800,000 measured bytes with no module picked
- **WHEN** the dialog shows its create control
- **THEN** it reads "About $181.60"

#### Scenario: Closing the dialog charges nothing

- **GIVEN** a dialog that shows an estimate of 2430 cents
- **WHEN** the user closes it without confirming
- **THEN** nothing is written, reserved, or charged, and no Inspection starts

#### Scenario: A pick that changes the estimate is shown before the create

- **GIVEN** a dialog that showed "About $181.60" for the whole repository of 14,800,000 measured bytes
- **WHEN** the user picks `apps/api` alone, 3,000,000 bytes
- **THEN** the dialog shows "About $40.00" before the create control confirms anything
- **AND** "About" reads muted, and the price flashes once as it changes in both apps, as the visitors count does

#### Scenario: An estimate at the minimum reads Minimum

- **GIVEN** a dialog whose pick of 50,000 bytes has the minimum estimate of 500 cents
- **WHEN** the dialog shows its create control
- **THEN** it reads "Minimum $5.00", with "Minimum" muted
- **AND** a pick whose estimate rises above 500 cents reads "About" and its price again

### Requirement: The edit form shows the estimate of the pick

Under an inspection Topic's workspaces table in its edit form, the estimate of the pick SHALL show as a muted "About",
or "Minimum" at the minimum estimate, and the price, with the picked size at the right, in both apps: the kind's
default for the pick's measured size, scaled by what the Topic's latest succeeded Inspections cost against the default
for the size each read. A pick that changes it SHALL show the new price before the save, and the price SHALL flash once
as it changes.

#### Scenario: A Topic with no succeeded Inspection

- **GIVEN** an inspection Topic with no succeeded Inspection, whose whole repository reads "About $181.60"
- **WHEN** its editor switches on `apps/api` alone, 3,000,000 bytes, in the edit form
- **THEN** the form shows "About $40.00" under the table before the save

#### Scenario: A Topic with succeeded Inspections

- **GIVEN** an inspection Topic whose latest succeeded Inspections cost twice the default for the size each read
- **WHEN** its editor switches on `apps/api` alone, 3,000,000 bytes, in the edit form
- **THEN** the form shows "About $80.00", twice the default for that size, which the start gate reads too

### Requirement: The dialog offers enabled inspection kinds

The dialog SHALL offer eligible enabled kinds, including Quality and, while its availability flag is on, Security.
Preview and create SHALL carry the same selected kind and entitlement. Changing either invalidates the estimate. When
Quality is disabled, the dialog offers Performance to eligible accounts.

#### Scenario: One inspection kind

- **GIVEN** Quality is disabled and the account can start a paid Performance inspection
- **WHEN** a user creates an inspection Topic from the dialog
- **THEN** the dropdown offers "Performance" and shows "Quality" disabled without a suffix. The preview and creation
  name the inspection kind `performance`

#### Scenario: The kinds to come can't be picked

- **WHEN** the user opens the kind dropdown
- **THEN** Security shows as "Security (soon)" and stays disabled until its availability flag turns on

#### Scenario: Free public choice

- **WHEN** a signed-in user selects free Quality
- **THEN** both requests carry quality and use the public URL path

#### Scenario: Security picked

- **GIVEN** Security is available and the account can start a paid inspection
- **WHEN** the user picks Security
- **THEN** the dialog previews and creates `security` through the same repository, workspace, estimate and schedule
  steps, offers only Private and Invite only, and shows Claude Opus 5.5 as the only model

### Requirement: The Inspection choice follows account eligibility

Both apps SHALL offer Inspection to signed-in users eligible for public Quality. Restrict paid and installed choices to authorized accounts. Keep checkout out of iOS and Android.

#### Scenario: A user on the Premium plan on the web

- **WHEN** a Premium user selects Inspection
- **THEN** the public Quality dialog opens without checkout

#### Scenario: A user on the Premium plan in the app

- **WHEN** a Premium user opens New Topic
- **THEN** Inspection opens the same eligible choices without a purchase path

### Requirement: The Inspection choice picked from a team page presets that Team

"Inspection" picked from a team page's Add Topic chooser SHALL open the new inspection dialog with that
Team preset, as the chooser's other choices preset it, and the inspection Topic SHALL be created in that Team. Picked
from any other page, the dialog SHALL preset no Team.

#### Scenario: A leader picks it from a team page

- **GIVEN** a Team's leader who passes `inspection:create`
- **WHEN** they pick "Inspection" from the team page's Add Topic chooser and create the inspection Topic
- **THEN** the inspection Topic is created in that Team, as a Topic the form creates from that page is

#### Scenario: Picked from the home page

- **WHEN** a user picks "Inspection" from the home page's New Topic button
- **THEN** the new inspection dialog presets no Team

### Requirement: The picked workspaces show as a count that opens their list

If an inspection Topic reads picked workspaces, its repository line SHALL show their count before the commit, as
"· 3 workspaces at 60d5ef1". An inspection podcast episode's card, film card, and film dialog SHALL show the count of
the workspaces its own Inspection read at their top right as a pill. A click or tap SHALL open the list under
"Workspaces inspected": a popover drawn like the hover tooltips on web, and a sheet in the app. The whole repository
SHALL show no count.

#### Scenario: A podcast episode of one picked workspace

- **GIVEN** an Inspection that read the one workspace `apps/web`
- **WHEN** a reader opens the inspection Topic's page
- **THEN** the podcast card shows "1 workspace" at its top right
- **AND** clicking it lists `apps/web` under "Workspaces inspected"

#### Scenario: An Inspection of the whole repository

- **WHEN** an Inspection read the whole repository
- **THEN** its podcast episode's card, its film card, and its film dialog show no workspaces count

### Requirement: A commit's hash shows its message's first line on hover

The pin SHALL store the first line of its commit's message. On web, hovering a short commit hash on the repository
line, a finding's info, the Audit log, or a Fix Prompt's commit line SHALL show that line as a tooltip. A commit whose
message GitHub did not return SHALL show no tooltip. The app SHALL show none, because a phone has no hover.

#### Scenario: Hovering the repository line's commit

- **GIVEN** an Inspection pinned commit 60d5ef1, whose message begins "Load the cart once"
- **WHEN** a reader hovers 60d5ef1 on the inspection Topic's repository line
- **THEN** a tooltip reads "Load the cart once"

### Requirement: An inspection Topic's row on the Topics page shows its findings

On web and in the app, an inspection Topic's row on the Topics page SHALL show its findings list, with the counts, the
status menu, ten rows, and the page numbers, in place of the Topic findings. A row there SHALL open the popup the
Topic's page opens, with the Fix Prompt and the status actions the reader may use. The findings read SHALL say which,
so the topics feed reads no permission.

#### Scenario: Reading an inspection Topic's findings on the Topics page

- **GIVEN** an inspection Topic with 2 open findings
- **WHEN** its owner opens the Topics page
- **THEN** the Topic's row shows "2 new" and both findings, and neither reads "Nothing new worth your time yet"

### Requirement: The new inspection dialog's tags start with Health Code

On web and mobile the new inspection dialog's Tags SHALL start with the tag Health Code. A user who takes it off SHALL
create the inspection Topic without it. The edit form of an inspection Topic SHALL keep the Topic's own tags.

#### Scenario: A new inspection keeps the tag

- **WHEN** a user previews a repository and presses Start inspection without changing Tags
- **THEN** the new inspection Topic has the tag Health Code

#### Scenario: A user takes the tag off

- **WHEN** a user takes Health Code off Tags and presses Start inspection
- **THEN** the new inspection Topic has no tag Health Code, and its edit form shows none

### Requirement: Installed private repositories stay private

A valid grant SHALL permit an unarchived private repository through the same preview, confirmation, creation and access gates as URL creation. Lock visibility to private, including transfers. No private Topic, issue, Journal fact, episode or film SHALL enter public pages, site search, Specials, feeds, embeddings or public metadata.

#### Scenario: Visibility bypass

- **WHEN** an owner, team lead, MCP client or direct API request tries to widen visibility
- **THEN** refuse and keep the Topic private

#### Scenario: Canary across outputs

- **WHEN** an inspection includes a distinctive private title and code fragment
- **THEN** find neither in listings, dashboards, search, vectors, feeds, shares, sitemaps, anonymous media, captions or cached pages

#### Scenario: Public to private

- **WHEN** a formerly public repository becomes private
- **THEN** stop URL access, purge derivatives and require an authorized connection before resuming privately

### Requirement: Plan and kind determine frequency

Free public Quality and future free Tech Stack always use monthly frequency. For paid work, Quality follows Performance. The system SHALL resolve frequency from the plan and kind for previews, scheduled checks, estimates and push eligibility. Web, mobile, API and MCP SHALL use `frequency` for the inspection schedule in previews and repository details. Unbuilt kinds SHALL never start. A push kind on a public URL without an installation SHALL use weekly scheduling.

#### Scenario: Weekly slot

- **WHEN** a Growth Performance Topic is due at its chosen UTC weekday and time
- **THEN** start at most once in that UTC week apart from the existing failed-start retry

#### Scenario: No installation

- **WHEN** a push-enabled kind has only a public URL
- **THEN** show and use weekly until an active installation exists

#### Scenario: Push classification

- **WHEN** a verified push starts work
- **THEN** record scheduled trigger with push origin, using scheduled speech and mutual exclusion

### Requirement: Starts require a current funded estimate

Before starting the system SHALL check active repository entitlement and all payer allowances net of reservations. Price the selected read and guidance. Reserve its approved amount atomically. Retain the current start rules for legacy workflows.

#### Scenario: Refused manual start

- **WHEN** either allowance falls short
- **THEN** return the shortfall without charging or creating work

#### Scenario: Automatic shortfall

- **WHEN** a scheduled start cannot be funded
- **THEN** defer it, notify at most once per budget month and avoid duplicate reservations

### Requirement: The free public repository allowance follows the monthly schedule

Each signed-in owner SHALL have one free monthly Quality inspection for a public GitHub repo. The Topic defaults to private and follows ordinary visibility rules. The platform funds the inspection under daily limits. It uses no ordinary Topic slot and remains monthly after a plan downgrade. A paused Topic keeps its allowance. Require a public GitHub URL and pause on loss of public access.

#### Scenario: The first inspection

- **WHEN** the owner chooses a free inspection on any plan, including Growth and Scale
- **THEN** start with a full read and use monthly UTC scheduling thereafter

#### Scenario: A changed default branch

- **WHEN** the monthly check sees a new commit
- **THEN** use an incremental read against the last success subject to the existing full-read safety rules

#### Scenario: An unchanged default branch

- **WHEN** the monthly check sees the last successful commit
- **THEN** skip work, reservation, model calls and publication

#### Scenario: Tech Stack ships later

- **WHEN** free public Tech Stack becomes available
- **THEN** give it its own identical monthly schedule without consuming the Quality allowance

#### Scenario: No duplicate conversion

- **WHEN** an owner wants paid Quality on the same repository
- **THEN** offer explicit conversion after paid checks, showing the paid frequency and preserving Topic history, weekday, time and visibility while releasing the free allowance

### Requirement: Quality scopes every snapshot and read

Quality SHALL admit selected source text across languages, including unfamiliar text source extensions, and applicable ancestor rules. Use identical selection for measurement, archive, cache and incremental planning. Keep existing size, binary, generated, vendor, link and archive exclusions. Record missing evidence. Keep documentation outside the score denominator.

#### Scenario: Rules change

- **WHEN** a governing file changes while the code stays unchanged
- **THEN** invalidate dependent guidance and reassess all affected modules, escalating if incremental evidence is insufficient

#### Scenario: Distinct snapshots

- **WHEN** Performance and Quality inspect the same selection and commit
- **THEN** each uses its own file policy and cached snapshot

### Requirement: The picker offers each eligible kind

The Inspection choice SHALL open the shared picker for every signed-in user on web and mobile. Preview, creation and subsequent pins SHALL require a supported manifest and JS or TS source in the selected module paths for Tech Stack. Unsupported choices SHALL grant no new access.

#### Scenario: Mixed repository

- **WHEN** a reader chooses a JS package beside an unsupported workspace
- **THEN** identify the excluded code, offer the supported selection and obtain confirmation before starting

#### Scenario: Unsupported selection

- **WHEN** a selection contains only Go code
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge

#### Scenario: Private access lost

- **WHEN** a public repository becomes private
- **THEN** pause the repository and require verified GitHub access before resuming

### Requirement: A weekly Tech Stack inspection refreshes external evidence

A due Tech Stack Topic SHALL refresh once per UTC week even at the same commit, subject to payment, access and the established retry policy. This exception supersedes the unchanged-commit skip for this kind.

#### Scenario: No commit moved

- **WHEN** the only change is an upstream release
- **THEN** show the new evidence once and reuse valid code evidence

#### Scenario: Quiet week

- **WHEN** the weekly check succeeds without news
- **THEN** publish the short edition and prevent another delivery for that slot

### Requirement: Inspection images identify the type

The home card and info popup SHALL show an icon and type in a pill in the upper right of the image. Compact images on the Topics list and Topic page SHALL show only the icon.

#### Scenario: Code Quality is running

- **WHEN** a reader opens the info popup during an inspection
- **THEN** show Code Quality inspection and Steeping until the run ends

#### Scenario: New topic name

- **WHEN** the owner previews a Code Quality inspection
- **THEN** suggest the repository name followed by “Code Quality inspection”

#### Scenario: Change the inspection type after preview

- **WHEN** an owner changes type after choosing a repository
- **THEN** keep the form, workspaces and user edits in place, update only the suggested title and refresh the estimate and schedule before starting

### Requirement: Private repository inspection visibility

New inspections SHALL default to invite for every kind. Web and mobile SHALL show a compact visibility selector with highlighted guidance. A connected private repository permits only invite or private on create and edit. The API SHALL enforce the same options. An unavailable repository stays locked until access returns.

#### Scenario: Public repository selected

- **WHEN** the repository is public
- **THEN** the selector offers public, invite and private beside “Only public repos can have public inspections.”

#### Scenario: Share an inspection by invitation

- **WHEN** an owner selects invite for a private repository with a live GitHub grant
- **THEN** the standard sharing fields appear and invited readers follow normal invite access rules
- **AND** public discovery and public previews remain unavailable

#### Scenario: Switch from a public repository

- **WHEN** a previously public selection reaches a private repository preview
- **THEN** the dialog and create request default to private and the API prevents publication

### Requirement: Inspection titles match the selected kind

The suggested title SHALL be “<repository name> <inspection kind> inspection”. The dialog and info popup SHALL use “<inspection kind> inspection report”. The Report button SHALL keep its short label.

#### Scenario: Choose Tech Stack

- **WHEN** the owner previews bean-market with Tech Stack selected
- **THEN** the suggested title is “Bean Market Tech Stack inspection” and its report is “Tech Stack inspection report”

### Requirement: Inspection podcast and film badges

Every inspection podcast and film card SHALL show the icon and type at the top right and any workspace count at the top left. The podcast episode cover SHALL show the inspection icon alone at the top right. The inspection pill SHALL use the card background. The film player SHALL keep the type at the top right on the page and in the modal.

#### Scenario: Play and pause a finding chapter

- **WHEN** the film starts
- **THEN** the left badge shows Intro before the first chapter, a linked issue’s chapter number and status during its chapter, and Outro from the closing cue
- **AND** the type stays visible during playback and pause without blocking either the left badge or the controls

### Requirement: A Security Topic's repository line and schedule follow the shared inspection Topic

A Security Topic SHALL reuse the inspection Topic page, repository line, workspace count, status line, Inspect button,
Binder, Issues, Report, episode and film, the Topic's access rules and the paused repository handling, with the Security
inspection name wherever a kind is named.

#### Scenario: A Security Topic page

- **WHEN** a member opens a Security Topic
- **THEN** the page shows the same sections as a Performance Topic, with “Security inspection report” as the report
  heading

#### Scenario: A paused repository

- **WHEN** the GitHub App loses access to a Security Topic's repository
- **THEN** pause it as any inspection Topic pauses, and the visibility stays private or invite only

### Requirement: Performance reads deployment and worker definitions at the pinned commit

Performance SHALL select Dockerfiles, Procfiles, continuous integration and release workflows, Northflank, Kubernetes, Fly, Render and Terraform definitions together with worker and queue setup. The estimate, module picker, pin, snapshot and change comparison SHALL use the same path and size rules. The Inspection SHALL read files as data without executing repository code or contacting the deployment platform.

#### Scenario: Supported definitions use familiar extensions

- **WHEN** the selection contains `.github/workflows/release.yml`, `.gitlab-ci.yml`, `infra/northflank/release-main.json`, `k8s/worker.yaml`, `fly.toml`, `render.yaml`, worker source and queue config
- **THEN** each eligible path contributes once to the measured size and appears once in the snapshot
- **AND** the finder can follow a release command through the process entry point to queue registration

#### Scenario: File exclusions win

- **WHEN** a Dockerfile sits under a test or generated folder, a Terraform file exceeds the byte limit, or a release file belongs to an unselected root module
- **THEN** none enters the measured selection, the snapshot or the finder’s evidence
- **AND** Performance retains the existing dependency, build, lockfile, minified file and archive link exclusions

#### Scenario: A pinned commit has a snapshot under the previous rules

- **WHEN** an eligible Performance Inspection reads that commit under the wider policy
- **THEN** it uses a fresh selection and cannot reuse the previous snapshot
- **AND** another inspection kind keeps its own selection, cache identity and existing files
