# Proposal

## Why

In Evan’s December 26 Hono test, version-specific advice took Opus from zero to seven of seven planted problems with no false alarms on eleven controls and version traps. Two of eleven claims drawn from the migration guide were wrong when tested against Hono, so a citation alone cannot justify advice that an agent will act on.

## What Changes

- In New topic on web and mobile, turn the existing Inspection button into an Inspection and Skill dropdown for admins only. Keep the plain Inspection button for everyone else.
- Open the existing manual Topic form as New skill. Add Package and lock visibility to public. Admins can also set or clear Package when editing a public Scan Topic they may edit. The server checks access, npm identity and uniqueness with the save.
- Keep Scans, news, Journal, Podcast Episodes and films. Readers see Skill in the same places that distinguish Inspections.
- Use the existing Inspection route for Claude Opus 5.6. List each breaking change before generating its entry. Give rejected proposals and failed checks one repair each within the original budget. Generate structural explanations in code. Keep a count of unresolved lines in the existing admin table.
- Extract versioned, testable entries from the package’s own verified public evidence after a successful Scan. Backfill migration guides once and account for the work like the Journal. Keep source-supported major ranges open, show the newest tested version separately and recheck new releases without model calls.
- Propose one package folder at a time to the public MIT repository `carlnotes/skills`. A trusted repository job tests bounded bad and good programs against exact releases in isolation. Reserve structured checks for missing imports, removed exports and engines. CarlNotes never installs the package.
- Let GitHub auto-merge passing proposals under a required check. Reconcile failed revisions, admin retirements and default-branch contents on a schedule. Only confirmed entries reach readers.
- Give readers a source, range and install command on the public Topic page. Use the existing admin tables only for failed checks, waiting proposals with reasons and retiring entries.

## Capabilities

### New Capabilities

- `package-skills` defines eligible evidence, entries, checks, spend, backfill and permanent retirement.
- `skill-publication` defines the publisher’s authority, repository checks, auto-merge and commit-based publication.

### Modified Capabilities

- `topic-creation-chat` defines the role-aware chooser and preserves the existing form, Team and Carl paths.
- `topic-editing` defines the Package field, public create, reversible edit and server refusals.
- `admin-console` covers failed checks, publishing waits and entry retirement.
- `topic-publishing` keeps Skills public until cleared and withdraws deleted or cleared Skills.
- `injection-defense` keeps source and generated content out of instructions and execution policy.
- `feed-api` supports any subset of the three Topic kinds before counting and paging.
- `site-search` adds Skills to search, Filters and Topic and episode rows.
- `scan-calendar` separates Skills in filters and counts while retaining Scan scheduling.
- `mcp-server` adds the same kind to search.
- `topic-detail-page` presents installable advice without exposing candidates.
- `seo` serves the skill on its canonical Topic and dates public changes.
- `eval-harness` measures source eligibility, range accuracy, injection resistance and behavior against real releases, including nine Hono changes and two negative controls. Measure extraction separately and isolate each suite’s fingerprint.

## Impact

Extend the universal contracts, clients and shared components, the API, Drizzle schema, server settings, prompts, pipeline, workers, web, Expo and docs. A scheduled worker job carries the only writing credential and contacts GitHub only for due work. Evan bootstraps the second repository and its default-branch rules. Existing clients retain their wire formats. This proposal adds no registry beyond npm, programmatic Skill creation, incoming GitHub integration, paid plan or Inspection consumption. Static checks and framework rules stay intact.

### Component inventory

Reuse the existing components at each integration point. The list distinguishes the components we will compose or adapt from the screens whose patterns we follow. Keep all unchanged children of the existing form and page.

| Surface | Reuse |
| --- | --- |
| Choice | Both `NewTopicDialog` implementations, shared `TopicEditorChoice` and its `Frame`, `ChoiceRow`, `InspectionButton`, `FormButton` and `ChatButton` slots, web `TopicEditorChoiceDialog`, mobile `TopicEditorChoiceSheet`, `NewInspectionDialog`, `Button`, `InspectionIcon`, `ChevronDown` and the existing Lucide `Package` icon imported for Skills. Keep the `AddTopicButton` team picker. |
| Options | Follow `AddTopicButton` with web `Popover`, `PopoverTrigger`, `PopoverContent` and `MENU_OPTION_CLASS`. Use native `ChoiceSelect` with its `Select`, `SelectTrigger`, `SelectContent`, `SelectItem`, `ChoiceLabel`, `Icon` and `Text`. |
| Form | Keep `TopicDialogs`, web `PodcastEpisodeDialogs`, mobile `EditTopicDialog` and `PodcastEpisodeScreen`, and both `EditTopicModal` implementations. Reuse web `Dialog`, `DialogContent`, `DialogTitle`, `DialogFooter`, `FieldLabel` and `Input`, mobile `Sheet` and `SessionTextInput`. Keep `TopicVisibilityFields` on mobile and `VisibilitySelect` in both. Retain `TopicPromptComposer` on web, `PromptSourceUrls`, `TagPicker`, `TopicScheduleFields`, `ScheduleFields`, `TopicSharingFields`, `TopicSourceEditor`, `TopicAttachmentEditor`, `TopicImageEditor`, `PodcastSwitch` and existing Save and Cancel buttons wherever applicable. |
| Admin | Reuse `AdminPage`, `Accordion`, `AccordionSection`, `DataTable` and its Row, Cell, `TableCard`, `SortableHeader` and `TablePagination` just as `InspectionWeeksTable` does. Use `EmptyListCard`, `AnchorLink` and `Button`. Only the data and column definitions change. |
| Discovery | Reuse `Topic`, `TopicFeed`, `TopicCard`, `TopicByline`, `PodcastEpisodeCard`, `PodcastEpisodeRow`, web `SearchFilters`, `SearchResultKindFilter`, `SearchRowOption`, `SearchRowOptionContent`, native `SearchResults`, `SearchResultsList`, `LinkedSearchResultRow`, `SearchRowLine`, `SearchRowIcon`, `SearchRowDetails`, `TopicSearchResultDetails`, `PublishedResultDetails`, `TitleAndDetailsRow`, `SearchMcpView` and `SearchResultsTable`. |
| Calendar | Reuse `ScanCalendar`, `ScanCalendarFilterMenu`, `ScanCalendarScheduleCard`, `ScanCalendarEntry` and their existing filter and icon adapters. |
| Topic page | Keep web `TopicPage` with `HydrateSection` and mobile `TopicPageContent`. Reuse the `CollapsibleSection` frame used by `InspectionTopicSection`, `TopicInfoSection` rows, `AnchorLink`, `Button` and existing clipboard feedback. Retain `TopicVideoSection`, `PodcastEpisodePlayer`, `TopicScanButton`, `TopicLinkedFinding`, web `TopicFindings` and `TopicFindingsSection` in the ordinary feed. |

**One new component.** `SkillTopicSection` in core composes those existing section, row, link and copy elements once for both clients. It must keep confirmed entries and version ranges beside ordinary Findings. `InspectionTopicSection` fetches Inspection Findings and renders repository controls, so using its data path would replace the Scan feed. Pass existing adapters directly. Add no new primitive, picker, modal, field component, admin table component or platform-specific section.
