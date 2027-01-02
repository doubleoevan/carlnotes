# apps/docs/

The repository’s [runtime architecture](runtime-architecture.md), [development services](development-services.md), and [deployment](deployment.md), and [film worker](film-rendering.md) guides live beside the Starlight project. They document contributor and operator workflows.
`personal-sources-rollout.md` is the operator checklist for receiving flags, encryption, Resend Inbound setup,
controlled Gmail/newsletter checks, provider retention evidence, and rollback. It is outside the public docs tree.

The Starlight docs site on Astro, the `@carlnotes/docs` app. It builds to static files that the api serves at `/docs`
from `apps/docs/dist`, so it runs no process of its own, and nothing imports it.

- `astro.config.mjs` — the site. `base` is `/docs`, which every generated link and asset url includes while the build
  output is not nested under it, so `apps/api/index.ts` strips the prefix again to find a file. `site` is the
  production origin, for absolute canonical urls and the sitemap. Every page builds as `<slug>/index.html` with a
  trailing slash. The Markdown processor is Sätteri with three plugins, the first docs pages' paths redirect to
  `/docs/`, and the Starlight sidebar lists the sections in reading order: Start here names its three pages, and Topics,
  Inspections,
  Your topic feed, Teams, and Account fill from their folders, where a new page joins by being added to the folder and
  orders itself with `sidebar.order`.
  Inspections also names its first page, which keeps its address after `/docs/topics/`.
- `src/content/docs/` — the pages: `index.md`, `quickstart.md`, and `get-the-app.md` at the root, so their urls stay one
  segment, and `topics/`, `inspections/`, `feed/`, `teams/`, and `account/`. `get-the-app.md` is the page the App Store
  url in
  `@carlnotes/contracts/mobileApp` opens before `APP_STORE_ID` is set. `src/content.config.ts` loads them with
  Starlight's own loader and frontmatter schema. `apps/api/seo.ts` reads the same Markdown for the llms files, and `bun
  run docs:embed` (`apps/worker/docsSync.ts`) embeds the pages' sections into `docs_chunks` for chat, so a page edit is
  followed by the build and the embed; the deploy runs the embed as a job.
  `topics/personal-sources.md` covers reading, importing, and deleting personal items. `topics/email-carl.md` and `topics/send-ai-chats-to-carlnotes.md` show how to send emails and chats, with screenshots of the picker and reply templates.
  `topics/security-faq.md` answers the security questions linked from Trust and the Health Code Inspections guide.
  `topics/topic-widget.md` covers adding a topic widget to another site: the share option, the themes, the formats, and
  the site's Content Security Policy.
  `account/add-to-ai.md` is the MCP listing's documentation page: Claude, ChatGPT, and coding-agent setup, all
  tools and the phrases that reach them, account permissions, MCP views, limits, and disconnection. Preserve
  its URL and screenshots when updating it. `account/carls-calendar.md` covers the Scan Calendar, moving and
  skipping Scans, time zones, and the calendar feed, with screenshots of the week view, the schedule card, and the move
  dialog.
- `src/components/Footer.astro` — the footer override, which adds the copyright line under Starlight's own rows.
  `src/routeData.ts` — the route middleware that points the header logo at the app instead of the docs home.
  `src/topicTutorialVideoPlugin.ts` — the Sätteri plugin that fills a page's video marker with the video on making a
  topic, built from `TOPIC_TUTORIAL_VIDEO` in `@carlnotes/contracts/youtube`, the constant the app reads too.
  `src/externalLinkPlugin.ts` — the Sätteri plugin that opens a link to another site in a new tab and adds the launch
  icon. `src/languageLogoPlugin.ts` — the Sätteri plugin that draws a programming language's logo in a heading that
  names it. Astro keeps the rendered Markdown between builds, so after a change of a plugin build once with `bun run
  --cwd apps/docs astro build --force`.
- `src/assets/screenshots/` — the screenshots the docs pages reference by relative path, and the ones release notes
  reference by raw url (`release-notes.md`), with a README on taking them.
  `public/favicon.svg` is the site's icon.
- `design/` — design references outside the site: `homepage.html`, and `podcast/` with the player mockups and
  `cover-base.png`, the illustration `packages/pipeline/podcastCover.ts` draws the podcast covers over.
  Films use `coffee-break-hosts.jpeg` as the background for the steam rising above both mugs.
  `release-notes.md` is the convention for writing a release's notes, and `ai-scaffolding.md` covers agent setup, workflows and checks.
  `agent-routing.md` maps tasks to modules, files and project skills.
- Imports: `@carlnotes/contracts` only, plus Astro, Starlight, Sätteri, `simple-icons`, and the `hast` types for the
  video plugin, with `sharp` declared for Astro's image service at build. No other package or app.
- Dev: `bun run dev:docs`. Build: `bun run build:docs`, which writes `apps/docs/dist/`. Tests: the build, and
  `src/languageLogoPlugin.test.ts`, which fails if a language that the source reader parses has no section or no logo.

`topics/email-carl.md` explains direct email to the topic scan email mailbox, subject-directed filing, numbered approval
for mail without a subject Topic, written or fuzzy Topic names, same-thread confirmation, privacy, Plus/Premium
eligibility, and the shared daily limit. The old email-forwarding URL redirects here. Both email and MCP guides state
that chats and emails are encrypted and visible only to the sender.

[Telemetry coverage](telemetry-coverage.md) maps actions, jobs and workflows to events, errors, spans and metrics.

## Inspection reports

`topics/health-code-inspections.md` shows how an Inspection works, step by step with pictures, and how to start one.
`INSPECTIONS_EXPLAINER_LINK` in `@carlnotes/contracts/inspectionsExplainer` links it under the name of every Inspection,
every Skill and Open Source Releases. Each page in `inspections/` explains one thing: what each kind checks, the report
card, the issues and Fix Prompts, the languages, the costs, private repositories and a takeover. Keep them short, and
put a new fact on the page that a reader would look it up on. `telemetry-coverage.md` tracks the report transition
separately from media.

## Skill Topics

`src/content/docs/topics/skills.md` explains Skills to a developer who sees one for the first time: what a Skill is, how
an entry is tested, the install and update commands, how Inspections use Skills, and where the next ones come from.
The page about Inspections links it. `deployment.md` covers the separate publisher, its credentials, and how an admin
makes Open Source Releases and a Skill.
