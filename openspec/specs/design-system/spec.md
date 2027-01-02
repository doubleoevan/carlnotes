# design-system Specification

## Purpose
Keep the web, mobile app, emails and component browser consistent through shared Nightshift tokens and component contracts.

## Requirements

### Requirement: Every design token has one TypeScript source

`@carlnotes/nightshift` SHALL hold every CarlNotes design token in TypeScript: the Latte palette, the Dark roast
palette, the radius scale, the font families, the elevation, and the semantic names the web app's theme maps for shadcn
and for the app's own extras. A palette SHALL be keyed by mode, light and dark, and never by a CSS selector, so each
output writes its own selector.

#### Scenario: Generate the themes

- **WHEN** the design tokens change
- **THEN** `packages/nightshift/tokens.css` and the Uniwind theme `packages/nightshift/uniwind.css`
SHALL be written from that source by a script under `scripts/` and committed, and a test SHALL fail preflight if a
committed file differs from what the source writes. Both written files SHALL define the elevation as the `shadow-raised`
utility, which replaces the web's `shadow-lift`, and `apps/web/src/globals.css` SHALL not define it again. The web app's
computed custom properties and the computed shadow of a raised element SHALL be the same in light and dark before and
after the source moves into TypeScript.

#### Scenario: Use the theme in web components

- **WHEN** the web app consumes a Nightshift component
- **THEN** The web app SHALL import `@carlnotes/nightshift/tokens.css`,
`@carlnotes/nightshift/classNames`, the class merge, `@carlnotes/nightshift/coffeeMug`,
`@carlnotes/nightshift/oauthProviderIcons`, and the component contracts from any file as far as the package boundary
check goes. The component parity check SHALL hold a contract to its implementation at
`apps/web/src/components/primitives/<name>.tsx`, a test, or a story. The web app SHALL import every other Nightshift
TypeScript module only from a test, a story, `.storybook/`, or `src/nightshift/`. The package boundary check SHALL
enforce it, so no palette module reaches the browser bundle.

#### Scenario: A hand edit to tokens.css fails preflight

- **WHEN** a developer changes `--primary` in `packages/nightshift/tokens.css` without changing the source
- **THEN** the test fails naming `tokens.css` and telling the developer to run the token writer

#### Scenario: A token edit reaches the web app and Figma together

- **WHEN** a developer changes the Latte `primary` value in the source and runs the token writer
- **THEN** `tokens.css`, `uniwind.css`, and the light Figma file all change, and the test passes

#### Scenario: The move changes no computed value

- **WHEN** the web app's custom properties on the document element are read in light and in dark, before and after the
  move
- **THEN** every property has the same value

#### Scenario: A page that imports a palette module fails preflight

- **WHEN** a developer imports `@carlnotes/nightshift/colors` in `apps/web/src/pages/HomePage.tsx`
- **THEN** the package boundary check fails naming the file and the import

#### Scenario: A hand edit to the Uniwind theme fails preflight

- **WHEN** a developer changes a value in `packages/nightshift/uniwind.css` without changing the source
- **THEN** the test fails naming `uniwind.css` and telling the developer to run the token writer

#### Scenario: The raised shadow reads the same after it moves

- **WHEN** a primary button's computed `box-shadow` is read in light and in dark, before and after the elevation moves
  into Nightshift
- **THEN** both reads give the same two shadows

#### Scenario: A web implementation imports its contract

- **WHEN** `apps/web/src/components/primitives/button.tsx` imports `@carlnotes/nightshift/components/button`
- **THEN** the package boundary check passes, and the component parity check fails the same import from
  `apps/web/src/pages/HomePage.tsx`, naming the file and the web implementation to import instead

### Requirement: Every text token reads at the WCAG AA ratio on its surfaces

Every color token the web app sets text in SHALL read at 4.5:1 or more against each surface the app sets it on, in light
and in dark: the foreground, muted, link, destructive, and badge text on the page, a card, a popover, a subtable, the
muted fill, a hovered row, and a chat bubble, each foreground token on its own fill, secondary text on a card and a
popover, and the hero text on the hero band. A test in `packages/nightshift` SHALL check every pair from the TypeScript
source.

#### Scenario: Links in running text

- **WHEN** a link appears inside a sentence
- **THEN** A link inside a sentence SHALL show a cue besides its color at rest, since no link color reads at 4.5:1 on the
page and at 3:1 against the text around it, and a link that stands alone SHALL keep its underline for hover.

#### Scenario: A muted token under the ratio fails the test

- **WHEN** a developer lightens the Latte `mutedForeground` until it reads at 4.2:1 on the page
- **THEN** the test fails naming the light `mutedForeground` and `background` pair

#### Scenario: A link in a sentence shows without its color

- **WHEN** the persona credit renders in light or dark
- **THEN** each of its links is underlined at rest, and the accessibility check reports no link-in-text-block finding

### Requirement: The source names the type roles the web app renders

The source SHALL name each type role the web app uses, each with its font family, size, line height, weight, and the
Tailwind classes it maps to today, and SHALL name the system font stack the emails use, since web fonts do not load in
most email clients. A role's size and line height SHALL equal the values its Tailwind classes give, so naming a role
changes no page.

#### Scenario: A role matches its Tailwind size

- **WHEN** the test reads the section heading role and Tailwind's own theme
- **THEN** the role's size and line height equal the values its Tailwind classes give

### Requirement: The emails and the api's own pages read Nightshift's values

`packages/emails` SHALL declare `@carlnotes/nightshift` and take every color and font size in its templates from a
named token or type role, with no hex literal and no pixel font size written in a template. The api's unsubscribe page,
its blog pages, the share image, and the podcast cover SHALL take their colors from the same source. The web app's
theme-color values and `site.webmanifest`'s colors SHALL equal the hero tokens, which a test checks, so the browser
bundle includes no palette.

#### Scenario: Check email rendering

- **WHEN** an email color or size changes
- **THEN** The design SHALL list every email color and size with its value before and after, and every
email SHALL be rendered before and after the change.

#### Scenario: A literal color in a template fails the test

- **WHEN** a developer writes `color: "#7c4a1e"` in `packages/emails/auth-email.tsx`
- **THEN** the test fails naming the file and the literal

#### Scenario: An email renders the mapped values

- **WHEN** the topic scan email renders its preview props
- **THEN** every color in its HTML is a value the design's mapping lists for it

### Requirement: Figma reads the same tokens as the web app

The source SHALL write the colors, the radius scale, the elevation, and the type roles as Design Tokens Community Group
format 1.0 JSON, one file per mode, `packages/nightshift/figma/light.tokens.json` and
`packages/nightshift/figma/dark.tokens.json`, which Figma imports as variables. The elevation SHALL be a `shadow`
token. The token writer SHALL write them beside `tokens.css`, they SHALL be committed, and a test SHALL fail preflight
if a committed file differs from what the source writes.

#### Scenario: A stale Figma file fails preflight

- **WHEN** the source changes and `dark.tokens.json` is not rewritten
- **THEN** the test fails naming the file

### Requirement: The component browser shows the whole vocabulary

`apps/web` SHALL hold a Storybook on its TanStack React framework, a development dependency started by the root
`dev:storybook` script and built by `build:storybook`.

#### Scenario: Browse tokens and patterns

- **WHEN** a developer opens the component browser
- **THEN** It SHALL have a Tokens page with every color in both palettes and
the radius scale, and a Typography page with both font families and every type role, each read from the TypeScript
source, and an Inventory page listing every common component pattern, which SHALL mark each pattern that has a
component contract with its web and mobile implementations. Every component in `apps/web/src/components/primitives`,
`components/common`, `components/table`, and `components/layout` SHALL have a story with controls for its variants and
props, and a test SHALL fail if one has none. A pattern built only from `apps/web/src/lib/styleClasses.ts` classes SHALL
have a story composed from those classes as the app uses them.

#### Scenario: Run stories on both platforms

- **WHEN** a story loads on web or mobile
- **THEN** Every story SHALL load `globals.css` and have a light and
dark toggle. A story that needs a session or data SHALL get it from a decorator or a fixture, never from a change to the
component, and no story SHALL call the api or hold real user data. The accessibility addon SHALL check every story at
error level, and a finding SHALL be fixed in the component or listed in the design with the behavior a fix would
change. In `apps/web`, the package boundary check SHALL fail a file other than a `*.stories.tsx`, a file in
`.storybook/`, or a file in `src/nightshift/` that imports a `.stories` path or a `storybook` or `@storybook/*` module.
In `apps/mobile`, it SHALL fail a file other than a `*.stories.tsx`, a file in `.rnstorybook/`, or `app/storybook.tsx`
that imports a `.stories` path, a `.rnstorybook` path, or a `storybook` or `@storybook/*` module.

#### Scenario: A new primitive without a story fails the test

- **WHEN** a developer adds `apps/web/src/components/primitives/checkbox.tsx` without `checkbox.stories.tsx`
- **THEN** the test fails naming the file

#### Scenario: A story that reaches the api fails

- **WHEN** a story renders a component that fetches `/api/topics`
- **THEN** the request is rejected in the story and the story shows the error, instead of reaching a server

#### Scenario: A story imported by app code fails preflight

- **WHEN** a route imports a `.stories.tsx` file
- **THEN** the package boundary check fails naming the file

#### Scenario: A story renders in the dark palette

- **WHEN** a developer switches a story to dark
- **THEN** the story's root has the `dark` class and renders the Dark roast values

#### Scenario: A mobile screen that imports Storybook fails preflight

- **WHEN** `apps/mobile/app/settings.tsx` imports `@storybook/react-native`
- **THEN** the package boundary check fails naming the file and the import

#### Scenario: The Inventory page marks the contracts

- **WHEN** a developer opens the Inventory page
- **THEN** the Button and Badge rows name each as a contract with a web implementation and a mobile implementation

### Requirement: Coding agents read the catalog through Storybook's MCP server

The Storybook config SHALL turn on Storybook's MCP server and its components manifest, and the server SHALL be
registered at `http://localhost:6006/mcp` for Claude Code in `.mcp.json` and for OpenCode in `opencode.json` beside
`notion`, so a coding agent reads the catalog and reuses a Nightshift component instead of writing a new one.

#### Scenario: An agent lists the components

- **WHEN** `bun run dev:storybook` is running and an agent calls the server's component list
- **THEN** it returns the primitives and shared components with their stories

### Requirement: The footer links the component browser

The footer's link row SHALL be What CarlNotes Is, Releases, Source Code, and Nightshift Design System, which opens
`/nightshift/` in a new tab the way the docs link opens `/docs`, since the router does not own it. License, Privacy, and
Terms SHALL sit on their own row beneath it. Both rows SHALL wrap cleanly on a 375-pixel-wide phone.

#### Scenario: The link opens the component browser

- **WHEN** a visitor clicks Nightshift Design System in the footer
- **THEN** `/nightshift/` opens in a new tab and the current page stays

#### Scenario: The rows wrap on a phone

- **WHEN** the footer renders 375 pixels wide
- **THEN** no link breaks inside its label and no row scrolls sideways

### Requirement: The Uniwind theme gives native the same utilities as the web

The written Uniwind theme SHALL define every color name the web theme maps — the shadcn semantic names and the
CarlNotes extras — as a `--color-<name>` variable with each mode's resolved value, light and dark each in its own
`@variant` block under `:root` in `@layer theme`, so a utility like `bg-primary`, `text-muted-foreground`, or
`border-separator` names the same token on both platforms. Every variable SHALL be defined in both modes, since Uniwind
warns on a missing one.

#### Scenario: Generate native color and radius utilities

- **WHEN** the native theme is written
- **THEN** Every written color value SHALL be a form React Native reads, a hex or an rgba color, and the
token writer SHALL throw on any other form. The theme SHALL hold the radius scale as resolved pixel values in a
`@theme` block, since the per-theme blocks hold colors only. The theme SHALL be exported from the package's
`package.json` beside `tokens.css`.

#### Scenario: The same utility resolves on both platforms

- **WHEN** the web app renders `bg-primary` and the mobile app renders `bg-primary` in the same mode
- **THEN** both read the `primary` token's value for that mode from the Nightshift source

#### Scenario: Both modes define every variable

- **WHEN** the token writer writes the Uniwind theme
- **THEN** every mapped color name appears in the light block and in the dark block, and the tokens test holds the
  committed file to that output

#### Scenario: A color form React Native cannot read fails the write

- **WHEN** a mapped token's value is neither a six-digit hex nor an rgba color
- **THEN** the token writer throws naming the value, and no theme is written

### Requirement: Both apps draw the coffee mug and the sign-in providers' icons from one source

`@carlnotes/nightshift` SHALL hold the coffee mug in the CarlNotes logo in `coffeeMug.ts`: its view box, the cup and
handle paths, the strokes, the steam wisps, and the steam's motion. It SHALL hold the `md` breakpoint below which the
steam holds still in `breakpoints.ts`, the Google logo's colored paths and the Apple logo's path in
`oauthProviderIcons.ts`, and the CarlNotes name's type as the `logo` type role.

#### Scenario: Render a shared drawing

- **WHEN** either client renders a shared icon or the mug
- **THEN** The web app's and the mobile app's mug
and sign-in providers' icons SHALL draw from them, and a test SHALL fail if the web's steam keyframes or its phone and
reduced-motion still rules in `animations.css` differ from the shared motion.

#### Scenario: The web's steam follows the shared motion

- **WHEN** a developer changes the steam's period in `packages/nightshift/coffeeMug.ts` or the `md` breakpoint in
  `packages/nightshift/breakpoints.ts` without changing `apps/web/src/animations.css`
- **THEN** `coffeeMugSteam.test.ts` fails

#### Scenario: A web component imports a sign-in provider's icon

- **WHEN** `apps/web/src/components/session/OAuthProviderIcons.tsx` imports
  `@carlnotes/nightshift/oauthProviderIcons`
- **THEN** the package boundary check passes

### Requirement: Class names merge only through Nightshift's class merge

Every workspace SHALL merge class names through `cn` from `@carlnotes/nightshift/classNames`, the class merge that
knows the `shadow-raised` utility. Biome SHALL fail an import from `clsx`, `tailwind-merge`, or a package named `cn`
in every file except `packages/nightshift/classNames.ts`, with a message that names the Nightshift import.

#### Scenario: A direct tailwind-merge import fails

- **WHEN** a file in `apps/web` imports `twMerge` from `tailwind-merge`
- **THEN** `bunx biome check .` exits non-zero, naming the file and pointing to `@carlnotes/nightshift/classNames`

#### Scenario: The Nightshift class merge passes

- **WHEN** a file imports `cn` from `@carlnotes/nightshift/classNames`
- **THEN** Biome reports nothing for that import

#### Scenario: A shadcn component's cn package import fails

- **WHEN** the shadcn CLI writes a component that imports `cn` from the `cn` package
- **THEN** Biome fails the import until it moves to `@carlnotes/nightshift/classNames`

### Requirement: A page section's title is the section title role with its count at the far right

A page section on the web and in the mobile app SHALL show its title in the `sectionTitle` type role, the display
font at text-xl, at the left of its title row, and its count with its noun in small muted text at the far right. A
section whose count is zero SHALL show no count. A control beside a section's title SHALL sit after the count. A
count SHALL hide on a narrow screen under a title too long to leave it room.

#### Scenario: A section with rows counts them

- **WHEN** a user with three teams opens the Teams page
- **THEN** the section's title reads "Your teams" in the display font at text-xl, with "3 teams" at the far right

#### Scenario: An empty section shows no count

- **WHEN** a user who follows no Topic opens the Activity page
- **THEN** the "Topics you follow" title shows with no count beside it

#### Scenario: A long title hides its count on a phone

- **WHEN** a user opens a topic page with five Podcast Episodes on a phone
- **THEN** the "Coffee Break podcast episodes" title shows with no count, and a wide screen shows "5 episodes"

#### Scenario: The count sits before the section's button

- **WHEN** a member opens a team page whose team holds four notes
- **THEN** the "Team notes" title row reads "4 notes" and then the Add Note button

### Requirement: A card section's count sits beside its title where the cards do not fill the row

On the web, an open section of cards whose cards do not fill one row of its grid SHALL show its count right after its
title instead of at the far right: with one card where the grid has two columns or more, and with two cards where it
has three. A closed section, a section whose cards fill the row, and every section on a phone's single column, SHALL
keep the count at the far right.

#### Scenario: Apply the count rule across card rows

- **WHEN** the web renders a card row such as Coffee Break cinema
- **THEN** The rule SHALL hold for every web card row, the topic page's Coffee Break cinema
included, and SHALL come from the one Nightshift module that also holds the card grid's columns.

#### Scenario: One film on a wide screen

- **WHEN** a user opens the home on a wide screen with one film in Featured films
- **THEN** "1 film" sits right after the "Featured films" title, above the one card

#### Scenario: A closed section keeps the far right

- **WHEN** a user closes a section of one card on a wide screen
- **THEN** its count moves back to the far right of the title row

#### Scenario: Three cards fill the row

- **WHEN** a user opens the home on a wide screen with twelve topics in Featured topics
- **THEN** "12 topics" sits at the far right of the title row

#### Scenario: A phone keeps the far right

- **WHEN** a user opens the home on a phone with one film in Featured films
- **THEN** "1 film" sits at the far right of the title row

#### Scenario: Two films on the topic page

- **GIVEN** a Topic with two ready films
- **WHEN** a user opens its topic page on a desktop, where the card grid has three columns
- **THEN** "2 films" sits right after Coffee Break cinema's theme song credits, and on a tablet's two columns it sits
  at the far right

### Requirement: An empty list or table shows its line in a card

A page section whose list or table holds no row SHALL show its one muted line, or its call to action, inside the card
its rows would sit in, on the web and in the mobile app. The line SHALL never sit bare under the section's title. An
empty search SHALL show its lines in the same card.

#### Scenario: A Café with no public team

- **WHEN** a visitor opens the Café of a person who is on no public team
- **THEN** the All Teams section shows "No public teams." inside a card

#### Scenario: A call to action sits in the card too

- **WHEN** a user who is on no team opens the Teams page
- **THEN** the "Start a team." link and the line after it show inside a card

### Requirement: A row of buttons under the search bar holds one highlighted button

A page whose header is an avatar and a name, the team page and the Café, SHALL show its buttons in one row under the
search bar, on the web and in the mobile app. The page's own button SHALL sit at the row's left in the plain button
style, and the topic button at its right SHALL be the row's one highlighted button. A page with a titled header SHALL
keep its button at the right of its title's row.

#### Scenario: The left button is plain and the right one highlighted

- **WHEN** a leader opens their team's page
- **THEN** Add Member shows at the left in the plain style and Add Topic at the right in the highlighted style

#### Scenario: A titled page keeps its button beside its title

- **WHEN** a user opens the Teams page
- **THEN** New team shows at the right of the Teams title's row, and no row of buttons shows above it

### Requirement: A plain button at the left of a top row highlights its icon

The plain button at the left of a page's top row of buttons SHALL show its icon in the highlight color, with its label
and its border as every plain button has them, on the web and in the mobile app. The highlighted button at the row's
right SHALL keep its icon in its own text color.

#### Scenario: New team on the Café

- **WHEN** a user opens their own Café
- **THEN** the plus in New team shows in the highlight color, and the button stays plain

#### Scenario: The podcast page's Subscribe

- **WHEN** a user opens a Podcast Episode's page
- **THEN** the icon in Subscribe shows in the highlight color, as the icon in a Topic page's left button does

### Requirement: A top row's two buttons are one size with equal gaps above and below

The plain button and the highlighted button of a page's top row of buttons, and the button of a titled header row,
SHALL share one height, padding, label size and weight, icon size, and corner radius at every width, on the web and in
the mobile app, and differ in their fill alone. The gap above the row, from the search bar, SHALL equal the gap below
it, to the page's header. A button drawn shorter than 44px SHALL keep a touch target of at least 44px.

#### Scenario: Subscribe and New Topic on a phone

- **WHEN** a user opens a Podcast Episode's page at 390 pixels wide
- **THEN** Subscribe and New Topic are both 36px tall with the same label, icon size, and corner, and each takes a
  tap within an area 44px tall

#### Scenario: The gaps around the row match

- **WHEN** a user opens a topic page, a Podcast Episode's page, the Café, or a team page at 390 or 1280 pixels wide
- **THEN** the row of buttons sits 16px under the search bar and 16px over the page's header

#### Scenario: A titled page's button is the same size

- **WHEN** a user opens the Teams page
- **THEN** New team is as tall as New Topic on the Café, with the same label, icon size, and corner

### Requirement: A closed section of a stacked column shows a divider

On the topic page, a closed section of the two columns SHALL show a divider under it only below the width where the
columns sit side by side, where each section fills a row of its own, and the page's last section SHALL show none. The
mobile app's topic screen, whose sections always fill a row, SHALL show the divider under every closed section but
the last.

#### Scenario: A phone shows the divider under a closed column section

- **WHEN** a user closes Topic roast on a phone-width topic page
- **THEN** a divider shows under its title, as under a closed Topic findings

#### Scenario: Side by side columns show none

- **WHEN** a user closes Topic roast on a topic page wide enough for two columns
- **THEN** no divider shows under its title

#### Scenario: The last section shows none

- **WHEN** a user closes Tasting Notes on a phone-width topic page with no similar topics
- **THEN** no divider shows under its title

### Requirement: A details line sits under a page's byline and wraps between details

A details line SHALL be one shared component on the web and in the mobile app: small muted text directly under a
page's byline, with a middle dot between details. The line SHALL wrap between details and never inside one, and each
dot SHALL stay at the end of the detail before it. A count SHALL read singular at one, and a count of zero SHALL be
left out. A line with nothing left SHALL be absent.

#### Scenario: The line wraps between counts on a phone

- **WHEN** a topic page's seven counts do not fit one row at 390 pixels wide
- **THEN** the line continues on a second row, no count is split across rows, and no row starts with a middle dot

#### Scenario: A count of one reads singular

- **WHEN** a details line counts one film and two posts
- **THEN** it reads "1 film · 2 posts"

#### Scenario: A line with every count at zero is absent

- **WHEN** a topic with no findings, podcast episodes, comments, posts, notes, or similar topics opens
- **THEN** no details line shows under its byline

### Requirement: An image of a thing with its own page opens that page

On the web and in the mobile app, an image that shows a topic, a podcast episode, or a Topic Post SHALL open that
thing's page when pressed, through one shared image link. The image of the open page's own thing SHALL open nothing.
An image that is an upload or edit control, or a film's poster under its play button, SHALL keep what it opens.
Beside a title that opens the same page, the image's link SHALL add no tab stop and no second announcement.

#### Scenario: A row's thumbnail opens the row's page

- **WHEN** a user presses the thumbnail of a topic's row in the search results
- **THEN** the topic's page opens, as it does from the row's title, and the row's note stays closed

#### Scenario: A popup's image opens the page

- **WHEN** a user opens a topic's note from a Topics row and presses the note's full-width image
- **THEN** the topic's page opens, and a screen reader reads the image's link as "Open" with the topic's name

#### Scenario: The open page's own image opens nothing

- **WHEN** a user on a topic's page opens that topic's note, or a Topic Post's popup with that topic's row
- **THEN** the topic's image in the note and in the row is a plain image, and a press on it leaves the page as it is

#### Scenario: An editor's header image keeps its edit control

- **WHEN** a user who may edit a topic presses the header image on the topic's page
- **THEN** the Edit topic image dialog opens, and the page stays open

#### Scenario: The image beside a linked title adds no tab stop

- **WHEN** a user tabs through the search results
- **THEN** focus reaches each row's title once, and never the row's thumbnail

### Requirement: A page's loading state matches the page it becomes

On the web and in the mobile app, a page's loading state SHALL hold each main block where the loaded page draws it,
at the loaded page's size, and SHALL be laid out in the layout classes and components its loaded page uses. A block
whose height depends on data that the loading state cannot know SHALL take its most common case, never no height.

#### Scenario: A loading state holds the page's main blocks

- **WHEN** a page with a top row of buttons, a header, and sections loads
- **THEN** its loading state holds the row of buttons, the header's image or avatar, the title, the byline and the
  details line, each section's title, and the first card or table of each section, where the loaded page draws them

#### Scenario: The Account page's budget loads in place

- **WHEN** a user opens the Account page and the budget has not loaded yet
- **THEN** a placeholder holds the header row at the plan button's height, the budget's card has the loaded card's
  height, and the Settings title stays where it is when the budget arrives

#### Scenario: The Account page's loading card follows the budget's cutoffs

- **WHEN** an admin whose budget has no override opens their own Account page
- **THEN** the loading card holds no list of monthly budget cutoffs, as the loaded card shows none
- **AND** a user's loading card holds the list under the bar

#### Scenario: A loading section shows its title's row

- **WHEN** a profile, a team, the teams, or the activity loads
- **THEN** each loading section shows placeholders for its title and its count in the section's own title row, over a
  placeholder of its cards or its table in the card they sit in

#### Scenario: The news loads as rows

- **WHEN** the news card waits for a page of the news
- **THEN** it shows a full page of placeholder rows in the card, and the sections under the card stay under it

#### Scenario: A podcast episode's page loads with its film's section

- **WHEN** a podcast episode's page loads
- **THEN** its loading state shows the button row, the header in the loaded header's layout, the podcast's section
  with the player card, and the film's section with the film's card under it

#### Scenario: A topic's page loads with its film's section over its player

- **WHEN** a topic's page loads
- **THEN** its loading state shows both buttons of the button row, the header in the loaded header's layout with
  the byline, the reactions, and the details line, the film's section with the film's card, and the podcast's
  section with the player card and its podcast feed button under it
- **AND** the comment thread and the Topic Posts each show the card of a section with no row yet

#### Scenario: A signed-in reader's Similar topics arrive under the page

- **WHEN** a signed-in reader's topic page has loaded and its Similar topics arrive from their own read
- **THEN** no block above the Similar topics section moves, and the page shows nothing in the section's place until
  then, as the section is the last of its column

#### Scenario: A team's page loads its card sections and its tables

- **WHEN** a team's page loads
- **THEN** its loading state shows a section of cards for the topics, the films, the podcast episodes, and the Topic
  Posts, in the loaded page's order, over a section for the members' table, the topics' table, and the notes

### Requirement: The loading mug steams on phones

The loading mug and Carl's waiting mug SHALL allow the Nightshift steam animation even at phone widths.
Reduced motion SHALL keep the steam still in every use.

#### Scenario: Loading on a phone

- **WHEN** a person without reduced motion waits for a reply on a phone
- **THEN** the waiting mug steams and the header mug stays still

### Requirement: Mobile actions have separate touch targets

Chat message actions, code and note actions, room choices, Add Topic and mention suggestions SHALL provide
at least 44 by 44 points on iOS and 48 by 48 dp on Android. Adjacent targets SHALL have 8 units between
them on both axes, with matching padding on opposite sides. Copy and Share SHALL keep taps inside their bounds.

#### Scenario: A reader taps between actions

- **WHEN** a reader taps the gap between neighboring actions, including wrapped actions
- **THEN** neither action runs

#### Scenario: A reader filters a long list

- **WHEN** a reader opens Add Topic, types into the filter and scrolls with the keyboard open
- **THEN** matching Topics remain reachable and the reader can dismiss the keyboard and close the sheet

#### Scenario: A reader dismisses a sheet

- **WHEN** a reader swipes down on the handle or uses Android Back after closing the keyboard
- **THEN** the sheet closes and the previous screen stays open

### Requirement: A copy that the browser refuses shows its text

Every copy control on the web SHALL go through one helper. The copy SHALL start within the press, also if its text still
loads. If the browser refuses the clipboard, the helper SHALL copy through the page, also inside an open dialog. If the
browser refuses that too, a dialog SHALL show the whole text, selected, to copy by hand. The control SHALL read "Copied"
only after the browser took the text.

#### Scenario: Safari refuses the clipboard inside a dialog

- **GIVEN** an open dialog with a copy control, in a browser that refuses the clipboard
- **WHEN** the user presses Copy
- **THEN** the text is copied through the page, the focus returns to the control, and it reads "Copied"

#### Scenario: A browser refuses every copy

- **WHEN** the browser refuses the clipboard and the copy through the page
- **THEN** the dialog "That didn’t copy" shows the whole text, selected, above whatever is open
- **AND** closing it returns to what was open

#### Scenario: An invite link is created by the press

- **WHEN** a user presses Copy link for an invite that the server still creates
- **THEN** the copy starts within the press and takes the link once it is created
- **AND** nothing is copied if the server creates none

### Requirement: No style rule slows down every change of a page in Safari

No style sheet of the web SHALL place a pseudo-class for a child's place, such as `:last-child`, inside a `:has()` that
stands before a sibling combinator. Safari checks such a rule against the whole page after each change of it.

#### Scenario: A long Fix Prompt gets its colors

- **WHEN** Safari on a phone colors about 5,000 words of an export, one change of the page for each
- **THEN** no style rule adds a check of the whole page to these changes, and the export reacts to a press

#### Scenario: A new rule breaks this

- **WHEN** a style sheet of the web gets such a rule
- **THEN** a test fails and names the file and the selector
