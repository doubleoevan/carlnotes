# packages/nightshift/

`@carlnotes/nightshift`, Nightshift, the CarlNotes design system: the color tokens, the radius scale, the elevation,
the fonts, and the type roles in TypeScript, which the web app, the mobile app, the emails, and the api's own pages
read, and the component contracts both apps' implementations build on. `tokens.css`, `mcpViewTokens.css`,
`uniwind.css`, and the Figma files are written from the tokens.

- `colors.ts` — every color token with its Latte (light) value, its Dark roast (dark) value, and its description.
  `latte` and `darkRoast` are each mode's values by name. `colorModes` lists the modes, and `toColorChannels` reads a
  hex or an rgba value's channels and alpha.
- `radius.ts` — the base radius and each step's offset. `typography.ts` — the font families, the type roles with the
  Tailwind classes each maps to, and the email's system font stack. `sectionTitle` is every page section's title, with
  the section's count at the far right. `theme.ts` — the names the web theme maps,
  `toColorCssVariable`, a color token as its runtime `var(--<kebab>)`, so a style that reads it follows the theme toggle,
  `THEME_STORAGE_KEY`, and `DARK_CLASS_SCRIPT`, the script that the web app and the api's content pages run before
  first paint to set the dark class from the saved theme or the OS setting. It also exports the `ColorMode` type
  that the web app's `useColorMode` returns.
  Tailwind's inline `--color-` aliases are build inputs; library styles must read the runtime palette variables.
  `units.ts` converts rem to pixels at the browser's default 16-pixel rem: `toPixels` and `toRemAndPixels`, a label
  such as "0.625rem, 10px". `breakpoints.ts` — `MD_BREAKPOINT_REM`, Tailwind's `md` breakpoint, for code that reads
  a screen width outside a class.
- `elevation.ts` — the raised shadow, the one elevation, as its two shadows, and `toRaisedShadowUtilityCss`, the
  `shadow-raised` utility both stylesheets hold. Beside it, a card link's glow in each mode, the primary ring and halo
  that `--card-glow-shadow` holds in both stylesheets: `tokens.css` mixes the live primary color and `uniwind.css` holds
  the mixes resolved to hex. The web card shows it under the pointer, a focus, or a finger, and the mobile card shows it
  through `shadow-card-glow` while pressed. `classNames.ts` — `cn`, the class merge both
  apps build classes with: clsx inside a tailwind-merge taught that `shadow-raised` and `shadow-card-glow` are shadows.
  The package exports it by name as well as through the wildcard. The shadcn CLI resolves a `components.json` alias only
  through an exact export.
- `chartTheme.ts` — the Nightshift chart theme: `toChartTheme`, the ECharts theme the Dashboard charts draw with,
  `CHART_AXIS_LABEL_SIZE`, the axis label size both apps' charts share, and `toChartSeriesColors`, the series colors.
  The theme is a plain object built from the color tokens and the body font in each mode, and the series colors come
  from the color tokens.
- `iconAction.ts` — `ICON_ACTION_CLASS`, the padding of an icon-only action in a row of them, which sets neighbors
  8px apart with no gap.
- `noteText.ts` — `NOTE_TEXT_CLASS`, the display face with relaxed lines and wide letters of Carl's notes: the Brews
  News recap, a dashboard's AI summary, the Binder's field notes, and the new topic choice's line. Both stylesheets read
  the module as a Tailwind source.
- `field.ts` — `FIELD_CLASS`, the border and the fill of a field, a select, and an outline Button in both modes: the
  `input` color as the border and the same color at 30% as the fill. Both stylesheets read the module as a Tailwind
  source, and `contrast.test.ts` checks a value and a placeholder on the fill over a card and a popover.
- `cardGrid.ts` — `CARD_GRID_CLASS`, the web card grid of one, two, and three columns, and `toCountBesideTitleFrom`,
  the width from which a row of that many cards ends short of the far right, so a card section's count sits right
  after its title. The web stylesheet scans it. The mobile app's cards stack in one column, so it reads neither.
- `pagination.ts` — the card fill, border, muted label and current-page highlight used by both apps' numbered
  pagination and table footer controls. Both stylesheets scan it; native labels read its text classes separately.
- `components/` — the component contracts, one module per component both apps share. `topic-memories-list.ts` supplies
  the card, typography, insets, and skeleton metrics for the web, mobile, and MCP Journal. `rating-with-feedback.ts`
  supplies the shared feedback field and thumbs layout used in Findings and topic memories, including its skeleton.
  Other contracts include `button.ts`, `badge.ts`, and `expandable-row.ts`. `calendar.ts` holds the Calendar's shared
  props, its Day, Week and Month view names, the entry box's filled, outlined, dashed, locked and struck-through looks,
  the compact month's day cells, the 15-minute snap, and the entry's length and hour height both apps draw. The
  expandable row contract supplies shared content props and item/section classes; the section variant uses the existing
  muted `sectionLabel` type role without outer vertical padding. Core owns disclosure state and composition, and each
  app supplies semantic controls at `primitives/expandable-row.tsx`. A contract exports its variant names, and a Button
  its size names, as tuples with their unions, its defaults, its box classes for the container and its text classes for
  the label, built with class-variance-authority, its variant props type, the props both platforms share, such as
  Button's `variant`, `size`, `disabled`, and `asChild`, and `platforms`, the apps that keep an implementation, typed by
  `componentPlatforms.ts`. The box and text classes are only classes both the web and Uniwind on native draw.
  `buttonHeightsRem` is each Button size's height, which the mobile Button draws and grows to its touch target through a
  hit slop. Each app's implementation, at `src/components/primitives/<name>.tsx`, adds its platform's classes in records
  keyed by those unions, so a variant added or renamed here fails `tsc -b` in both apps until both implementations
  match. Event props stay with each implementation: `onClick` on the web and `onPress` on mobile. React Native text does
  not inherit its container's color, so the mobile implementation gives the text classes to the label through a context.
  `scripts/check-component-parity.ts` fails preflight if a contract is missing an implementation, an implementation
  imports no value from its contract or has no story, or an app file other than the implementation, a story, or a test
  imports a contract. The contracts keep the web's variant names, unused ones included. Renaming or removing a variant
  is a change of its own.
- `assets/` — the shared Carl and Vienna avatar PNGs, imported by both apps through `@carlnotes/nightshift/assets/`.
- `aiProviderIcons.ts` — the shared monochrome AI platform paths from Lobe Icons, pinned with its MIT attribution. Claude and Claude Code have distinct marks. Both apps use these paths in conversation links and Add to AI.
- `inspectionReadmeBadge.ts` draws the flat README badge and shares the overall score colors with both report cards.
- `coffeeCup.ts` — the chat launcher's shared white cup, saucer, and steam paths. Both apps render these paths.
- `inspectionIcon.ts` — the Health Code Inspection icon, code brackets around a plus, as Lucide paths on its 24 unit
  grid. Each app makes it a Lucide icon with `createLucideIcon`.
- `coffeeMug.ts` — the coffee mug in the CarlNotes logo: its view box, the cup and handle paths, the strokes, the
  three steam wisps, and the steam's motion. The steam holds still below the `md` breakpoint, as on a phone.
  `oauthProviderIcons.ts` — the sign-in providers' icons: the Google logo's colored paths and the Apple logo's path.
- `noteHtmlStyle.ts` — `NOTE_BODY_LEADING`, the shared relaxed line spacing, and `toNoteHtmlStyle`, the note body's
  style from a `NotePalette` of six color tokens (foreground, mutedForeground, muted, border, link, primary), which both apps pass to the note editor and its
  display component: `h1` at the pageTitle size, `h2` at sectionHeading, `h3` at bodyLarge, all bold and in the body
  family, the quote on the border color in muted text, code on the muted fill, links underlined in the link color, the
  24-pixel checkbox in primary, and the code block's radius at the `md` step. The web app passes CSS variables through
  `toColorCssVariable`. The mobile note screen resolves the active palette and scales native text through the editor's font-scaling support.
- `email.ts` — what an email inlines: the Latte palette, the font stack, and a role's size in pixels. Email clients
  do not reliably read CSS custom properties.
- `mcpViewTokensCss.ts` — a pure function that returns the text of `mcpViewTokens.css`, the tokens an MCP view reads
  from the host's css variables, each with a Nightshift fallback.
- `tokensCss.ts`, `uniwindCss.ts`, and `figmaTokens.ts` — pure functions that return the text of `tokens.css`, the text
  of `uniwind.css` (the mobile theme: each mode's resolved values and card glow in a `@variant` block, the radius steps
  in pixels, and the raised shadow's and card glow's utilities), and the Design Tokens Community Group 1.0 JSON for
  Figma, one file per mode, the raised shadow as a `shadow` token. `writtenFiles.ts` returns each written file's text by
  its path, for the writer and `tokens.test.ts`.
- Written files: `tokens.css`, which `apps/web/src/globals.css` imports, `mcpViewTokens.css`, which the MCP view entry
  imports, `uniwind.css`, which `apps/mobile/global.css` imports, and `figma/light.tokens.json` and
  `figma/dark.tokens.json`. Change the source, then run `bun run nightshift:write`
  (`scripts/write-nightshift-tokens.ts`), which writes all five. Never edit them by hand.
- Importers: `apps/web`, which reads the stylesheet, `cardGrid.ts`, `classNames.ts`, `field.ts`, `iconAction.ts`, `noteText.ts`, `pagination.ts`,
  `coffeeMug.ts`, `oauthProviderIcons.ts`, `aiProviderIcons.ts`, `inspectionIcon.ts`, `noteHtmlStyle.ts` and `theme.ts`'s `toColorCssVariable` for the note's style, and the
  contracts anywhere as far as the boundary check goes, each contract only from its implementation, a story, or a test
  by the parity check, and the rest of the TypeScript only from its tests, the stories, `.storybook/`, and
  `src/nightshift/`; `apps/mobile`, which reads `uniwind.css` and the TypeScript freely, each contract only from its
  implementation, a story, or a test; `packages/emails`; `apps/api`, for its own HTML pages and share images; and
  `scripts/`.
- Universal: no file writes, no DOM, and no runtime globals. The writer lives in `scripts/`.
- Tests: `tokens.test.ts` fails if a written file differs from the source or a type role differs from the Tailwind
  values its classes give. `contrast.test.ts` fails if a text token reads under the WCAG AA 4.5:1 ratio on any surface
  the web app sets it on, in either mode. `colors.test.ts` checks that `toColorChannels` reads a hex or an rgba value
  and throws an error for any other. `elevation.test.ts` checks the raised shadow's utility and the light card glow in
  both forms, `classNames.test.ts` the class merge, `noteHtmlStyle.test.ts` that the note's headings take the type
  roles' sizes in bold, its colors follow the palette, and its code block takes the medium radius, and
  `components/button.test.ts` that each Button size's box classes draw its height.
- Dependencies: `class-variance-authority`, `clsx`, and `tailwind-merge`, all pure, so the package stays universal.

`uniwindCss.ts` writes `--font-sans` and `--font-display` from `fontFamilies` alongside native theme tokens.
The mobile Text primitive defaults through `font-sans`; explicit display classes can therefore select Architects Daughter.


Entity icons use Lucide Coffee for Topics, Mic for Podcast Episodes, and Globe for Findings. The web search kind map, native search rows, Finding summaries, Podcast Episode pills, chapter tags, and podcast feed actions follow this convention. Media-type icons remain specific to files, video, or audio when describing a Source or attachment.
