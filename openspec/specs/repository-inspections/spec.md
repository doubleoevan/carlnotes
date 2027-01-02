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

A preview SHALL return the GitHub owner and name, module sizes, requested and selected bytes, size limit and estimate for the files that fit. The shared dialog and `create_inspection` SHALL use the same selection. A preview SHALL require sign-in and repository access. It SHALL write, reserve and charge nothing.

#### Scenario: Preview access before an upgrade

- **WHEN** a reader has repository access but lacks `inspection:create`
- **THEN** the shared dialog allows a Performance, Quality or Tech Stack estimate
- **AND** Security previews, `create_inspection` previews and all creation still require `inspection:create`

#### Scenario: A reader can create an Inspection

- **WHEN** an eligible creator requests a preview
- **THEN** apply the repository and model refusals and check duplicates and account limits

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

#### Scenario: A large preview

- **WHEN** an eligible selection exceeds the limit
- **THEN** return the smaller priced scope and its omissions without requiring a new selection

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

- **WHEN** the owner saves the second Friday at 2:00 PM from the edit form on a device whose time zone is `UTC`
- **THEN** the Topic's scheduled week is `second`, its scheduled day is `friday`, its scheduled time is `14:00`, and
  its time zone is `UTC`, and its Clipboard card reads "Monthly on the second Friday at 2:00 PM UTC"

#### Scenario: The owner moves the schedule from another time zone

- **WHEN** the owner saves the second Friday at 2:00 PM from the edit form on a device in `America/Los_Angeles`
- **THEN** the Topic's scheduled time is `14:00` and its time zone is `America/Los_Angeles`, and its Clipboard card
  reads "Monthly on the second Friday at 2:00 PM PT"

#### Scenario: The owner saves a new pick with the form

- **WHEN** the owner switches on a workspace in the edit form and saves
- **THEN** the pick is saved before the Topic's other fields, and a refused pick shows under the table and keeps the
  form open with nothing else saved

#### Scenario: The edit opens the form with no choice

- **WHEN** the owner picks the edit of an inspection Topic, on the web or in the app
- **THEN** the form opens, and no choice between the form and the chat is shown

#### Scenario: The owner renames the Topic

- **WHEN** the owner saves a new name from the edit form
- **THEN** the Topic has the new name, and its Inspection Repository, its module paths, and its schedule are as they
  were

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

An inspectable file SHALL belong to the selected repository or modules and be at most 200,000 bytes. Keep approved source, config and schema extensions and root READMEs. Quality also admits scoped rules, safe data configuration and other text source languages. Performance and Security admit deployment and infrastructure files. Security also admits safe environment templates. Retain binary, generated, local credential, state and archive exclusions.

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

#### Scenario: Security checks deployment settings

- **WHEN** a selected service includes a Dockerfile, deployment workflow, environment template, local environment file and Terraform state
- **THEN** include the Dockerfile, workflow and template but exclude the local environment file and state from both measurement and snapshot

### Requirement: Dependency, build, lock, minified, and generated files are not inspectable

Exclude dependency stores, build output, caches, generated files, minified files, test snapshots and lockfiles from ordinary source by path alone. Apply the same folder exclusions to stored package evidence. Tech Stack SHALL admit eligible locks only as bounded dependency metadata. The exclusions cover `node_modules`, `vendor`, `dist`, `build`, `out`, `target`, `coverage`, `.git`, `__pycache__`, generated folders and names, and migration JSON.

#### Scenario: A vendored dependency is left out

- **WHEN** a source file is under a `vendor` folder
- **THEN** it is not inspectable

#### Scenario: A lockfile is left out

- **WHEN** a file is a package manager's lockfile
- **THEN** it is excluded from ordinary source and only an eligible Tech Stack read can use its metadata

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

#### Scenario: Generated names are determined by path

- **WHEN** a name contains `.gen.`, `.generated.`, `_pb2.` or `.pb.`, or a parent is `generated` or `__generated__`
- **THEN** the file remains excluded regardless of its content

#### Scenario: A virtual environment nested in a workspace

- **WHEN** a folder at any depth is `.venv`, `venv`, `env`, `site-packages`, `__pycache__`, `.tox`, `.nox`, `.mypy_cache`, `.pytest_cache`, `.ruff_cache`, `build`, `dist` or ends in `.egg-info`
- **THEN** every kind excludes its files before measurement, selection and evidence lookup
- **AND** similar names such as `environment` and `env.py` remain eligible

### Requirement: Quality reads selected tests for duplicated fixtures and setup

Quality SHALL admit selected tests for duplication and setup. Security SHALL use them only for Secrets in code.
Performance and Tech Stack SHALL exclude test code. Tech Stack SHALL retain eligible test dependency manifests, lock
metadata and configuration. Recognize `test`, `tests` and `__tests__` folders, `.test.` and `.spec.` names, and the
Python and Rust test conventions.

#### Scenario: A test beside its source

- **WHEN** a file is named `cart.test.ts`
- **THEN** Performance and Tech Stack omit it, while Quality and the Security secret scan can inspect it

#### Scenario: A tests folder

- **WHEN** a source file is under a `tests` folder
- **THEN** it follows the same per-kind test rule

#### Scenario: Python tests with their own dependencies

- **WHEN** a workspace includes `tests/helpers.py`, `test_cart.py`, `cart_test.py`, `conftest.py` and
  `tests/requirements.txt`
- **THEN** all four Python files follow the test policy, even when a production module imports one
- **AND** Tech Stack retains the requirements file and excludes test calls

#### Scenario: Rust tests and benchmarks

- **WHEN** a crate includes `tests/api.rs`, `benches/throughput.rs`, `src/store/tests.rs`, `src/cart_test.rs` and
  `src/cart_tests.rs`
- **THEN** all five files follow the test policy, even if a production module declares one
- **AND** Tech Stack retains the crate's `Cargo.toml` with its development dependencies and excludes test calls

#### Scenario: A Rust file named test

- **WHEN** a crate includes `src/commands/test.rs`
- **THEN** the file is production code for every kind

#### Scenario: An inline Rust test module

- **WHEN** a production file ends with a module marked `#[cfg(test)]`
- **THEN** the file stays production code and the module alone follows the per-kind test rule

#### Scenario: A benches folder in another language

- **WHEN** a TypeScript or Python file is under a `benches` folder
- **THEN** it keeps the place it had in every kind's selection, because the `benches` rule reads Rust files alone
- **AND** a Topic with no Rust source selects the same files as before this rule

### Requirement: A repository's size is measured from the tree listing with no download

Measure inspectable files by blob size in the commit tree, using only the tree and workspace manifests. Read truncated listings by folder within safety limits. The measured size SHALL equal the bytes of whole files selected to fit. Record skipped files separately and distinguish planned files from unreadable files. Ignore tokens, lines and GitHub’s repository size field.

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
- **THEN** the tree is read again folder by folder, and the measured size counts every eligible file that fits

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

### Requirement: The module picker says workspaces and lists the rest as Everything else

The picker's copy SHALL call a module a workspace, as "Pick workspaces". Each row SHALL show the module's path in a
monospace font, except the module `.`, which SHALL read "Everything else" in the body font and SHALL be listed last.

#### Scenario: A workspace repository's rows

- **GIVEN** a repository whose modules are `packages/api`, `packages/web`, and `.`
- **WHEN** the picker opens
- **THEN** it lists `packages/api`, `packages/web`, and "Everything else", in that order

### Requirement: An editor picks the modules again

A user who passes topic:edit SHALL be able to change workspaces in Edit inspection from the Topic or episode page in both apps. Save valid module paths at any size or null for the whole repository. Show what fits and its estimate before saving.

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

#### Scenario: An editor broadens a selection

- **WHEN** a saved pick exceeds the size limit
- **THEN** store the intended workspaces, show the bounded read and keep inspections active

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

- **WHEN** an Inspection spends nothing and cannot obtain any usable evidence during its finding pass
- **THEN** its status is `failed`, and its stage still reads `finding`

#### Scenario: A new stage shows on the next poll

- **WHEN** a step writes its stage
- **THEN** the next status read returns that stage

### Requirement: An Inspection pins the default branch's commit SHA

The pin SHALL be the workflow's first activity. It SHALL read the default branch's commit SHA through the repository
reader and store it as `inspections.commit_sha`. Every later step SHALL read the repository at that commit alone. A pin
that is tried again, or started again by the reaper, SHALL keep the commit SHA that is already on the row. A full read
that continues an interrupted one, as `inspection-findings` rules, SHALL pin the commit of the interrupted read.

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

#### Scenario: A new Inspection continues an interrupted one

- **GIVEN** a full read of `abc1234` that a provider outage ended, and a default branch that is at `def5678` now
- **WHEN** the owner confirms the estimate for `def5678` and starts a full read within seven days
- **THEN** the row holds `abc1234` with the size measured at that commit, and the estimate's commit refuses nothing
- **AND** the report shows `abc1234`, so the next incremental read covers every later commit

### Requirement: An Inspection stores one snapshot of the inspectable files

After pinning, store one bounded snapshot of the selected readable files at that commit. Record missing files. The finder, verification, rechecks and film stills SHALL use that pinned snapshot. Never treat a truncated snapshot as a complete cache entry. Fix Prompts read stored fields alone.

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

Use the isolated memory-limited archive reader. Keep only complete, valid, selected regular files. Reject links, devices and unsafe paths. Stop safely at the existing unpacked-byte or entry limit. The Inspection SHALL keep usable files, recover missing selections where possible and report remaining gaps.

#### Scenario: An archive that expands past the limit

- **WHEN** the reader reaches its unpacked-byte bound after a complete file
- **THEN** retain that file, discard incomplete entries and continue with available evidence

#### Scenario: An archive with too many entries

- **WHEN** reading reaches the 200,000-entry bound
- **THEN** stop extracting and publish a partial read if any selected work can be evaluated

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

#### Scenario: Unsafe entries

- **WHEN** a link, device or escaping path appears alongside a valid file
- **THEN** ignore unsafe entries and keep the valid file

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

### Requirement: A Performance inspection is scheduled on a chosen weekday of a month in its Topic's time zone

A Topic whose plan sets a monthly frequency for its inspection kind SHALL be scheduled at `scheduledTime` on the first, second, third, fourth or last `scheduledDayOfWeek` of the month, as its Topic Repository's `scheduledWeekOfMonth` specifies. Use the Topic's time zone and take the first such time after its last Inspection started in a month with no scheduled Inspection yet. Ignore the Topic's `frequency`.

#### Scenario: Change one month's scheduled time

- **WHEN** a Schedule Change moves or cancels one month's Inspection
- **THEN** replace that month's time with the new instant or remove it

#### Scenario: Default monthly time

- **WHEN** a new monthly schedule uses the defaults
- **THEN** use the first Monday at 09:00 in the time zone supplied at creation, or `UTC` if absent
- **AND** Topics created before time zones were stored use `UTC`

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

#### Scenario: A Topic in Los Angeles

- **GIVEN** a Topic scheduled on the first Monday at 09:00 in `America/Los_Angeles`
- **WHEN** January 2027 is read
- **THEN** the Topic is scheduled on Monday January 4, 2027 at 17:00 UTC, which is 9:00 AM in Los Angeles

#### Scenario: The month is the Topic's, not UTC's

- **GIVEN** a Topic scheduled on the last Thursday at 20:00 in `America/Los_Angeles`
- **WHEN** December 2026 is read
- **THEN** the Topic is scheduled on Thursday December 31 at 8:00 PM in Los Angeles, which is January 1, 2027 at
  04:00 UTC, and that Inspection is December's

### Requirement: A Topic of a monthly inspection kind has one scheduled Inspection in a month of its Topic's time zone

A Topic with a monthly inspection frequency SHALL never be
scheduled for a second scheduled Inspection in one month of its Topic's time zone. The rule SHALL count a scheduled
Inspection of that month that succeeded or is under way. It SHALL NOT count a failed one, and it SHALL NOT count a
`creation` or a manual Inspection. Weekly inspections follow their weekday in the Topic's time zone independently.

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
- **THEN** the month rule does not hold its Topics back, and each is scheduled on its chosen weekday in its Topic's
  time zone

#### Scenario: An Inspection that starts in the next UTC month

- **GIVEN** a Topic scheduled on the last Thursday at 20:00 in `America/Los_Angeles` whose December Inspection
  started on January 1, 2027 at 04:00 UTC and succeeded
- **WHEN** the sweep reaches the Topic on Thursday January 28, 2027 at 8:00 PM in Los Angeles
- **THEN** the month rule does not hold it back, because the earlier Inspection is December's in the Topic's time
  time zone

### Requirement: A scheduled Inspection is skipped while the commit has not moved

Except for the weekly Tech Stack refresh, the sweep SHALL check the default branch commit of a scheduled Inspection Topic at most once a day before asking the start gate.

#### Scenario: The last complete read still covers the selection

- **WHEN** the commit equals the Inspection Repository's `inspected_commit_sha` from the last complete Inspection
- **AND** the module paths have not changed and no later read was partial
- **THEN** write `commit_checked_at` on the Inspection Repository, start nothing, write no `inspections` row and send no notice
- **AND** keep the Topic scheduled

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

#### Scenario: The last report misses a check

- **GIVEN** a scheduled Performance inspection Topic whose finished read left one second check open
- **WHEN** the sweep reaches it and the commit equals its `inspected_commit_sha`
- **THEN** a scheduled Inspection starts and makes the missed check

### Requirement: A manual Inspection on an unchanged commit is refused

Except for a confirmed full Inspection, a manual start SHALL be refused without a row or charge when the latest
successful inspection fully covered the same commit and module paths. A previous budget stop or incomplete read SHALL
allow another inspection. Web and mobile SHALL label incomplete reads **Partial read**.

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
- **THEN** allow a manual inspection at the same commit
- **AND** that inspection judges no file again if the read had finished, and makes the missed checks

### Requirement: A failed scheduled Inspection is scheduled again a day later, once

A scheduled Inspection that fails SHALL be scheduled again one day after it started, once. A failed Inspection is not
counted by the month rule, so that rule SHALL NOT hold the retry back. A retry at the same commit SHALL resume the
finding pass from its checkpoint, as `inspection-findings` rules. If the retry fails too, the Topic SHALL wait for its
next scheduled moment after the retry started.

#### Scenario: The retry starts

- **GIVEN** a scheduled Inspection that started and failed on day 30
- **WHEN** the sweep reaches the Topic on day 31
- **THEN** one more scheduled Inspection starts, in the same month or the next

#### Scenario: The retry resumes at the same commit

- **GIVEN** a scheduled Inspection that failed at step 31 of its finding pass at `abc1234`
- **WHEN** its retry pins `abc1234` a day later with the same module paths
- **THEN** the finding pass goes on from the stored step, under a Budget of its own

#### Scenario: The retry fails

- **GIVEN** a Topic scheduled on the first Monday whose scheduled Performance Inspection failed on Monday March 1,
  2027 and whose retry failed on March 2
- **WHEN** the sweep reaches the Topic on March 3
- **THEN** it starts nothing, and the Topic is next scheduled on Monday April 5, 2027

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
- **AND** preserve visibility, reports, badges and snapshots. Use the plan schedule while push access is missing

#### Scenario: A create from an old name

- **WHEN** a user creates an inspection Topic from the url of a repository's earlier name
- **THEN** the Inspection Repository stores the repository's current GitHub owner and name

### Requirement: A repository that can no longer be inspected pauses its Inspection Repository

Pin and scheduled checks SHALL preserve archived and unavailable pauses. Only a wholly unreadable archive can cause a
size-related pause. Notify the owner once per pause. A Fix Prompt SHALL never set a pause.

#### Scenario: The picked modules grow past the limit

- **WHEN** selected workspaces grow from under the inspection size limit to over it
- **THEN** keep the workspaces, inspect what fits and report omitted files without a pause

#### Scenario: A small repository grows past the limit

- **WHEN** a whole-repository selection grows beyond the configured limit
- **THEN** offer the bounded selection without requiring workspace choices or sending a pause notice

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
`unavailable` SHALL cover both, and no pause reason SHALL be `private` or `deleted`. Customer copy SHALL use the confirmed reason when available. Only a 404 without a confirmed cause may name both possibilities.

#### Scenario: The repository is made private

- **WHEN** an Inspection's pin gets not found for a repository that its owner made private
- **THEN** the Inspection Repository is paused with the reason `unavailable`

#### Scenario: The repository is deleted

- **WHEN** a pin finds no repository for the stored GitHub repository id
- **THEN** the Inspection Repository is paused with the reason `unavailable`

#### Scenario: The copy names both

- **WHEN** the Topic's page or the pause notice has only a 404 and no confirmed cause
- **THEN** it says that the repository "is private or was deleted"

### Requirement: An unavailable pause makes the Topic private and deletes the repository's snapshots

An unavailable pause SHALL remember the prior visibility and set the Topic private, a visibility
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
- **THEN** restore the remembered visibility if the repository is public, never make a Security Topic public and keep a Topic private if there is no saved visibility

#### Scenario: Owner recovery

- **WHEN** a private repository loses its grant
- **THEN** list the Topic for its owner and show only the name, reason and Connect GitHub on its page
- **AND** deny all content reads, badges and other readers, including previous members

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
findings SHALL still show only if the repository is readable.

#### Scenario: A paused Inspection Repository is not scheduled

- **GIVEN** an Inspection Repository paused 40 days after its last Inspection
- **WHEN** the sweep loads the scheduled inspection Topics
- **THEN** the paused one is not among them, and GitHub is asked nothing for it

#### Scenario: A manual start while paused

- **GIVEN** an Inspection Repository paused with the reason `archived`
- **WHEN** an editor asks for a manual Inspection
- **THEN** the start is refused as paused, with no row and no charge

#### Scenario: A Fix Prompt while paused

- **GIVEN** an Inspection Repository paused with a still public repository
- **WHEN** a member opens the Fix Prompt of one of its `open` findings
- **THEN** the Fix Prompt shows, and GitHub is asked nothing

### Requirement: An editor's Check again clears a pause that no longer holds

Check again SHALL let editors clear a resolved pause. Re-evaluate existing oversized pauses on check, valid edit or a bounded sweep. Clear those due only to measured size. Retain genuine unreadability and enforce installation and visibility checks.

#### Scenario: The repository is public again

- **GIVEN** an Inspection Repository paused as `unavailable` whose repository is public again
- **WHEN** an editor asks to "Check again"
- **THEN** clear the pause and use the first eligible scheduled time strictly after recovery
- **AND** skip missed slots and retain a separate owner schedule pause on both Check again and reconnect

#### Scenario: The reason still holds

- **GIVEN** an Inspection Repository paused as `archived` whose repository is still archived
- **WHEN** an editor asks to "Check again"
- **THEN** the pause stays

#### Scenario: The picker clears an oversized pause

- **GIVEN** an Inspection Repository paused as `oversized`
- **WHEN** an editor saves valid module paths for a readable repository at any size
- **THEN** the pause is cleared

### Requirement: An Inspection records the repository's visibility, its GitHub owner, and who started it

The Inspection Repository and each `inspections` row SHALL store the repository's visibility and its GitHub owner as
read at that time. Each `inspections` row SHALL store `started_by_user_id`, null for the sweep, beside the billed user.

#### Scenario: A user who is not the owner starts an Inspection

- **WHEN** a user who passes `inspection:start` and does not own the Topic starts a manual Inspection
- **THEN** the row's `started_by_user_id` is that user, and so is its billed user on the platform's models
- **AND** on the owner's own key its billed user is the Topic's owner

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
- **THEN** the header's repository line shows no stage, and the button's place reads "Carl is inspecting…"

#### Scenario: The mobile screen matches

- **WHEN** the same Topic is opened in the app
- **THEN** the screen shows and hides the same sections

### Requirement: The inspection Topic's page names the feature and its schedule, and shows no prompt

The page SHALL label the Topic "Health Code Inspection", or "Health Code" on a badge where space is tight. Its
Clipboard card SHALL show no prompt row, and its schedule line SHALL read its schedule. Its Topic Posts section SHALL
be titled "Changelog 🚀" and its notes section SHALL retain the kind’s display name followed by lowercase "notes". Use "Inspection notes" for an unknown kind. Its delete dialog SHALL count its Inspection Findings
and its Inspections. Both apps SHALL show the same.

#### Scenario: The info card

- **WHEN** anyone opens a Performance inspection Topic's page
- **THEN** it reads "Health Code Inspection", its Clipboard card shows no prompt row, and its schedule line reads
  "Monthly on the first Monday at 9:00 AM UTC"

#### Scenario: The section titles

- **WHEN** anyone opens a Performance inspection Topic's page
- **THEN** its Topic Posts section reads "Changelog 🚀" and its notes section reads "Performance notes"
- **AND** an ordinary Topic and a profile keep "Open Mic 🎤", and that Topic keeps "Tasting notes"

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
- **THEN** the page explains that Carl could not read the archive and offers to check again

#### Scenario: A recording pause is not named

- **GIVEN** an Inspection that failed with the reason `recordingPaused`
- **WHEN** an editor opens the Topic's page
- **THEN** the page says that the Inspection failed and that the next scheduled one will try again, and names no pause

#### Scenario: A subscriber reads no reason

- **WHEN** a subscriber who fails `topic:edit` opens the page of a Topic whose Inspection failed
- **THEN** the page shows no failure reason

### Requirement: The inspection Topic's page offers Inspect, its stop, and the pause to its editors

Both apps SHALL offer Inspect at top right to readers who pass `inspection:start`. Show read choices and estimates for saved workspaces. Start only on confirmation. Show “Waiting to read the repository…” while queued, then “Carl is inspecting…” with a pause icon labeled “Stop this inspection” for that reader. Explain any pause and offer Check again if readable or Connect GitHub if access was lost. No MCP tool SHALL start an Inspection of an existing Topic.

#### Scenario: A user who passes the gate sees Inspect

- **WHEN** a user who passes `inspection:start` opens the page and presses "Inspect"
- **THEN** the reader sees the available estimates for the saved workspaces and can confirm a choice through the start gate

#### Scenario: An Inspection under way

- **WHEN** a member opens the page while an Inspection runs
- **THEN** the button's place reads "Carl is inspecting…"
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
- **THEN** it names the known reason and offers the permitted recovery action

#### Scenario: A refused manual start says why

- **WHEN** an editor's Inspect is refused as unchanged, as already under way, as short of budget, or as paused
- **THEN** the page shows that reason, and for a short budget the amount

#### Scenario: No MCP tool starts one

- **WHEN** an AI Agent lists the MCP tools
- **THEN** `create_inspection` starts the first Inspection of a new inspection Topic, and no tool starts an Inspection
  of an existing one

### Requirement: The new inspection dialog creates an inspection Topic on web and mobile

For signed-in users, New Topic → Inspection SHALL open `NewInspectionDialog` as a web dialog or mobile sheet titled “Health Code Inspection”. Offer Connect GitHub, an authorized picker, a public URL field and Estimate cost. Require `inspection:create` for Security previews and starting work. Show the upgrade action to a reader who can estimate but cannot start. Show refusals in place.

#### Scenario: An estimate is ready

- **WHEN** the preview succeeds
- **THEN** show the default title, tags, schedule, visibility, workspace table, estimate, selected size, Cancel and Start inspection
- **AND** lock visibility for private origins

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
- **THEN** both apps show what fits, the estimate, workspace controls, Cancel and Start inspection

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

- **WHEN** the submitted url is refused as archived, not found, a duplicate or over the repository count limit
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

Both apps SHALL show the preview estimate below the workspaces table with the selected size at right. Show Free and the monthly schedule for free public Quality. For paid work show the whole-dollar estimate or measured range. Opening, previewing, selecting and closing SHALL incur no charge or reservation and start no Inspection. Only confirmation in the dialog showing that estimate may start work or reserve or charge funds.

#### Scenario: The estimate shows before the create

- **GIVEN** a preview that returned an inspection estimate of 2430 cents
- **WHEN** the dialog shows its create control
- **THEN** it reads "Estimate: $24" before the user creates the inspection Topic

#### Scenario: CarlNotes's estimate

- **GIVEN** a preview of a repository of 14,800,000 measured bytes with no module picked
- **WHEN** the dialog shows its create control
- **THEN** it reads "Estimate: $182"

#### Scenario: Closing the dialog charges nothing

- **GIVEN** a dialog that shows an estimate of 2430 cents
- **WHEN** the user closes it without confirming
- **THEN** nothing is written, reserved, or charged, and no Inspection starts

#### Scenario: A pick that changes the estimate is shown before the create

- **GIVEN** a dialog that showed "Estimate: $182" for the whole repository of 14,800,000 measured bytes
- **WHEN** the user picks `apps/api` alone, 3,000,000 bytes
- **THEN** the dialog shows "Estimate: $40" before the create control confirms anything
- **AND** "Estimate" reads muted, and the price flashes once as it changes in both apps, as the visitors count does

#### Scenario: An estimate at the minimum reads Minimum

- **GIVEN** a dialog whose pick of 50,000 bytes has the minimum estimate of 500 cents
- **WHEN** the dialog shows its create control
- **THEN** the minimum amount reads "Estimate: $5" using the same whole-dollar format as any other estimate
- **AND** a pick whose estimate rises above 500 cents shows its updated estimate

### Requirement: The edit form shows the estimate of the pick

Both clients SHALL show the selection’s size and the next Inspection's estimate under the table. Update the price as soon as the owner chooses a model. Use the same full or incremental plan as the next read. Show the same rounded range or single price as New inspection.

#### Scenario: A Topic with no succeeded Inspection
- **WHEN** the owner switches from Fable to Opus
- **THEN** price a full read with eligible shared file notes, matching history and applicable Skill reviews
- **AND** discard the previous model's range and ignore replies for earlier selections

#### Scenario: A Topic with succeeded Inspections
- **WHEN** the owner picks different workspaces
- **THEN** show the new selection's price with only comparable reads before saving and flash a changed amount once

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
  steps, offers only Private and Invite only, and shows Claude Opus 5.6 as the only platform model
- **AND** both web and mobile hide every ineligible model and restore the prior eligible selection when leaving Security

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
line, a finding's info, the Inspection log, or a Fix Prompt's commit line SHALL show that line as a tooltip. A commit whose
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

The system SHALL resolve frequency from plan and kind for previews, scheduled checks, estimates and push eligibility unless the owner or an editor saved a choice. Web, mobile, API and MCP SHALL use `frequency` for the inspection schedule in previews and repository details. Unbuilt kinds SHALL never start.

#### Scenario: Resolve the plan frequency

- **WHEN** a schedule uses plan defaults
- **THEN** free public Quality and future free Tech Stack always use monthly frequency, and paid Quality follows Performance
- **AND** an owner whose plan includes no inspections reads the Enterprise plan's frequencies
- **AND** only a schedule read without a plan keeps the kind's interval of days

#### Scenario: Choose On push

- **WHEN** the scheduler evaluates push eligibility
- **THEN** no plan starts a kind on push by default and only a Topic saved On push can start on a push
- **AND** a Topic saved On push on a public URL without an installation uses weekly scheduling

#### Scenario: Weekly slot

- **WHEN** a Growth Performance Topic is due at its chosen weekday and time in its Topic's time zone
- **THEN** start at most once in that Sunday to Saturday week of the Topic's time zone apart from the existing
  failed-start retry

#### Scenario: No installation

- **WHEN** a Topic saved On push has only a public URL
- **THEN** show and use weekly until an active installation exists

#### Scenario: Push classification

- **WHEN** a verified push starts work
- **THEN** record scheduled trigger with push origin, using scheduled speech and mutual exclusion

#### Scenario: A Premium Tech Stack Topic with no saved choice

- **GIVEN** a Premium owner's Tech Stack Topic with no saved frequency, scheduled for Monday at 9:00 AM
- **THEN** the edit form, the calendar and the sweep all read Weekly, and it starts on Mondays at 9:00 AM

### Requirement: The free public repository allowance follows the monthly schedule

Each signed-in owner SHALL have one free monthly Quality inspection for a public GitHub repo. The Topic defaults to
private and follows ordinary visibility rules. The platform funds the inspection under daily limits. It uses no ordinary
Topic slot and remains monthly after a plan downgrade. A paused Topic keeps its allowance. Require a public GitHub URL
and pause on loss of public access.

#### Scenario: The first inspection

- **WHEN** the owner chooses a free inspection on any plan, including Growth and Scale
- **THEN** start with a full read and use monthly scheduling in the Topic's time zone thereafter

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
- **THEN** offer explicit conversion after paid checks, showing the paid frequency and preserving Topic history,
  weekday, time and visibility while releasing the free allowance

### Requirement: Quality scopes every snapshot and read

Quality SHALL admit selected source text across languages, including unfamiliar text source extensions, and applicable ancestor rules. Use identical selection for measurement, archive, cache and incremental planning. Keep existing size, binary, generated, vendor, link and archive exclusions. Record missing evidence. Keep documentation outside the score denominator.

#### Scenario: Rules change

- **WHEN** a governing file changes while the code stays unchanged
- **THEN** invalidate dependent guidance and reassess all affected modules, escalating if incremental evidence is insufficient

#### Scenario: Distinct snapshots

- **WHEN** Performance and Quality inspect the same selection and commit
- **THEN** each uses its own file policy and cached snapshot

### Requirement: The picker offers each eligible kind

The shared web and mobile picker SHALL offer eligible kinds to signed-in users. Tech Stack SHALL require selected source with its governing declaration at preview, creation and pin. Unsupported choices SHALL grant no new access.

#### Scenario: Match the source to its declaration

- **WHEN** Tech Stack checks the selected source
- **THEN** accept JS or TS with `package.json`, Go with `go.mod`, Python with a supported project or requirements manifest, Rust with `Cargo.toml`, Java or Kotlin with a `pom.xml` or a Gradle build file, PHP with `composer.json`, C# with a `.csproj`, and Ruby with a Gemfile, a `gems.rb` or a gemspec
- **AND** accept Swift with a Swift package manifest, Xcode project or Podfile

#### Scenario: Mixed repository

- **WHEN** a reader chooses a JS package beside an unsupported workspace
- **THEN** identify the excluded code, offer the supported selection and obtain confirmation before starting

#### Scenario: Unsupported selection

- **WHEN** a selection contains Python source without a governing dependency manifest
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge

#### Scenario: A Go module

- **WHEN** a selection contains Go source under a `go.mod`
- **THEN** offer Tech Stack for that selection

#### Scenario: Private access lost

- **WHEN** a public repository becomes private
- **THEN** pause the repository and require verified GitHub access before resuming

#### Scenario: A Python workspace

- **WHEN** selected production Python source belongs to a readable `pyproject.toml`, requirements file or Pipfile
  project
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** neither an unrelated sibling manifest nor a lock alone qualifies a workspace

#### Scenario: A Rust crate

- **WHEN** selected production Rust source belongs to a readable `Cargo.toml`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked workspace member reads the workspace root's manifest and lock for its inherited declarations
- **AND** neither an unrelated sibling manifest nor a `Cargo.lock` alone qualifies a workspace

#### Scenario: Rust source with no manifest

- **WHEN** a selection contains Rust source and no `Cargo.toml` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** the message names Rust with `Cargo.toml` among the supported choices

#### Scenario: A Maven module or a Gradle project

- **WHEN** selected production Java or Kotlin source sits below a readable `pom.xml`, `build.gradle` or
  `build.gradle.kts`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked module keeps the build files of the folders above it: a parent `pom.xml`, the settings file, the root
  build file, `gradle.properties` and the version catalog

#### Scenario: Java or Kotlin source with no build file

- **WHEN** a selection holds Java or Kotlin source and no `pom.xml` or Gradle build file governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** a `settings.gradle`, a version catalog or a `gradle.lockfile` alone qualifies no workspace

#### Scenario: A Composer project

- **WHEN** selected production PHP source sits below a readable `composer.json`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked folder keeps the `composer.json` of the nearest folder above its PHP files, and while no lock sits
  beside it the `composer.json` of each folder above up to the first with a lock

#### Scenario: PHP source with no Composer file

- **WHEN** a selection holds PHP source, such as a WordPress theme, and no `composer.json` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** the message names PHP with `composer.json` among the supported choices
- **AND** neither a `composer.lock` alone nor a Blade or Twig template alone qualifies a workspace

#### Scenario: A .NET project

- **WHEN** selected production C# source sits below a readable `.csproj`
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked project keeps the files above it that decide its packages: `Directory.Build.props`,
  `Directory.Build.targets`, `Directory.Packages.props`, `global.json` and `nuget.config`

#### Scenario: C# source with no project

- **WHEN** a selection holds C# source and no `.csproj` governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** a solution file, a `Directory.Packages.props` or a `packages.lock.json` alone qualifies no workspace
- **AND** the message names C# with a `.csproj` among the supported choices

#### Scenario: A Bundler project

- **WHEN** selected production Ruby source sits below a readable `Gemfile`, `gems.rb` or gemspec
- **THEN** offer Tech Stack and apply the same rule to the estimate and pinned read
- **AND** a picked folder keeps the Gemfile and the gemspec of the nearest folder above its Ruby files. If no lock is
  beside them, it also keeps those of each folder above, up to the first folder with a lock

#### Scenario: Ruby source with no Gemfile

- **WHEN** a selection holds Ruby source, such as a folder of scripts, and no Gemfile, `gems.rb` or gemspec governs it
- **THEN** identify the unsupported selection, retain other eligible kinds and refuse creation without a charge
- **AND** the message names Ruby with a Gemfile or a gemspec among the supported choices
- **AND** neither a `Gemfile.lock` alone nor a template alone qualifies a workspace

### Requirement: A weekly Tech Stack inspection refreshes external evidence

A due Tech Stack Topic SHALL refresh once per week of its Topic's time zone even at the same commit, subject to payment,
access and the established retry policy. This exception supersedes the unchanged-commit skip for this kind.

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

### Requirement: Every Inspection reports the work Carl completed

Performance, Code Quality, Tech Stack and Security SHALL retry transient failures within their limits, record unfinished work and continue independent checks. A live Topic with any verified Inspection Finding SHALL receive a succeeded report. A meaningful read with zero findings SHALL also succeed. Record partial coverage whenever work remains unread or unverified.

#### Scenario: A later stage fails

- **WHEN** an Inspection has collected two verified issues and cannot finish a later check
- **THEN** both issues publish once with the missed work and reason

#### Scenario: A clean read

- **WHEN** all applicable checks complete and find no issue
- **THEN** the report succeeds with zero issues and complete coverage

#### Scenario: A partially clean read

- **WHEN** one subject finishes with no issues and another times out
- **THEN** the report succeeds with zero issues and names the unfinished subject

#### Scenario: An ancillary step fails

- **WHEN** titles, ranks or field notes fail after retries
- **THEN** keep the published issues and prior or fallback presentation, record the missed step and continue independent work

### Requirement: Failure requires zero spend and no publishable work

An Inspection SHALL fail only with zero model spend and no reportable evidence after recovery. Eligible causes are inability to pin, store the initial snapshot or read anything, deletion or a refused start. Preserve existing pre-admission refusals. A transient publication outage SHALL keep the recovered report pending until it can be written.

#### Scenario: Nothing to inspect

- **WHEN** nothing was spent and no evaluation or issue survives a failed pin, initial snapshot or read
- **THEN** record a failed row with the cause and release its reservation

#### Scenario: Deletion wins

- **WHEN** the Topic is deleted before publication
- **THEN** finalize paid or reportable work as partial before erasure, suppress delivery and retain no protected content

#### Scenario: Paid but no completed check

- **WHEN** any model spend is recorded before the first subject finishes and no issue has been confirmed
- **THEN** publish a succeeded partial report with actual spend for authorized readers, unfinished work and reason
- **AND** show neither a clean score nor an unsupported assurance about the repository

#### Scenario: Work cannot start

- **WHEN** an archive is wholly unreadable, a reservation is rejected or dispatch fails
- **THEN** keep the applicable refusal or failed row and release any hold without claiming a clean read

#### Scenario: A write acknowledgement is lost

- **WHEN** publication times out with issues available
- **THEN** check the durable result and complete exactly one publication when storage is available

### Requirement: Transient external failures are isolated at the boundary

Every Inspection external call SHALL retry transient errors with bounded exponential backoff and jitter within caller deadlines. Do not retry permanent errors. Honor cancellation. After exhaustion, record what could not finish and proceed with independent work. Preserve mandatory results and charges before spending again.

#### Scenario: A remote call recovers

- **WHEN** each of Postgres, GitHub, package registry, storage and model services fails twice transiently and succeeds on its third attempt
- **THEN** recover at each boundary without repeated effects or any unresolved coverage reason

#### Scenario: A permanent failure

- **WHEN** an external call receives an unambiguous non-retryable denial
- **THEN** make one attempt and preserve earlier work without bypassing permissions

#### Scenario: GitHub or a registry limits requests

- **WHEN** a pin, archive read or package lookup returns a rate limit, server error or network failure
- **THEN** retry transient errors respecting Retry-After without switching commit or package
- **AND** if the requested wait exceeds the deadline, record the limitation without retrying early

#### Scenario: The archive cannot be fetched

- **WHEN** the initial archive remains entirely unreadable and there is no spend or reportable work
- **THEN** apply the unreadable archive outcome after retries only

### Requirement: Selection uses the configured inspection size limit

Preview, create, edit, repeat inspection, sweep and pin SHALL apply identical kind and workspace rules, then select whole files within INSPECTION_SIZE_LIMIT_BYTES, the limit that measured headroom sets. Quote and reserve only the selected work under existing pricing rules.

#### Scenario: Fit whole files within the size limit

- **WHEN** the selection is assembled
- **THEN** prefer eligible manifests and rulebook files, then production source, tests, fixtures including evals, examples, docs and generated files in order
- **AND** use UTF-8 path order within each group and skip any file that does not fit before continuing

#### Scenario: Production sorts last by path

- **WHEN** a Quality selection is large enough that only one of `a.test.ts` and `z.ts` fits after required manifests and
  rulebooks
- **THEN** read `z.ts` and include the test in the skipped paths

#### Scenario: An exact fit

- **WHEN** eligible files total exactly the limit
- **THEN** include all files, display the limit in megabytes and record no size gap

#### Scenario: A smaller later file fits

- **WHEN** the selection is 50,000 bytes under the limit and the next files need 60,000 and 30,000 bytes
- **THEN** select the latter, which leaves 20,000 bytes unused, and name the omitted file and reason in the partial
  report
- **AND** preview, reservation, pin and snapshot agree regardless of archive order

#### Scenario: A smaller repository

- **WHEN** 14,800,000 eligible bytes are requested without workspace filters
- **THEN** read the whole eligible selection

#### Scenario: A quote changes

- **WHEN** a new pin would change the approved paid scope or price
- **THEN** obtain a fresh applicable confirmation or scheduled funding decision before charging

### Requirement: Archive availability depends on readable files

A large whole tree SHALL NOT itself cause refusal or a pause. Use bounded archive or pinned file reads. Only a wholly unreadable archive after recovery SHALL cause a size-related pause. Keep independent archive and access restrictions.

#### Scenario: Large assets

- **WHEN** a repository has 400,000 eligible bytes and two gigabytes of unrelated assets
- **THEN** offer the eligible files and inspect them when readable

#### Scenario: An archive grows

- **WHEN** an existing Topic has a tree over one gigabyte with readable selected files
- **THEN** keep the Topic active and report any selected files that could not be read

#### Scenario: A small tree

- **WHEN** a tree with 300 MB of images has readable source
- **THEN** inspect its selected source normally

### Requirement: Workspaces are optional at every size

The picker SHALL show each workspace’s size and the running total against the limit. With no pick use the whole eligible
repository as input. With picks restrict input to those workspaces. Keep unknown paths invalid.

#### Scenario: A small pick

- **WHEN** the reader selects 12,400,000 eligible bytes
- **THEN** show 12.4 MB of the limit in megabytes and retain the choice

#### Scenario: An over-limit pick or no pick

- **WHEN** the requested scope holds 10,000,000 eligible bytes more than the limit
- **THEN** offer the selected subset and show how much fits before confirmation

#### Scenario: An invalid workspace

- **WHEN** a path names no detected workspace
- **THEN** refuse it without starting or charging

### Requirement: Publishing the report completes the Inspection

Saving the verified issues, coverage and publication marker SHALL make the Inspection succeeded before recording or delivery. Send its email once. A media pause, unavailable speech, failed podcast or failed film SHALL leave that status and the report intact. Finish the media stages when available work settles.

#### Scenario: The report publishes

- **WHEN** the worker saves findings while recording has yet to start
- **THEN** the report is readable, the Inspection is succeeded and its email goes out without waiting for the episode

#### Scenario: Rendering fails

- **WHEN** the film fails after the episode publishes
- **THEN** keep the report and episode and finish without a film

### Requirement: Media switches leave report starts available

Creation, scheduled and manual Inspections SHALL remain available under the usual authorization and spend rules during recording or film pauses and when speech is unavailable.

#### Scenario: A paused film

- **WHEN** the sweep starts an eligible Inspection under a film pause
- **THEN** complete the report without starting a film

#### Scenario: A paused recording

- **WHEN** an owner confirms a manual read during a recording pause
- **THEN** start the read and apply the pause only to recording

#### Scenario: Speech is unavailable

- **WHEN** a scheduled or manual Inspection lacks a speech model
- **THEN** publish available findings and leave out unavailable media

### Requirement: A paused recording has its own deadline

An active recording wait SHALL check the pause every 15 minutes for up to a day without delaying the report or its email. Expiry SHALL end only the recording attempt.

#### Scenario: The pause ends within a day

- **WHEN** the pause clears after two hours
- **THEN** continue the recording within the next interval without another report or email

#### Scenario: The pause lasts a day

- **WHEN** recording is still paused after 24 hours
- **THEN** finish the wait, settle the hold and keep the Inspection succeeded

### Requirement: Each step records its cost before any checkpoint save

A paid step SHALL record its charge and adjust the remaining reservation before queuing a checkpoint. An Inspection that
continues an earlier one SHALL keep the earlier spend as a record, and count only its own against its limits.

#### Scenario: A pass is ahead of storage

- **WHEN** twenty steps cost 1100 cents and no upload has finished
- **THEN** the month includes 1100 cents and the hold covers only the remainder

#### Scenario: A new row resumes

- **WHEN** a permitted retry adds 400 cents to a pass that already spent 2300 cents
- **THEN** the new row's cost and its Budget count 400 cents, and its record of the earlier spend says 2300 cents

### Requirement: A stop publishes the work completed so far

Keep `inspection:start` authorization, 404 for hidden Topics and 403 for forbidden stops. Stop SHALL end only the
finding pass and publish a partial report. Return `stopped` for a durably accepted request or `idle` after the pass
closes. A stop SHALL return once its request is stored, waiting at most two seconds for the finding pass to take the
signal, and the status poll SHALL show the final state. Return 503 if acceptance cannot be confirmed. Preserve finishing
funds until their stages settle.

#### Scenario: An editor stops a pass

- **WHEN** the owner or an authorized editor stops after one verified issue
- **THEN** publish that issue once, name the stop in coverage and offer Inspect again

#### Scenario: No usable read

- **WHEN** a stop precedes any spend or usable evidence
- **THEN** publish the acknowledged stop with zero inspected lines, no invented grade and explicit unread coverage, then
  release unused funds

#### Scenario: A late stop

- **WHEN** the report already succeeded
- **THEN** return idle and leave the report alone

#### Scenario: A forbidden stop

- **WHEN** a reader without permission requests a stop
- **THEN** return 403 and continue the Inspection

#### Scenario: A turn was already authorized

- **WHEN** Stop arrives during a finder call and another request retries the stop
- **THEN** settle the in-flight turn and its verified findings once, authorize no further finder calls and run the
  remaining report stages once

#### Scenario: Stop races an outage or a completed pass

- **WHEN** a stop is recorded during a durable outage wait
- **THEN** end the wait without another paid probe and complete available report work
- **AND** a stop after finding ends cannot cancel comparison, recording or delivery

#### Scenario: A budget or authorization decision wins

- **WHEN** Budget exhaustion was recorded before Stop
- **THEN** preserve the Budget ending and remaining unread subjects
- **AND** revocation or deletion retains its existing restrictions on reading, spending and delivery

#### Scenario: A stop returns before the pass ends

- **WHEN** a stop is stored while the finding pass is inside a long model call
- **THEN** the response returns within about two seconds, and the status poll shows the published report once the pass
  ends

### Requirement: File group restrictions survive context expansion

Performance and Security SHALL exclude tests, fixtures, examples and evals from their subjects except Secrets in code. Keep those eligible files for Quality and the Security secret scan. Use the same path categories as partial selection across preview, quote, pin, archive, map, imports, callers and tools. Manifest priority cannot override the group restriction.

#### Scenario: Nonproduction files look like production

- **WHEN** a repository contains a fixture manifest, test helper, eval service and example worker alongside a real worker
- **THEN** only the real worker is eligible for the production subjects
- **AND** Quality retains all eligible files and the secret scan examines all admitted files

### Requirement: Stop preserves report publication and delivery

An authorized stopped Inspection SHALL publish recovered findings and mark success before eligible recording. Continue the Podcast Episode and its Topic Video, sending one report email when the episode publishes or promptly when recording is skipped, paused, fails or reaches its deadline. Keep report access independent of media completion. No checkpoint or object storage read may be required after the pass to recover report evidence.

#### Scenario: A healthy stopped read

- **WHEN** an editor stops a pass with verified findings and eligible media
- **THEN** the report has short titles, guidance, counts, inspected lines, architecture and partial coverage before recording starts
- **AND** create one episode, start its Topic Video, send one email linking the episode and let the Topic Video finish independently

#### Scenario: Recording cannot finish

- **WHEN** recording pauses, fails, is skipped or expires after a stopped report publishes
- **THEN** send the report email once without waiting for a Topic Video and never resend on later recovery

#### Scenario: The worker dies after Stop

- **WHEN** the stop is durable, the checkpoint is lost and a reaper races an activity retry
- **THEN** recover from committed evidence, publish each accepted fingerprint once and settle every step once
- **AND** one report, one permitted delivery and one release of unused funds survive the race

### Requirement: Existing executions keep their workflow behavior

New Inspection workflow commands SHALL be versioned. A deployment must preserve the recorded sequence for existing executions, their prior Stop behavior and original Budget. New starts use the scoped policy and pass-only Stop after compatible workers are available.

#### Scenario: A recorded workflow spans a deploy

- **WHEN** a real history captured immediately before this change replays through the updated worker
- **THEN** the same commands replay without nondeterminism through publication, recording and delivery
- **AND** the earlier pre-partial-report history still replays

### Requirement: The inspection size limit follows measured headroom

`INSPECTION_SIZE_LIMIT_BYTES` SHALL be the largest measured size at which, with two slots at once, each reader process
tree, the snapshot child and the worker container stay under half of their memory and the read finishes in under half
of its time limit. It SHALL NOT be lower than 50,000,000 bytes. Selection order, selection hash rules, estimates,
reservations and the finding pass budget SHALL keep their formulas.

#### Scenario: A read at the limit

- **WHEN** the scaled benchmark reads a selection at the limit with two slots at once
- **THEN** every measured process peaks under half of its 768 MiB memory limit
- **AND** the whole container peaks under half of its 8 GB
- **AND** each read finishes in under 45 seconds

#### Scenario: The snapshot child reads an archive

- **WHEN** the snapshot child decodes a selected file
- **THEN** it passes the file on and keeps none of its text
- **AND** its memory does not grow with the size of the selection

#### Scenario: The rule gives less than 50,000,000 bytes

- **WHEN** a process misses its half below 50,000,000 bytes after every fix that leaves the finding pass as it is
- **THEN** the limit stays at 50,000,000 bytes
- **AND** the recorded measurements name that process and its peak

#### Scenario: A repository over the new limit

- **WHEN** a repository's eligible files exceed the limit
- **THEN** the existing ordered selection picks the files that fit
- **AND** the report lists the omitted files

#### Scenario: A selection that now fits whole

- **WHEN** a selection that the earlier limit cut now fits within the limit
- **THEN** its estimate and reservation come from the unchanged formulas applied to the larger size

### Requirement: A large selection is estimated on the inspections worker

The api and scheduled sweep SHALL measure a selection from the repository tree and the files that shape it before reading any other file to estimate a read. Use root workspace manifests (`package.json`, `pnpm-workspace.yaml`, `go.work` and `Cargo.toml`), Git attributes and the .NET and Swift project files that identify tests. A person's estimate SHALL run on the inspections worker. The api SHALL read none of the repository's source for it.

#### Scenario: Route a measured selection

- **WHEN** a person requests an estimate
- **THEN** use a slot on `inspection-previews` for at most 50,000,000 bytes and on `inspections` for a larger selection

#### Scenario: Estimate a scheduled selection

- **WHEN** the scheduled sweep estimates a selection
- **THEN** it estimates up to 50,000,000 bytes itself and waits up to 5 minutes for a larger one

#### Scenario: A preview fails or outlasts the caller's wait

- **WHEN** a preview fails or the caller's wait ends
- **THEN** charge nothing and return the default quote for the Inspection's kind
- **AND** return a pending response instead to a polling client while the preview runs

#### Scenario: A small selection

- **WHEN** a preview measures a selection of 50,000,000 bytes or less
- **THEN** a person's preview runs on the `inspection-previews` queue, and the sweep's own preview reads the selection
  in the sweep
- **AND** the api reads no file of the selection

#### Scenario: A large selection

- **WHEN** a preview measures a selection above 50,000,000 bytes
- **THEN** the calling process reads no file of the selection but the ones that measure it
- **AND** the preview returns the quote that the inspections worker estimated

#### Scenario: A preview outlasts a request

- **WHEN** a person's request has waited 90 seconds for a large selection's preview
- **THEN** the request returns the default quote of the Inspection's kind and nothing is charged
- **AND** the preview keeps running for up to its 5 minutes

#### Scenario: A repeated request

- **WHEN** the same person asks for the same preview while it runs
- **THEN** the request joins that preview and no second read starts

#### Scenario: No slot is free in time

- **WHEN** no slot estimates a scheduled Inspection's large selection within 5 minutes
- **THEN** the scheduled Inspection uses the default quote of its kind, and the preview itself charges nothing

#### Scenario: A client that polls waits a few seconds a request

- **WHEN** the web app or the mobile app asks for an estimate that takes longer than 4 seconds
- **THEN** each request returns a pending response after 4 seconds, and a later one returns the estimate
- **AND** the person sees one loading state from the first request to the last

### Requirement: Stored read evidence is packed in pages

An Inspection's read evidence and its repository's read baseline SHALL be stored as gzipped pages of at most 500 files
inside the encrypted value. A value that an earlier release stored unpacked SHALL still read. A read of an Inspection
or of its repository that does not use the evidence SHALL NOT select it.

#### Scenario: A later Inspection loads the last read

- **WHEN** the read plan loads the repository's read baseline
- **THEN** the baseline is unpacked page by page after the source is read
- **AND** the plan keeps each file's hash, lets go of the last read's map and collects it

#### Scenario: A value from an earlier release

- **WHEN** a read baseline was stored before this change
- **THEN** it reads as it did before

#### Scenario: A publication

- **WHEN** a publication, a resume or a manual start reads an Inspection or its repository
- **THEN** the read evidence stays in the database

### Requirement: Starts preserve the requested scope

An Inspection SHALL check repository access, owner entitlement, current selection, billing identity, configured feature switches and any applicable customer-provider limit. A missing live price SHALL use the kind’s default estimate. The existing Run action SHALL start the selected scope. Worker contention SHALL leave the request queued.

#### Scenario: A quote exceeds the pass limit

- **WHEN** the confirmed estimate is $515 and the owner has sufficient funds
- **THEN** protect $30 for finishing and reserve up to $1,030 for finding issues
- **AND** publish the report even when the guard is reached

#### Scenario: The billing identity changes

- **WHEN** a confirmation refers to a different billing owner or credential
- **THEN** reject that stale authorization before any call

### Requirement: Written Inspection episodes recover in place

The final episode SHALL use a written script including finding titles, rank and field notes. Template audio and its film SHALL be interim only.

#### Scenario: A run ends during an outage
- **WHEN** final enrichment has run and a temporary episode exists
- **THEN** the final recording still attempts a written script and replaces the same episode

#### Scenario: The script route fails
- **WHEN** retries with backoff and the allowed fallback fail
- **THEN** publish at most one interim with descriptive titles and recover the written edition and film after access returns

#### Scenario: Old histories
- **WHEN** Temporal replays commands issued before the change
- **THEN** the worker follows compatible commands without scheduling historical backfills

### Requirement: Server code counts as frontend code only if it draws a page or a screen

Frontend rendering and bundle SHALL include a Rust, Go, Python, Java, Kotlin or C# file that uses a library for pages, screens or the browser or holds a whole HTML page with a script or in a folder such as `web`, with its imports and importers. A folder's name alone SHALL NOT be enough.

#### Scenario: Distinguish standalone interface files from supporting files

- **WHEN** a selection contains additional files
- **THEN** count `.html`, Razor, WebForms and XAML files and Android layouts alone
- **AND** count mail templates, error pages, settings, schemas, SQL and shell scripts only beside frontend code or a bundler's configuration

#### Scenario: A Rust backend

- **WHEN** a repository holds a Rust service with a `web` crate, a `client` module, `Lazy::new`, settings and SQL files,
  and no code that draws a page or a screen
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: A Leptos app

- **WHEN** a repository has a Leptos component, and a `web` folder with a style sheet and an axum handler
- **THEN** Frontend rendering and bundle reads the component and the style sheet and not the handler

#### Scenario: A component that names no library

- **WHEN** a Rust file has only `use super::*;` and writes its markup in `view!`, `html!`, `rsx!` or `slint!`
- **THEN** Frontend rendering and bundle reads it

#### Scenario: Settings beside a page

- **WHEN** a `web` folder holds a TypeScript page, a settings file and a SQL file
- **THEN** Frontend rendering and bundle reads all three

#### Scenario: A Spring service

- **WHEN** a repository holds a Spring service with a `web` package and no frontend code
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: A Go or Python backend

- **WHEN** a repository holds a Go handler in a `web` folder, or a SQLAlchemy model with `relationship("Item",
  lazy="select")` in a `client` folder, and no frontend code
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: A Go or Python file that draws a page

- **WHEN** a Go file imports `github.com/a-h/templ`, or a Python file imports `streamlit`, beside an `.html` template
  and a server handler that imports neither
- **THEN** Frontend rendering and bundle reads that file and the template, and leaves the handler out

#### Scenario: A page that a server file holds as text

- **WHEN** a Go or Rust file in a `web` folder holds a whole HTML page as text, or a Python file holds one with a
  script, beside a module in a `mail` folder that builds an HTML email with no script
- **THEN** Frontend rendering and bundle reads that file and leaves the module out

#### Scenario: An Android app

- **WHEN** an app has a Compose screen, a class that the screen shows and a layout file
- **THEN** Frontend rendering and bundle reads all three

#### Scenario: An Android layout file alone

- **WHEN** an app draws its screens from files in `res/layout` and has no Compose code
- **THEN** Frontend rendering and bundle reads the layout files and gets a grade
- **AND** a file in `res/values` gives no grade

#### Scenario: An ASP.NET Core API

- **WHEN** a repository holds controllers in a `Web` folder, settings files and no Razor, XAML or script file
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: Razor pages and Blazor components

- **WHEN** a repository holds `.cshtml` and `.razor` files, the `.cshtml.cs` file behind a page and an API controller
- **THEN** Frontend rendering and bundle reads the pages, the components and the code behind them, and leaves the
  controller out

#### Scenario: Mail templates and an error page

- **WHEN** an ASP.NET Core API holds `Emails/Reminder.cshtml` and `Pages/Error.cshtml` and no other markup
- **THEN** Frontend rendering and bundle is skipped and gets no grade
- **AND** beside `Pages/Index.cshtml` it reads all three

#### Scenario: A desktop, mobile or game screen

- **WHEN** a C# file uses WPF, Windows Forms, .NET MAUI, WinUI, Avalonia or Unity's UI
- **THEN** Frontend rendering and bundle reads that file

### Requirement: Cargo build output, vendored crates and the Cargo lock are not ordinary source

Every kind SHALL exclude Cargo build output, vendored crates and code that a build script generates, by path alone.
`Cargo.lock` SHALL be excluded from ordinary source. Tech Stack SHALL admit `Cargo.lock` and a Rust toolchain file
only as bounded dependency metadata beside a selected `Cargo.toml`, beside the manifest of its workspace root or at
the repository root.

#### Scenario: A Cargo target folder

- **WHEN** a Rust file is under a `target` folder
- **THEN** it is not inspectable for any kind

#### Scenario: Code that a build script generates

- **WHEN** a build script writes `bindings.rs` under `target/debug/build/parcel-api-1f0c/out/`, or under
  `artifacts/release/build/parcel-api-1f0c/out/` of a renamed target folder
- **THEN** the file is not inspectable for any kind

#### Scenario: Vendored crates

- **WHEN** `cargo vendor` has copied crates under `vendor`
- **THEN** no file under it is inspectable and none of its manifests counts as a workspace

#### Scenario: A generated Rust file by its name

- **WHEN** a file is named `parcel.pb.rs`
- **THEN** it is not inspectable

#### Scenario: The Cargo lock

- **WHEN** a selection holds `Cargo.toml` and `Cargo.lock`
- **THEN** every kind excludes `Cargo.lock` from ordinary source
- **AND** a Tech Stack read uses the lock and `rust-toolchain.toml` as metadata within the metadata size limit

### Requirement: A spent limit on Git attribute checks leaves out only unchecked files

A read SHALL check the paths of a tree against its Git attribute rules within a fixed limit. If the limit is spent, a
path whose rules were all checked SHALL keep its result. Every other path under the rules SHALL be left out and named
as omitted.

#### Scenario: More checks than the limit allows

- **WHEN** a root `.gitattributes` has 2,048 rules for a tree of 2,002 files, which need more than 4,000,000 checks
- **THEN** the selection keeps the source files that were checked, without the generated ones
- **AND** it names each file that was not checked as omitted

### Requirement: A Git attribute pattern matches the files that it matches in Git

A read SHALL apply a `.gitattributes` pattern to the files that Git applies it to. A brace SHALL be an ordinary
character, and a pattern that starts with `!` SHALL be ignored.

#### Scenario: Braces in a pattern

- **WHEN** a `.gitattributes` file has `src/{app,other}.ts linguist-generated`
- **THEN** `src/app.ts` and `src/other.ts` stay inspectable
- **AND** a file whose own name is `src/{app,other}.ts` is left out

### Requirement: Credential settings in a .cargo folder reach a model masked

For every Inspection kind, the value of a registry token, a registry's secret key, a proxy and a key named `value` in a
file of a `.cargo` folder SHALL reach a model masked. A masked value SHALL keep its lines.

#### Scenario: A registry token in a .cargo folder

- **WHEN** `.cargo/config.toml` or `.cargo/credentials.toml` gives a `token` or a `secret-key` as a quoted value
- **THEN** the value is masked for Performance, Security, Quality and Tech Stack
- **AND** so are the value of `CARGO_REGISTRY_TOKEN`, the value of a quoted name that spells `token` with an escape and
  a value with no closing quote
- **AND** a crate with the name `token` keeps its version in `Cargo.toml`

#### Scenario: A token in a table of the env settings

- **WHEN** `.cargo/config.toml` holds a token under the key `value` in the table `[env.CARGO_REGISTRY_TOKEN]`
- **THEN** the token is masked for Performance, Security, Quality and Tech Stack
- **AND** so is the text under `value` in every other table of the env settings

#### Scenario: A proxy in a .cargo folder

- **WHEN** `.cargo/config.toml` gives `proxy = "user:password@proxy.acme.example:8080"`, which has no scheme
- **THEN** the value is masked for Performance, Security, Quality and Tech Stack

### Requirement: Maven and Gradle build output and generated sources are not ordinary source

Every kind SHALL exclude Maven and Gradle build output, the Gradle cache folder and generated source folders by path
alone: `build`, `target`, `out`, `.gradle`, `generated-sources` and `generated-test-sources`. `gradle.lockfile` SHALL
be excluded from ordinary source. Tech Stack SHALL admit `gradle.lockfile`, `gradle.properties` and the version
catalog only as bounded dependency metadata beside a selected build file.

#### Scenario: Build output

- **WHEN** a Java file is under `target/classes`, `build/generated` or `out/production`
- **THEN** it is not inspectable for any kind

#### Scenario: The Gradle cache folder

- **WHEN** a file is under a `.gradle` folder at any depth
- **THEN** it is not inspectable for any kind

#### Scenario: Generated sources

- **WHEN** an annotation processor writes `OrderMapperImpl.java` under `target/generated-sources/annotations/` or
  under a `generated-sources` folder outside the build output
- **THEN** the file is not inspectable for any kind

#### Scenario: The Gradle lock

- **WHEN** a selection holds `build.gradle.kts`, `gradle.lockfile`, `gradle.properties` and
  `gradle/libs.versions.toml`
- **THEN** every kind excludes `gradle.lockfile` from ordinary source
- **AND** a Tech Stack read uses the lock, the properties and the catalog as metadata within the metadata size limit

### Requirement: Below a Java or Kotlin source root a folder is a package

Below `src/<set>/java/` or `src/<set>/kotlin/` a folder SHALL be read as a package and never as a category. No folder
rule SHALL exclude it, except the folder names of generated source and of Gradle's cache. File name rules SHALL apply
everywhere. The same rule SHALL apply wherever a path is classified: selection, reading order and the filter of stored
findings and package evidence.

#### Scenario: Ports and adapters

- **WHEN** a file is `src/main/java/com/acme/adapter/out/persistence/OrderJpaAdapter.java` or
  `src/main/kotlin/com/acme/port/out/OrderPort.kt`
- **THEN** it is inspectable for every kind

#### Scenario: A package named like build output

- **WHEN** a file is `src/main/java/com/acme/build/BuildPlan.java` or `src/main/java/com/acme/target/Target.java`
- **THEN** it is inspectable for every kind
- **AND** `build/classes/com/acme/BuildPlan.class` beside the source root is still excluded

#### Scenario: A package named like a support folder

- **WHEN** a file is `src/main/java/com/example/demo/DemoApplication.java` or
  `src/main/java/com/acme/vendor/VendorService.java`
- **THEN** it is inspectable and reads in the ordinary reading order, not as an example or a vendored file

#### Scenario: A generated package

- **WHEN** a file is `src/main/java/com/acme/generated/OrderProto.java`
- **THEN** it is not inspectable, because the folder name `generated` still applies
- **AND** the same holds for `__generated__`, `generated-sources`, `generated-test-sources` and `.gradle` below a source
  root

#### Scenario: A layout with no source root

- **WHEN** a file is `src/com/acme/out/Writer.java`, with no `java` or `kotlin` folder below a source set
- **THEN** today's folder rules apply and the file is excluded

#### Scenario: A stored finding below a source root

- **WHEN** a stored finding or package change cites `src/main/java/com/acme/adapter/out/OrderClient.java`
- **THEN** every read of stored findings keeps it

### Requirement: Java and Kotlin tests follow the per-kind test rule

A Java or Kotlin file SHALL follow the test rule of each kind if it sits in a test source set or has a test name. A
test source set is `src/test`, `src/androidTest`, `src/testFixtures` or another folder directly below `src` whose
name ends in `Test`. A test name is a base name that ends in `Test`, `Tests` or `TestCase`, or in `IT` or `ITCase` after
a lowercase letter or a digit. A package named `test` below a main source root SHALL NOT be a test folder.

#### Scenario: Test source sets

- **WHEN** files sit under `src/test/java`, `src/androidTest/kotlin`, `src/integrationTest/java` and
  `src/testFixtures/kotlin`
- **THEN** Performance and Tech Stack omit them, while Quality and the Security secret scan can inspect them

#### Scenario: A test by its name

- **WHEN** a file under `src/main/java` is named `OrderServiceTest.java`, `OrderTests.kt` or `OrderIT.java`
- **THEN** it follows the same per-kind test rule

#### Scenario: Names that only look like tests

- **WHEN** files are named `Contest.java`, `KIT.java` and `Latest.kt`
- **THEN** none is a test

#### Scenario: A package named test

- **WHEN** a file is `src/main/java/com/acme/test/Probe.java`
- **THEN** it is production source for every kind

#### Scenario: Test dependencies

- **WHEN** a build file declares `testImplementation` dependencies or a `pom.xml` declares dependencies with the
  scope `test`
- **THEN** Tech Stack retains the build file and excludes test calls

### Requirement: A subject reads the Java and Kotlin files that hold its operations

A Performance or Security subject that reads part of a selection SHALL include a Java or Kotlin file that holds one of
its operations, even if no static check finds the operation. The files that limit a model call or run a worker SHALL
include Java, Kotlin and `.properties` files by the same path rule as other languages. Configuration SHALL include
`AndroidManifest.xml`. The names of Java and Kotlin operations SHALL NOT widen a subject for another language.

#### Scenario: An operation with no static check

- **WHEN** a Java class runs a method with `@Async`, another loads rows through an `EntityManager` field and a Kotlin
  file turns off host name checks with `hostnameVerifier`
- **THEN** Concurrency and jobs, Database queries and Cryptography read those files

#### Scenario: Limits in a file of their own

- **WHEN** `RetryConfig.java` limits the retries of a model call and `application.properties` sets `orders.queues=2`
- **THEN** AI guardrails reads the class and Worker reliability reads the settings file

#### Scenario: An Android manifest

- **WHEN** `AndroidManifest.xml` sets `android:debuggable="true"`
- **THEN** Configuration reads it

#### Scenario: The same text in another language

- **WHEN** a TypeScript file calls a function named `launch`
- **THEN** no subject reads it for that name

#### Scenario: Ordinary collection code

- **WHEN** a service calls `messages.stream()` on a list, keeps rows in a `HashMap` and has no model call and no
  cryptography
- **THEN** AI guardrails and Cryptography have no file to read

### Requirement: Credential settings in Maven and Gradle files reach a model masked

For every Inspection kind, the password and token elements of a Maven settings file, the credentials of
`gradle.properties` and the secret-shaped values of a build script SHALL reach a model masked. A reference to an
environment variable or a property SHALL stay readable. A masked value SHALL keep its lines.

#### Scenario: A short password in Maven settings

- **WHEN** a file with a `<settings` element, under any name, holds `<password>kettle</password>` and a server header
  with a token
- **THEN** both values are masked for Performance, Security, Quality and Tech Stack
- **AND** `<password>${env.NEXUS_PASSWORD}</password>` stays as written

#### Scenario: Credentials in gradle.properties

- **WHEN** `gradle.properties` gives `nexusPassword`, `systemProp.https.proxyPassword` or `signing.password` a value
- **THEN** each value is masked for every Inspection kind
- **AND** `signing.keyId` and `org.gradle.parallel` keep their values

#### Scenario: A package with the name token

- **WHEN** a version catalog declares the version of a package under the name `token`
- **THEN** the version stays readable

### Requirement: Composer and framework output is not ordinary source

Every kind SHALL exclude `vendor`, `bootstrap/cache`, `public/build`, `.env.local.php` and editor helper files by path
alone, `storage` only beside `artisan`, and `var/cache` and `auth.json` only beside `composer.json`. `composer.lock`
SHALL be excluded from ordinary source. Tech Stack SHALL admit it only as bounded dependency metadata beside a selected
`composer.json`.

#### Scenario: Installed packages and built assets

- **WHEN** a repository commits `vendor/laravel/framework/src/Illuminate/Support/Str.php`,
  `resources/views/vendor/mail/button.blade.php` and `public/build/assets/app.js`
- **THEN** none is inspectable for any kind

#### Scenario: Laravel's storage folder

- **WHEN** `apps/shop` holds `artisan` and `storage/framework/views/3f2a.php`, and `services/files` holds
  `storage/Bucket.php` and no `artisan`
- **THEN** the compiled view is not inspectable for any kind, and `Bucket.php` is

#### Scenario: Symfony's cache folder

- **WHEN** a folder with a `composer.json` holds `var/cache/prod/Container.php`, and a folder without one holds
  `var/cache/warmup.py`
- **THEN** the first file is not inspectable for any kind, and the second one is

#### Scenario: Symfony's environment file

- **WHEN** a repository commits `.env.local.php`, which holds the value of every environment variable
- **THEN** no kind reads it

#### Scenario: Editor helper files

- **WHEN** a repository commits `_ide_helper.php`, `_ide_helper_models.php` and `.phpstorm.meta.php`
- **THEN** none is inspectable for any kind

#### Scenario: Composer's credentials

- **WHEN** `auth.json` sits beside `composer.json`, and a translation file is `lang/de/auth.json`
- **THEN** no kind reads the first file and the second one stays inspectable

#### Scenario: The Composer lock

- **WHEN** a selection holds `composer.json` and `composer.lock`
- **THEN** every kind excludes the lock from ordinary source
- **AND** a Tech Stack read uses the lock as metadata within the metadata size limit

### Requirement: A committed PHP framework is not ordinary source

If a repository holds the files of WordPress, CodeIgniter 2 to 4, Yii 1, CakePHP 2 or Drupal beside code that the
framework does not ship, every kind SHALL exclude the folders that the framework ships. A repository that holds nothing
but what the framework ships SHALL be read whole. The report SHALL count the files that this rule leaves out.

#### Scenario: A WordPress site with its own theme

- **WHEN** a repository holds `wp-load.php`, `wp-admin`, `wp-includes` and `wp-content/themes/recipe-shop`
- **THEN** no kind reads the files of `wp-admin` and `wp-includes`, and every kind can read the theme

#### Scenario: WordPress itself

- **WHEN** a repository holds the core with `wp-content/plugins/akismet` and themes such as `twentytwentyfive` alone
- **THEN** `wp-admin` and `wp-includes` are inspectable

#### Scenario: A folder of the same name

- **WHEN** a repository holds a `wp-includes` folder and no `wp-load.php` beside it
- **THEN** the folder is inspectable

#### Scenario: An application beside its framework

- **WHEN** a repository holds CodeIgniter 3 with `system/core/CodeIgniter.php` and `system/libraries/Email.php`, and the
  application's `application/controllers/Orders.php` and `system/shop/models/Order_model.php`
- **THEN** no kind reads the files of `system/core` and `system/libraries`
- **AND** every kind can read the application's two files

#### Scenario: The repository of a framework

- **WHEN** a repository holds CodeIgniter 3 and no controller but the `Welcome.php` that CodeIgniter ships
- **THEN** `system/core` and `system/libraries` are inspectable

### Requirement: A PHP namespace folder is no category

For a `.php` or `.phtml` file a folder whose name starts with a capital letter SHALL be read as a namespace and SHALL
match no folder rule, except the names of tests, generated code, fixtures and snapshots. File name rules SHALL apply
everywhere. The same rule SHALL apply wherever a path is classified: selection, reading order and the filter of stored
findings and package evidence.

#### Scenario: Namespaces named like a category

- **WHEN** files are `app/Evaluation/Score.php`, `src/Build/Plan.php`, `app/Models/Vendor/Contract.php` and
  `src/Example/Kernel.php`
- **THEN** each is inspectable and reads in the ordinary reading order

#### Scenario: A lower-case folder

- **WHEN** files are `build/tools.php`, `examples/basic.php` and `vendor/autoload.php`
- **THEN** today's folder rules apply and each is excluded

#### Scenario: Generated code and fixtures

- **WHEN** files are `app/Generated/OrderClient.php` and `tests/Fixtures/BrokenOrder.php`
- **THEN** neither is inspectable for any kind

#### Scenario: A test namespace

- **WHEN** a file is `src/Tests/OrderTotals.php`
- **THEN** it follows the per-kind test rule, because PHP projects keep their tests in such a namespace

#### Scenario: Another language

- **WHEN** a TypeScript file is `src/Build/plan.ts`
- **THEN** today's folder rules apply and the file is excluded

#### Scenario: A stored finding in a namespace folder

- **WHEN** a stored finding or package change cites `app/Evaluation/Score.php`
- **THEN** every read of stored findings keeps it

### Requirement: Drupal's PHP files are source

Every kind SHALL be able to read a `.module`, `.install`, `.theme`, `.profile`, `.engine` or `.inc` file that sits in or
below a folder with a `*.info.yml` file. Such a file SHALL be treated as a `.php` file in the list of languages, the
test rule and the check for an older read baseline. With no `*.info.yml` file above it SHALL stay out.

#### Scenario: A module with its hooks

- **WHEN** `modules/shop` holds `shop.info.yml`, `shop.module`, `shop.install` and `includes/shop.pages.inc`
- **THEN** the last three are inspectable and are read as PHP

#### Scenario: The same endings elsewhere

- **WHEN** a repository with no `*.info.yml` file holds `lib/tables.inc` and `drivers/net.module`
- **THEN** neither is inspectable

#### Scenario: A test module

- **WHEN** a file is `modules/shop/tests/modules/shop_test/shop_test.module`
- **THEN** it follows the per-kind test rule of PHP tests

### Requirement: PHP tests follow the per-kind test rule

A PHP file SHALL follow the test rule of each kind if it sits in a `test` or `tests` folder in any letter case, or if
its name ends in `Test`, `TestCase`, `Cest` or `Cept`. A class that is named `Test` alone SHALL be production source.
The rule SHALL cover no template and no file of another language. A seeder and a model factory SHALL be production
source.

#### Scenario: Test folders

- **WHEN** files are `tests/Feature/OrderTest.php`, `tests/Pest.php` and `Tests/Unit/TotalsTest.php`
- **THEN** Performance and Tech Stack omit them, while Quality and the Security secret scan can inspect them

#### Scenario: A test by its name

- **WHEN** a file is `src/Billing/InvoiceTest.php` or `src/Billing/InvoiceTestCase.php`
- **THEN** it follows the same per-kind test rule

#### Scenario: Names that only look like tests

- **WHEN** files are `app/Models/Contest.php`, `app/Models/Test.php`, `app/Latest.php` and
  `resources/views/orderTest.blade.php`
- **THEN** none is a test

#### Scenario: Seeders and factories

- **WHEN** files are `database/seeders/OrderSeeder.php` and `database/factories/OrderFactory.php`
- **THEN** each is inspectable for every kind that reads PHP

#### Scenario: Test dependencies

- **WHEN** `composer.json` lists `phpunit/phpunit` under `require-dev`
- **THEN** Tech Stack retains `composer.json` and excludes the calls of test files

### Requirement: A subject reads the PHP files that hold its operations

A Performance or Security subject that reads part of a selection SHALL include a PHP file that holds one of its
operations, even if no static check finds the operation. The files that limit a model call or run a worker SHALL
include PHP files by the same path rule as other languages. The names of PHP operations SHALL NOT widen a subject for
another language.

#### Scenario: An operation with no static check

- **WHEN** one PHP file calls `openssl_encrypt`, one calls `pcntl_async_signals` and one calls
  `session_set_cookie_params`
- **THEN** Cryptography, Worker reliability and Configuration read those files

#### Scenario: Limits in a file of their own

- **WHEN** `config/horizon.php` sets `maxProcesses` and `app/Support/RetryConfig.php` limits the retries of a model
  call
- **THEN** Worker reliability reads the first file and AI guardrails reads the second one

#### Scenario: The same text in another language

- **WHEN** a TypeScript file calls a function named `dispatch`
- **THEN** no subject reads it for that name

#### Scenario: Ordinary collection code

- **WHEN** a service calls `$items->all()` on a collection and `$chat->messages()` on a class of its own, and has no
  model call and no cryptography
- **THEN** AI guardrails and Cryptography have no file to read

### Requirement: PHP templates and pages are frontend code

Frontend rendering and bundle SHALL include a `.blade.php`, `.twig` or `.phtml` template by its ending alone. It SHALL
include a `.php` file only if the file prints HTML between its blocks of PHP or uses a library that draws screens. The
name of a `.php` file's folder SHALL NOT be enough. Mail templates, error pages and the frontend files of a new Laravel
project SHALL count only beside other frontend code.

#### Scenario: A Laravel application with Blade screens

- **WHEN** a repository holds controllers, models and `resources/views/orders/index.blade.php`
- **THEN** Frontend rendering and bundle reads the template and gets a grade
- **AND** it leaves out a controller that renders no template

#### Scenario: A WordPress theme

- **WHEN** a theme's `single.php` closes its PHP block and prints HTML, and its `functions.php` holds PHP alone
- **THEN** Frontend rendering and bundle reads `single.php` and does not count `functions.php` as a screen

#### Scenario: A PHP API

- **WHEN** a repository holds a Symfony or Laravel API with a `Web` namespace and a `client` folder, and no template
  and no page
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: A Laravel API with the files of a new project

- **WHEN** an API holds `resources/css/app.css`, `resources/js/app.js`, `vite.config.js` and a `welcome.blade.php` that
  still links to `laracasts.com`, and no other screen
- **THEN** Frontend rendering and bundle is skipped and gets no grade
- **AND** a `welcome.blade.php` without that link counts as a screen

#### Scenario: Mail templates and error pages alone

- **WHEN** the only templates are `resources/views/emails/order.blade.php`, `resources/views/mail/invoice.blade.php`
  and `resources/views/errors/404.blade.php`
- **THEN** Frontend rendering and bundle is skipped and gets no grade
- **AND** beside `resources/views/orders/index.blade.php` it reads all four

#### Scenario: Screens in PHP classes

- **WHEN** a class extends Livewire's `Component` or declares a Filament resource
- **THEN** Frontend rendering and bundle reads it

### Requirement: Credential settings in Composer files reach a model masked

For every Inspection kind, every credential that a Composer file holds for a host SHALL reach a model masked: the user
name and the password of `http-basic`, the tokens of `bearer`, GitHub, GitLab, Bitbucket and Forgejo, the values of
`custom-headers`, `client-certificate` and a repository's `header` option, and a certificate's passphrase. A masked
value SHALL keep its lines.

#### Scenario: A company repository with a password

- **WHEN** a repository's `composer.json` declares a `composer` repository at `https://packages.acme.example/php` and an
  `http-basic` entry with a user name and a password for that host
- **THEN** both values are masked for Performance, Security, Quality and Tech Stack

#### Scenario: Tokens and headers

- **WHEN** `config` holds a `github-oauth` token, a `bearer` token and a `custom-headers` list, and a repository's
  options hold a `header` with an `Authorization` value
- **THEN** each value is masked for every Inspection kind
- **AND** a package name, a version and a namespace stay as written

#### Scenario: A file of credentials in another folder

- **WHEN** `ci/auth.json` holds an `http-basic` table and no `composer.json` is beside it
- **THEN** its user names and passwords are masked for every Inspection kind
- **AND** the same holds for a file with any one of Composer's credential tables, such as `gitlab-oauth` alone

#### Scenario: A credential that a mask could miss

- **WHEN** an entry holds an empty user name before its password, a table is never closed, or a script runs
  `composer config http-basic.packages.acme.example ci kettle99` or writes a table into `COMPOSER_AUTH`
- **THEN** the credential is masked for every Inspection kind
- **AND** the rest of such a script is hidden with it

### Requirement: Credential settings in .NET, Yarn and Bun files reach a model masked

For every Inspection kind, the passwords and API keys of a `nuget.config` and the tokens of `.yarnrc.yml` and
`bunfig.toml` SHALL reach a model masked. So SHALL a password and a key in a command, a property, an attribute or a
variable of a .NET build file. A reference to an environment variable SHALL stay readable. A masked value SHALL keep its
lines.

#### Scenario: A NuGet source with a password

- **WHEN** a `nuget.config` holds `<add key="ClearTextPassword" value="kettle" />` and an `apikeys` section
- **THEN** both values are masked for Performance, Security, Quality and Tech Stack
- **AND** `value="%NUGET_TOKEN%"` stays as written
- **AND** the placeholder `your-password-here` stays too, and `Example-kettle9` is masked, because it has a digit

#### Scenario: A key in a command of a project file

- **WHEN** a `.csproj` runs `dotnet nuget push app.nupkg -k k3y-4f9a2c` or `nuget setapikey k3y-4f9a2c` in an `Exec`, or
  gives it `EnvironmentVariables="FEED_TOKEN=k3y-4f9a2c"`
- **THEN** the key is masked for every Inspection kind
- **AND** `-k $(NuGetApiKey)` stays as written

#### Scenario: Tokens of npm clients

- **WHEN** `.yarnrc.yml` sets `npmAuthToken` and `bunfig.toml` sets a registry's `token` or `password`
- **THEN** each value is masked for every Inspection kind
- **AND** `npmAuthToken: "${NPM_TOKEN}"` stays as written

### Requirement: A confirmed estimate is not read again

An estimate that a person asked for SHALL be stored for 15 minutes for that person, commit, baseline, selection, payer,
and model. A start that confirms the estimate SHALL use the stored one and SHALL NOT read the repository's source again
for it. A start whose person, commit, baseline, selection, payer, or model differs SHALL get an estimate of its own.

#### Scenario: A start inside the 15 minutes

- **WHEN** a person confirms an estimate ten minutes after they asked for it and the commit has not changed
- **THEN** the Inspection starts from the stored estimate and no second preview runs

#### Scenario: A push between the estimate and the start

- **WHEN** the default branch moves after a person's estimate
- **THEN** the stored estimate does not match the start, and the start estimates the read of the new commit

#### Scenario: A saved model invalidates quotes
- **WHEN** an owner changes the model with stored next and full estimates
- **THEN** retire both estimates, refuse old confirmations and prevent a late preview from restoring either price

### Requirement: Each Inspection Repository stores its next check

Each Inspection Repository SHALL store the time the sweep next checks it, and the sweep SHALL read only the repositories
whose time has passed or is not set. A check SHALL store the next time from the repository's schedule. A push, a saved
schedule, a change of the owner's plan or role, an unpause, and a failed Inspection SHALL make the repository due at the
next sweep. A check that finds its repository changed since it was read SHALL leave the newer time in place.

#### Scenario: A repository that is not due is not read

- **GIVEN** an Inspection Repository whose next check is tomorrow
- **WHEN** a sweep runs
- **THEN** the sweep reads neither the repository's row nor its commit

#### Scenario: A push brings the check forward

- **GIVEN** an Inspection Repository whose next check is tomorrow
- **WHEN** GitHub sends a push to its default branch
- **THEN** the next sweep checks it

#### Scenario: A push during a check is kept

- **WHEN** a push arrives while a sweep checks the same Inspection Repository
- **THEN** the check's own next time does not replace the push's, and the next sweep checks the repository again

### Requirement: A paused schedule starts no scheduled Inspection

An inspection Topic whose schedule is paused, one whose `schedule_paused_at` is set, SHALL start no scheduled
Inspection and no retry while it stays paused, whatever its kind's frequency. Its Inspect button SHALL still start one,
and turning the pause off SHALL let the next scheduled moment start as before.

#### Scenario: A paused monthly inspection Topic

- **GIVEN** a monthly inspection Topic scheduled on the first Monday at 09:00 whose owner paused its schedule
- **WHEN** the sweep reaches the first Monday at 09:00
- **THEN** no Inspection starts, and Carl's Calendar shows no upcoming Inspection for it

### Requirement: The inspection schedule field offers five weeks and shows the Topic's time zone

The inspection schedule field, in the new inspection dialog and in the edit form, SHALL offer the first, second,
third, fourth and last week of a month. It SHALL show the Topic's time zone by the rules the Topic's schedule fields
follow, and a save that changes the schedule SHALL store the time zone of the browser or the device that saved it.

#### Scenario: The fourth week

- **WHEN** an owner saves the fourth Wednesday at 9:00 AM
- **THEN** December 2026's scheduled Inspection is on Wednesday December 23, and not on December 30

#### Scenario: A new inspection Topic from Los Angeles

- **WHEN** an owner whose browser is in `America/Los_Angeles` creates an inspection Topic with the default schedule
- **THEN** the Topic holds the first Monday at 09:00 in `America/Los_Angeles`, and its Clipboard card reads "Monthly
  on the first Monday at 9:00 AM PT"

#### Scenario: An inspection Topic that existed before

- **WHEN** a user in `America/Los_Angeles` opens the page of an inspection Topic created before time zones were stored,
  scheduled on the first Monday at 17:00 in `UTC`, in December
- **THEN** its Clipboard card reads "Monthly on the first Monday at 9:00 AM PT", and its Inspections start when they
  did

### Requirement: Installed clients keep working when readers expand

Preview and workspace responses SHALL remain readable by installed clients. A model that an older client does not recognize SHALL never be relabeled as a different reader. Current clients must receive the actual selection and server default.

#### Scenario: A Topic uses a newly released model

- **WHEN** a client frozen on the original four choices reads the Topic’s workspaces
- **THEN** its existing response fields stay within the released contract and saving workspace changes preserves the selected reader
- **AND** a current client prices that reader using the server default for the script

#### Scenario: An older client previews a known model

- **WHEN** the client omits the choice or names any of the original model values
- **THEN** resolve the eligible choice on the server and validate the confirmed price before dispatch

### Requirement: Every inspection Topic's frequency is Monthly, Weekly or On push

The frequency select of an inspection Topic's edit form and of the schedule card SHALL list Monthly, then Weekly if the
owner's plan runs the kind weekly or on a push, then On push for every kind if the owner is on Enterprise Scale or is an
admin and the GitHub App is installed for the repository. With On push picked the field SHALL hide its week, day and
time selects. The new inspection dialog SHALL offer Monthly and Weekly alone.

#### Scenario: A Tech Stack Topic switches to On push

- **GIVEN** a weekly Tech Stack Topic on Enterprise Scale whose repository has the GitHub App
- **WHEN** its owner picks On push in the edit form and saves
- **THEN** the repository's scheduled frequency is `push`, the next push to the default branch starts an Inspection,
  and no weekly slot shows on the calendar

#### Scenario: No GitHub App

- **GIVEN** a Topic whose repository was added by its public url
- **WHEN** an editor opens its frequency select
- **THEN** it lists Monthly and Weekly and no On push

#### Scenario: A plan below Enterprise Scale

- **GIVEN** a Tech Stack Topic on Enterprise Growth whose repository has the GitHub App
- **WHEN** an editor opens its frequency select
- **THEN** it lists Monthly and Weekly and no On push

#### Scenario: An admin tests On push

- **GIVEN** a Tech Stack Topic on Premium owned by an admin, whose repository has the GitHub App
- **WHEN** the admin opens its frequency select
- **THEN** it lists Monthly, Weekly and On push

### Requirement: A saved frequency falls back to what the plan and the GitHub App allow

A save SHALL store the choice as the repository's scheduled frequency: `monthly`, `weekly` or `push`. A saved Weekly
SHALL run monthly while the owner's plan allows no weekly schedule. A saved On push SHALL run at the weekly or monthly
schedule the plan allows while the GitHub App is not installed, or while its owner is neither on Enterprise Scale nor an
admin. A request to save On push for such an owner SHALL save the weekly or monthly choice instead.

#### Scenario: A saved push loses the GitHub App

- **GIVEN** a Tech Stack Topic saved On push whose public repository moves outside the installation
- **THEN** it runs on the weekly or monthly schedule the owner’s current plan allows until the owner reconnects

### Requirement: A push starts at most one Inspection a Topic a day

A push to an inspection Topic's default branch SHALL start its Inspection after the quiet period and the deadline the
push window sets, and no sooner than a day after the Topic's last Inspection a push started.

#### Scenario: Two pushes in one afternoon

- **GIVEN** an On push Topic whose push Inspection started at 1:00 PM
- **WHEN** another commit is pushed at 3:00 PM
- **THEN** the next Inspection starts no sooner than 1:00 PM the next day

### Requirement: .NET build output and generated files are not ordinary source

Every kind SHALL exclude `*.Designer.cs`, `*.g.cs`, `*.g.i.cs` and `*.generated.cs` in any letter case, a migration's
model snapshot, a `.cs` file below `bin/` or `obj/`, and every file below a `bin/` or `obj/` folder beside a .NET
project file. `packages.lock.json` SHALL be excluded from ordinary source. Tech Stack SHALL admit it, `packages.config`
and `global.json` as bounded metadata beside a selected project.

#### Scenario: Build output

- **WHEN** a repository commits `src/Api/obj/project.assets.json` and `src/Api/bin/Release/appsettings.json` beside
  `src/Api/Api.csproj`
- **THEN** neither is inspectable for any kind

#### Scenario: A bin folder of scripts

- **WHEN** a repository holds `bin/deploy.sh` and `bin/release.ts` with no .NET project file beside the folder
- **THEN** both are inspectable

#### Scenario: Generated code

- **WHEN** files are named `Resources.Designer.cs`, `Form1.designer.cs`, `Visit.g.cs`, `App.g.i.cs`,
  `Client.Generated.cs` and `ClinicContextModelSnapshot.cs`
- **THEN** none is inspectable
- **AND** a hand-written migration, a file named `ModelSnapshot.cs` and `src/Cars/CarModelSnapshot.cs` are

#### Scenario: Project files and markup

- **WHEN** a repository holds a `.csproj`, `Directory.Build.props`, a `.targets` file, a `.sln`, a `.slnx`,
  `nuget.config`, `web.config`, a `.cshtml`, a `.razor`, an `.aspx`, a `.xaml` and an `.axaml` file
- **THEN** Performance, Security and Quality can inspect each
- **AND** Tech Stack reads those that decide a project's packages

### Requirement: A designer file links the code that uses its classes and is never inspected

The source reader SHALL read a designer file beside the `.dbml`, `.edmx`, `.xsd`, `.aspx`, `.ascx` or `.master` file of
the same base name in any letter case, and only to link the code that uses its classes. No model SHALL read it, and no
map entry, finding, grade or price SHALL count it. It SHALL follow the rules of a C# file in its folder, with a limit of
1,000,000 bytes for one and 20,000,000 bytes for all. No other designer file SHALL be read.

#### Scenario: LINQ to SQL

- **GIVEN** `Shop.designer.cs` stands beside `Shop.dbml` and declares the data context and its tables
- **WHEN** a loop in `OrderReport.cs` reads one order of that context for each id
- **THEN** the loop is a candidate for a query in a loop
- **AND** the map has no entry for the designer file and no reference to it

#### Scenario: The older Entity Framework

- **WHEN** `Shop.Designer.cs` stands beside `Shop.edmx`
- **THEN** the reader links the code that uses its context and its entities

#### Scenario: A typed dataset

- **WHEN** `shop.designer.cs` stands beside `Shop.xsd`
- **THEN** the reader links the code that uses its table adapters

#### Scenario: A WebForms page

- **GIVEN** `Search.aspx.designer.cs` declares the label `Results` of `Search.aspx`
- **WHEN** `Search.aspx.cs` writes a text of the request into `Results.Text`
- **THEN** the line is a candidate for raw HTML

#### Scenario: Other designer files

- **WHEN** a repository holds `Form1.Designer.cs`, `Resources.Designer.cs` and the designer file of a migration
- **THEN** the source reader gets none of them

#### Scenario: A designer file that ends the reader

- **WHEN** the source reader ends each time it gets a designer file
- **THEN** every file of the selection is read together without it, and no file is recorded as unread

### Requirement: The sweep's own estimate leaves its job its memory

The scheduled sweep SHALL estimate one small selection at a time in its own process. The source reader SHALL get 45
seconds and 512 MiB for such a read. An estimate whose read passes a limit SHALL fall back to the default quote. The
rule SHALL hold for every language, and the inspections worker SHALL keep the source reader's own limits.

#### Scenario: Several small selections at once

- **WHEN** the sweep asks for three estimates of small selections at once
- **THEN** it takes the snapshot of the second only after it has read the source of the first

#### Scenario: The limits of the source reader

- **WHEN** the sweep and the inspections worker estimate the same read
- **THEN** both give the same quote
- **AND** the source reader gets 45 seconds and 512 MiB from the sweep, and its own limits from the worker

### Requirement: In a .NET path a capitalized folder is a namespace

In a .NET file's path a folder that starts with a capital letter SHALL be read as a namespace and not as a category. The
last part of its name SHALL still count if it names generated code, fixtures, mocks, snapshots, samples, examples or
demos, and a benchmark word in any part. Each language SHALL list its own exceptions. MSBuild settings below `build/`
SHALL be read. The rule SHALL apply to selection, reading order and the filter of stored findings and package evidence.

#### Scenario: Namespaces named like categories

- **WHEN** files sit in `src/Insurance/Coverage/`, `src/Orders/Vendor/`, `src/Catalog/Design/` and `src/Projects/Build/`
- **THEN** each is inspectable and reads in the ordinary reading order

#### Scenario: Folders that stay out

- **WHEN** files sit in `src/Api/Generated/`, `tests/Api/Fixtures/`, `Samples/Basic/`, `src/Clinic.Samples/` and
  `src/Clinic.Benchmarks.Core/`
- **THEN** none is inspectable

#### Scenario: Lower case

- **WHEN** a `.cs` file sits in `build/` or `samples/`
- **THEN** the folder rules of every language apply and the file is excluded

#### Scenario: Settings that projects share

- **WHEN** a repository holds `build/Common.props`, `build/Packages.targets` and `build/publish.ts`
- **THEN** the first two are inspectable and the script is not

#### Scenario: Another language

- **WHEN** a TypeScript file sits in `src/Coverage/`
- **THEN** the folder rules of every language apply to it

### Requirement: C# tests follow the per-kind test rule

A .NET file SHALL follow each kind's test rule if a folder above it is named as a test or its project file declares one,
with a test SDK or `IsTestProject`. Such a name is `Test` or `Tests`, or ends in `Test`, `Tests`, `Spec` or `Specs`
after a separator, a digit or a lower-case letter, a plural also after a capital letter. At most 64 project files SHALL
be read for this before the selection: those that no name settles, with a file named like a test class and no start file
of an app.

#### Scenario: A test project by its name

- **WHEN** files sit in `tests/Clinic.Api.Tests/` and `src/ClinicSpecs/`
- **THEN** Performance and Tech Stack omit them, while Quality and the Security secret scan can inspect them

#### Scenario: A test project by its content

- **WHEN** `src/Clinic.Checks/Clinic.Checks.csproj` references `Microsoft.NET.Test.Sdk` and holds `BookingTests.cs`
- **THEN** every file of that project follows the test rule, in the estimate and in the pinned read

#### Scenario: Names that only look like tests

- **WHEN** projects are named `Contest`, `Latest` and `Clinic.Testing.Tools` with no test SDK
- **THEN** none is a test project

#### Scenario: An app with its tests inside

- **WHEN** a web project with its own `Program.cs` references a test SDK and holds `VisitTests.cs`
- **THEN** its files count as production code, and its project file is not read before the selection

#### Scenario: More project files than the limit

- **WHEN** 65 projects hold a file named like a test class and no name settles any of them
- **THEN** the first 64 by path are read, the last one counts as production code, and the Inspection finishes

#### Scenario: Project files that cannot be read

- **WHEN** GitHub fails twice while the project files are read
- **THEN** the failure is reported, every project counts as production code, and the selection goes on

#### Scenario: Test packages

- **WHEN** a test project declares `xunit` and `Moq`
- **THEN** Tech Stack keeps the project file, excludes the test calls and sends no request for the two packages

### Requirement: A subject reads the C# files that hold its operations

A Performance or Security subject that reads part of a selection SHALL include a C# file that holds one of its
operations, even if no static check finds the operation. The files that limit a model call or run a worker SHALL include
C# files and `appsettings` files by the same path rule as other languages. The names of C# operations SHALL NOT widen a
subject for another language.

#### Scenario: An operation with no static check

- **WHEN** a C# class reads rows with a compiled query, another holds a `Channel` and a third one sets
  `ServerCertificateCustomValidationCallback`
- **THEN** Database queries, Concurrency and jobs and Cryptography read those files

#### Scenario: Limits in a file of their own

- **WHEN** `ResilienceOptions.cs` limits the retries of a model call and `appsettings.json` sets the worker count
- **THEN** AI guardrails reads the class and Worker reliability reads the settings file

#### Scenario: Ordinary code

- **WHEN** a service maps a list with `Select` and formats a date, with no query, model call or cryptography
- **THEN** none of those subjects has a file to read for it

### Requirement: Component selection agrees across reads

The shared selection policy SHALL admit Vue and Svelte source and its eligible resolver inputs, and exclude
`.nuxt/`, `.output/` and `.svelte-kit/` at any depth for every kind. The same rules SHALL govern measurement,
the quote, the pin, the source archive, rechecks and expanded paths. Each affected kind SHALL receive its next
file rules version without changing the size limit.

#### Scenario: Framework output inside a selected workspace

- **WHEN** a selected workspace has `app/Cart.vue`, `src/Cart.svelte`, a generated manifest and a route in
  each excluded directory
- **THEN** all four kinds admit the production components and exclude every generated path before counting bytes
- **AND** `output.svelte`, `.output-data/` and `my.nuxt/` do not match these folder rules

#### Scenario: Module selection

- **WHEN** a picked package has both components and ordinary scripts and an alias points into an unselected sibling
- **THEN** the eligible files contribute their original blob sizes once each
- **AND** the sibling's code never enters the read or a later expansion

#### Scenario: A preview predates the change

- **WHEN** an owner presents a confirmation for the earlier selection rules
- **THEN** it requires a new estimate before spend and an existing pinned selection remains intact

### Requirement: Component tests and stories follow the kind's test policy

Component tests, specs and stories SHALL count as test code, including companion scripts. Quality SHALL keep
these files behind production code. Security SHALL keep them for Secrets in code only. Performance and Tech
Stack SHALL omit their code. Tech Stack SHALL still keep eligible test-only package manifests, locks and
tool configuration.

#### Scenario: Companion files

- **WHEN** a workspace contains `Row.test.vue`, `Row.spec.svelte`, `Row.story.vue`, `Row.stories.svelte`,
  `Row.stories.ts`, `Row.svelte.test.js` and components under test or story folders
- **THEN** each path follows the same test policy during selection, prioritization and subject assignment
- **AND** `StoryCard.vue`, `src/history/Row.svelte` and `state.svelte.ts` remain production source

#### Scenario: A test-only package

- **WHEN** a test workspace has a dependency declaration, lockfile, test configuration and a story calling that package
- **THEN** Tech Stack receives the eligible metadata and no call site from the story

### Requirement: Components reach the subjects that inspect their operations

Each admitted component SHALL reach the relevant subject for its template and script operations. A missing
edge or incomplete scanner SHALL NOT remove a file from its eligible subject. A script that happens to be in
a framework project SHALL still be assessed by its operations.

#### Scenario: Components outside conventional frontend folders

- **WHEN** a component outside `pages/` renders a list, invokes a model client and calls a server handler
- **THEN** the component reaches frontend rendering and the applicable operation subjects
- **AND** a server utility with no page code receives no rendering work from its folder alone

#### Scenario: A component is the only source file

- **WHEN** a project contains a package manifest and a production Vue or Svelte component
- **THEN** its npm workspace qualifies for Tech Stack and its source is available to every applicable kind

### Requirement: Bundler and Rails output is not ordinary source

Every kind SHALL exclude `tmp`, `log`, `public/assets`, `public/packs` and `public/packs-test` beside the `Gemfile`,
`gems.rb` or gemspec of a project with Ruby code, and `vendor` and `coverage` wherever the folder is no namespace.
`Gemfile.lock` and `gems.locked` SHALL be excluded from ordinary source. Tech Stack SHALL admit them only as bounded
dependency metadata beside a selected `Gemfile` or `gems.rb`. A key file and `.bundle/config` SHALL never be read.

#### Scenario: Installed gems and built assets

- **WHEN** a Rails application commits `vendor/bundle/ruby/3.4.0/gems/rack-3.1.0/lib/rack.rb`,
  `public/assets/application-3f2a.js`, `public/packs/js/app.js`, `tmp/cache/bootsnap/load.rb`, `log/tasks.rb` and
  `coverage/index.html`
- **THEN** none is inspectable for any kind

#### Scenario: The same folders in another project

- **WHEN** a folder with no Gemfile and no gemspec, or with a Gemfile and no Ruby code, holds `log/writer.go` and
  `tmp/plan.py`
- **THEN** both stay inspectable

#### Scenario: Keys and Bundler's settings

- **WHEN** a repository commits `config/master.key`, `config/credentials/production.key`, `config/credentials.yml.enc`
  and `.bundle/config`
- **THEN** no kind reads any of them

#### Scenario: The lockfile

- **WHEN** a selection holds `Gemfile` and `Gemfile.lock`
- **THEN** every kind excludes the lock from ordinary source
- **AND** a Tech Stack read uses the lock as metadata within the metadata size limit

#### Scenario: The version matrix of a gem

- **WHEN** a gem keeps `gemfiles/rails_7.gemfile` and `gemfiles/rails_8.gemfile` with their locks
- **THEN** Tech Stack reads neither as a project

### Requirement: The database schema is evidence for Performance alone

Performance SHALL be able to read `db/schema.rb`, because it says which columns have an index. The reader SHALL take no
candidate from it. Security, Quality and Tech Stack SHALL exclude it and `db/structure.sql` as generated files.

#### Scenario: A lead about a missing index

- **WHEN** a Performance read reviews a query by `rentals.number`, and `db/schema.rb` holds no index for that column
- **THEN** the read can cite the table's lines in `db/schema.rb`

#### Scenario: Other kinds

- **WHEN** a Quality read selects a Rails application
- **THEN** `db/schema.rb` gets no lead for its length

### Requirement: A Ruby namespace folder is no category

For a Ruby file or template, a folder below `app/<folder>/` or `lib/` SHALL be read as a namespace and SHALL match no
folder rule, except the names of tests, generated code, fixtures and snapshots, and of vendored code below `lib/`. File
name rules SHALL apply everywhere. The same rule SHALL apply wherever a path is classified: selection, reading order and
the filter of stored findings and package evidence.

#### Scenario: Namespaces named like a category

- **WHEN** files are `app/models/ci/build/finish.rb`, `lib/fleet/target/plan.rb`, `app/services/examples/copy.rb`,
  `app/views/docs/show.html.erb` and `app/models/vendor/payout.rb`
- **THEN** each is inspectable and reads in the ordinary reading order

#### Scenario: Folders outside the application's code

- **WHEN** files are `build/tools.rb`, `examples/basic.rb`, `samples/config.rb` and `lib/vendor/tar.rb`
- **THEN** the folder rules of every language apply and each is excluded

#### Scenario: Another language

- **WHEN** a TypeScript file is `app/javascript/build/plan.ts`
- **THEN** the folder rules of every language apply and the file is excluded

### Requirement: Ruby tests follow the per-kind test rule

A Ruby file SHALL follow the test rule of each kind if it sits in a `spec`, `specs`, `test` or `tests` folder or in
Cucumber's `features/step_definitions` or `features/support`, or if its name ends in `_spec.rb` or `_test.rb`. A folder
named `features` alone SHALL be no test folder. Seeds SHALL be production source.

#### Scenario: Test folders

- **WHEN** files are `spec/models/rental_spec.rb`, `spec/factories/rentals.rb`, `test/system/rentals_test.rb` and
  `features/step_definitions/rental_steps.rb`
- **THEN** Performance and Tech Stack omit them, while Quality and the Security secret scan can inspect them

#### Scenario: A test by its name

- **WHEN** a file is `lib/fleet/price_test.rb` or `packs/fleet/price_spec.rb`
- **THEN** it follows the same per-kind test rule

#### Scenario: Names that only look like tests

- **WHEN** files are `app/models/contest.rb`, `app/models/test.rb`, `app/features/checkout.rb` and
  `lib/specification.rb`
- **THEN** none is a test

#### Scenario: Test dependencies

- **WHEN** a Gemfile lists `rspec-rails` in `group :test`
- **THEN** Tech Stack retains the Gemfile and excludes the uses in test files

### Requirement: A Gemfile of phone tools makes no Ruby project

A `Gemfile` without Ruby code below its root SHALL qualify no Ruby workspace and enable no Ruby folder rule. A `Rakefile` and files below `fastlane/` SHALL NOT count as that code. A phone-tools-only Gemfile SHALL contribute no gem changes. `Fastfile` SHALL stay excluded. Tech Stack SHALL admit `Podfile` and its lock as bounded dependency metadata independently of Ruby eligibility.

#### Scenario: An iPhone app
- **WHEN** a Swift repository holds a `Gemfile` with `cocoapods` and `fastlane`, a `Podfile` and `fastlane/Fastfile`
- **THEN** Tech Stack ignores the Ruby tooling, reads pod declarations as data and leaves the Fastfile out

#### Scenario: Phone tools beside a script
- **WHEN** the same repository also holds `scripts/release.rb`
- **THEN** the report holds no package change for `cocoapods` or `fastlane`

### Requirement: A subject reads the Ruby files that hold its operations

A Performance or Security subject that reads part of a selection SHALL include a Ruby file or template that holds one of
its operations, even if no static check finds the operation. The files that limit a model call or run a worker SHALL
include Ruby files by the same path rule as other languages. The names of Ruby operations SHALL NOT widen a subject for
another language.

#### Scenario: An operation with no static check

- **WHEN** one Ruby file calls `OpenSSL::Cipher.new`, one sets `verify_mode` to `OpenSSL::SSL::VERIFY_NONE`, one calls
  `params.permit!`, one calls `skip_forgery_protection` and one traps `TERM` for a worker
- **THEN** Cryptography, Configuration, Input handling, Access control and Worker reliability read those files

#### Scenario: Limits in a file of their own

- **WHEN** `config/sidekiq.yml` sets `:concurrency:`, `config/puma.rb` sets the threads and
  `app/support/retry_config.rb` limits the retries of a model call
- **THEN** Worker reliability reads the first two files and AI guardrails reads the third one

#### Scenario: The same text in another language

- **WHEN** a TypeScript file calls a function named `perform_async`
- **THEN** no subject reads it for that name

### Requirement: Ruby templates are frontend code

Frontend rendering and bundle SHALL include a template that prints HTML by its ending alone, and a Ruby file only if it
declares a component, a page of an admin panel or a page in its own text. Mail templates, text templates, error pages
and the frontend files of a new Rails project SHALL count only beside other frontend code.

#### Scenario: A Rails application with screens

- **WHEN** a repository holds controllers, models and `app/views/rentals/index.html.erb`
- **THEN** Frontend rendering and bundle reads the template and gets a grade

#### Scenario: A Rails API

- **WHEN** an API holds only `app/views/layouts/mailer.html.erb`, `app/views/rental_mailer/receipt.text.erb`,
  `app/views/rentals/index.json.jbuilder` and `public/404.html`
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: The files of a new Rails project

- **WHEN** the only screens are the `application.html.erb` layout, `app/javascript/controllers/hello_controller.js` and
  the PWA files as `rails new` writes them
- **THEN** Frontend rendering and bundle is skipped and gets no grade

#### Scenario: Components

- **WHEN** a class extends `ViewComponent::Base` or `Phlex::HTML`, and another file calls `ActiveAdmin.register`
- **THEN** Frontend rendering and bundle reads both

### Requirement: Swift selection agrees across the read
All kinds SHALL apply the same Swift exclusions and Git attributes in measurement, quotes, workspace picks, pinning, archives, expansion and stored evidence. They SHALL exclude generated Swift, build output, vendored sources, asset catalogs, storyboards and xib files. Test source SHALL be limited to Quality and the Security secret scan. Tech Stack SHALL keep test dependency declarations and applicable project metadata.

#### Scenario: Source and build products
- **WHEN** a selected module contains hand-written code alongside `.build/`, `DerivedData/`, `Pods/`, `Carthage/`, `SourcePackages/`, `*.generated.swift`, `*.xcassets/`, storyboards and xib files
- **THEN** only the hand-written source counts toward the source read, with the same paths and bytes at quote and pin

#### Scenario: A UI test has an ordinary filename
- **WHEN** a project has a UI test target with a custom directory, `Tests/`, `*Tests.swift`, and a helper shared with production
- **THEN** test-only code stays out of Performance, Tech Stack and ordinary Security subjects
- **AND** the shared helper remains production code and the test package declaration stays eligible for Tech Stack

### Requirement: Swift files reach applicable subjects
The reader SHALL admit relevant Swift app, library and server files to their subjects without requiring a static candidate. Uncertain membership or operations SHALL keep applicable files available and explain unresolved scope. A Swift-only signal SHALL NOT widen another language's scope.

#### Scenario: Server code under a client folder
- **WHEN** a server target sits under a folder named client beside a screen target
- **THEN** its handlers and supporting code remain available for applicable server subjects and screen files reach their own subjects

### Requirement: Swift settings stay private
All model inputs, stored model evidence, telemetry, film and public output SHALL exclude credentials. An unproved private package address SHALL stay inside the authorized repository boundary, even on a public host. Redaction SHALL precede note reuse and every fallback request.

#### Scenario: A token and a private package
- **WHEN** a package URL contains user information, a private path recurs in source, and secrets occur in project settings, plist, Podfile and xcconfig text
- **THEN** neither raw nor decoded values reach any external request, public artifact or log
- **AND** a change to the visible masked input invalidates only affected notes

#### Scenario: A setting cannot be decoded safely
- **WHEN** a binary plist or malformed credential setting defeats safe parsing
- **THEN** the reader withholds unsafe text, names the coverage gap and proceeds with the other files

### Requirement: An Inspection keeps its payer when its Topic changes hands

An Inspection and its podcast episode SHALL keep the person who paid for them when their Topic gets another owner. Work
on them that starts afterwards SHALL bill the owner that the Topic has at that time, a film or an image that is made or
repaired for an old episode included. An image or a repeated film that is at work during the change SHALL keep its
payer. The rule SHALL hold after a second takeover, and after any of these people closed their account.

#### Scenario: The next Inspection

- **WHEN** the new owner starts an Inspection after a takeover
- **THEN** its models, its podcast episode and its film bill the new owner, and the old owner's month stays the same

#### Scenario: A film for an old episode

- **WHEN** a film is made after the takeover for an episode from before
- **THEN** it bills the new owner and counts against their monthly limit

#### Scenario: Two takeovers and a closed account

- **GIVEN** an episode that the first owner paid for, and a Topic that was taken over twice
- **WHEN** the second owner closes their account and the episode's film is made again
- **THEN** it bills the third owner and not the first

#### Scenario: A price from before the takeover

- **WHEN** a start uses a price that was worked out for the old owner
- **THEN** the start is refused, and no Inspection is written

### Requirement: Whoever starts an Inspection pays for it

On the platform's models a manual Inspection SHALL bill the person who starts it, a full one included, with its podcast
episode and film. A scheduled one and one that a push starts SHALL bill the Topic's owner. On the owner's own key every
Inspection SHALL bill the owner, and only the owner may start a full one. No other person's key SHALL read the Topic's
code. The baseline, the file notes and the Journal SHALL stay with the Topic, whoever paid.

#### Scenario: A teammate starts a full Inspection

- **GIVEN** a Topic on the platform's models whose owner has no Budget left, and a teammate on an Enterprise plan who
  passes `inspection:start`
- **WHEN** the teammate confirms a full Inspection
- **THEN** it starts, its hold and its cost are the teammate's, and the owner's month doesn't change

#### Scenario: The owner's next Inspection stays small

- **GIVEN** a full Inspection that a teammate paid for
- **WHEN** one file changes and the owner starts the next Inspection
- **THEN** only that file, its neighbors and the architecture are read, and the owner pays for these requests alone

#### Scenario: A scheduled Inspection

- **WHEN** the sweep starts an Inspection after one that a teammate started
- **THEN** it bills the Topic's owner

#### Scenario: The owner's own key

- **GIVEN** a Topic whose owner's own key pays for the model calls
- **WHEN** a teammate opens the Inspect window
- **THEN** it offers the next Inspection on the owner's key and at the owner's cost
- **AND** a full one is refused, and the window says that only the owner can start it on their own key

#### Scenario: A teammate with a key of their own

- **WHEN** a teammate who uses an own key for their own Topics starts an Inspection of a Topic on the platform's models
- **THEN** it runs on the platform's models, bills the teammate's Budget and leaves that key unused

#### Scenario: An interrupted Inspection that somebody else paid for

- **WHEN** a teammate's Inspection goes on with one that was interrupted and that the owner paid for
- **THEN** the teammate pays only for the new steps

### Requirement: A start checks the plan and the Budget of the person who pays

A start SHALL check that inspections are switched on, that the plans of the Topic's owner and of the payer cover it,
that the repository isn't paused, that a manual start has something new to read, and that the payer's Budget covers the
estimate. The first failed check SHALL name the refusal. A passed `manualInspections` cutoff SHALL refuse no start.
Anybody but the owner SHALL confirm a price first. An estimate SHALL check the payer's plan before it reads the
repository.

#### Scenario: A teammate without an Enterprise plan

- **WHEN** a teammate on the free plan opens the Inspect window of a Topic on the platform's models
- **THEN** it says that an inspection needs Enterprise, and no estimate is worked out

#### Scenario: A plan that ends after the estimate

- **WHEN** the payer's plan ends between the estimate and the start
- **THEN** the start is refused, no row is written and nothing is charged

#### Scenario: A short Budget

- **WHEN** the payer's Budget can't cover the estimate
- **THEN** the start is refused as short with the missing amount, whatever the owner has left

#### Scenario: A start without a price

- **WHEN** a person who isn't the owner sends a start without a confirmed estimate
- **THEN** the start is refused and asks for a new estimate

### Requirement: The Inspect window offers the models and names who pays

On web and mobile the window SHALL show the AI model select left of its buttons, with the Topic's saved model chosen.
Another model SHALL show the estimating line and then its prices, and the choice between incremental and full SHALL
stay. The model SHALL count for that Inspection alone. Security SHALL offer Claude Opus 5.6 alone, and a Topic on its
owner's own key SHALL show no select. The window SHALL say whose money the Inspection costs, or how far its price is
over the person's Budget.

#### Scenario: Another model

- **WHEN** a person picks Fable in the window of a Topic that is saved on Opus, with the full Inspection chosen
- **THEN** the estimating line shows and then both prices on Fable, and the full Inspection stays chosen
- **AND** the Inspection runs on Fable while the saved model stays Opus

#### Scenario: A late price

- **WHEN** the price of an earlier choice arrives after a newer choice
- **THEN** the window ignores it

#### Scenario: An app without the select

- **WHEN** an app that names no model asks for an estimate and starts
- **THEN** both use the Topic's saved model

#### Scenario: A model outside the list

- **WHEN** a request names an unknown model, or another model than Opus for Security
- **THEN** it is refused and nothing starts

#### Scenario: The person who pays

- **WHEN** the window shows a price on the platform's models that the person's Budget covers
- **THEN** it reads "Your coffee fund pays for this inspection."
