// what each kind of Topic shows and what it can do.
// a new kind of Topic needs one new definition here and no rule of its own anywhere else
import { inspectionKinds, type maxTopicFindingsOptions, type TopicKind, topicKinds, type UnknownCase } from "./enums"
import { INSPECTION_KIND_NAMES } from "./inspectionKinds"
import { INSPECTION_LOG_TITLE } from "./inspections"
import { INSPECTIONS_EXPLAINER_LINK } from "./inspectionsExplainer"
import { BINDER_COPY, JOURNAL_COPY, type JournalCopy, NOTEBOOK_COPY } from "./journalCopy"
import type { PackageSkill } from "./packageSkills"
import { PODCAST_NAME } from "./podcastEpisodes"
import type { UpdateTopicPayload } from "./topicPayloads"
import { EMPTY_TOPIC_POSTS_TEXT, OPEN_MIC_TITLE } from "./topicPosts"
import type { TOPIC_FEED_KINDS } from "./topics"

// the name of the icon that marks a kind. each app draws its own icon for the name
export type TopicKindIcon = "coffee" | "inspection" | "cpuAi" | "rocket"

// the name that a save of the Topic uses for one of its settings
export type TopicSettingName = keyof UpdateTopicPayload | "isPodcastEnabled" | "isPodcastCommentsEnabled"

export type TopicKindDefinition = {
	// what a row calls the Topic and one of its Podcast Episodes, and the noun for the Topic in a sentence
	topicKindLabel: string
	podcastEpisodeLabel: string
	topicNoun: "topic" | "inspection"

	// the marks of the kind: its icon, the badge on an image, and the words before the name in a list of mixed kinds.
	// an ordinary Topic has no badge
	topicKindIcon: TopicKindIcon
	badgeLabel: string | null
	titlePrefix: string

	// the filter that a feed, the search and the calendar show for the kind, and the noun that the calendar counts
	topicFeedKind: (typeof TOPIC_FEED_KINDS)[number]
	filterLabel: string
	calendarFilterLabel: string
	calendarCountNoun: string

	// the texts of the button that starts a Scan or an Inspection, of its running state, and of a failed start or stop
	startButton: {
		startLabel: string
		startTooltip: string | null
		runningLabel: string
		stopLabel: string
		startFailedText: string
		stopFailedText: string
	}

	// the titles of the Topic page's sections and popups
	bylineLabel: string
	ownerLabel: string
	infoTitle: string
	settingsTitle: string
	findingLabels: { sectionTitle: string; popupHeading: string; noteTooltip: string }
	historyTitle: string
	journalCopy: JournalCopy
	notesTitle: string
	topicPostsTitle: string
	emptyTopicPostsText: string
	podcastName: string
	topicVideoTitle: string
	podcastEpisodeVideoTitle: string
	widgetTitle: string

	// the link right under the Topic's name to the page that explains the kind. null on an ordinary Topic
	explainerLink: { linkLabel: string; docsPath: string } | null

	// the edit action and the title of the form that it opens
	editActionLabel: string
	editFormTitle: string

	// the settings that no edit may change, because code sets them, and the text that refuses such an edit.
	// null on a kind whose settings are all open
	fixedSettings: { settingNames: readonly TopicSettingName[]; editRefusal: string } | null

	// how many Findings a new Topic of the kind keeps
	defaultMaxTopicFindings: (typeof maxTopicFindingsOptions)[number]

	// what the kind can do. the explainer Topic Post is the app's own link to the explainer article. an edit form that
	// doesn't open directly comes after a choice between the form and a chat with Carl
	hasInspections: boolean
	areFindingsChosenByCode: boolean
	areFindingsRatedByAdminsOnly: boolean
	hasExplainerTopicPost: boolean
	shouldOpenEditFormDirectly: boolean
	isTopicTransferable: boolean
}

// the title and the empty text of the Topic Posts section on Releases and on an Inspection
const CHANGELOG_TITLE = "Changelog 🚀"
const CHANGELOG_EMPTY_TEXT = "No one posted yet."

const TOPIC_DEFINITION: TopicKindDefinition = {
	topicKindLabel: "Topic",
	podcastEpisodeLabel: "Podcast",
	topicNoun: "topic",
	topicKindIcon: "coffee",
	badgeLabel: null,
	titlePrefix: "",
	topicFeedKind: "topics",
	filterLabel: "Topics",
	calendarFilterLabel: "Brews",
	calendarCountNoun: "brew",
	startButton: {
		startLabel: "Brew",
		startTooltip: "Scan this topic for new findings",
		runningLabel: "Carl is Brewing…",
		stopLabel: "Stop this Brew",
		startFailedText: "The machine gave out on that one. Carl suggests you put another pot on.",
		stopFailedText: "Carl didn't catch that. That brew is still going.",
	},
	bylineLabel: "Brewed by",
	ownerLabel: "Carl's Barista",
	infoTitle: "Topic roast",
	settingsTitle: "Artisanal Blend",
	findingLabels: {
		sectionTitle: "Topic findings",
		popupHeading: "Topic Finding",
		noteTooltip: "A topic finding note from Carl",
	},
	historyTitle: "Brew diary",
	journalCopy: JOURNAL_COPY,
	notesTitle: "Tasting notes",
	topicPostsTitle: OPEN_MIC_TITLE,
	emptyTopicPostsText: EMPTY_TOPIC_POSTS_TEXT,
	podcastName: PODCAST_NAME,
	topicVideoTitle: "Coffee Break cinema",
	podcastEpisodeVideoTitle: "Coffee Break film",
	widgetTitle: "Topic Widget",
	explainerLink: null,
	editActionLabel: "Edit topic",
	editFormTitle: "Edit your topic",
	fixedSettings: null,
	defaultMaxTopicFindings: 10,
	hasInspections: false,
	areFindingsChosenByCode: false,
	areFindingsRatedByAdminsOnly: false,
	hasExplainerTopicPost: false,
	shouldOpenEditFormDirectly: false,
	isTopicTransferable: false,
}

const SKILL_DEFINITION: TopicKindDefinition = {
	...TOPIC_DEFINITION,
	topicKindLabel: "Skill",
	podcastEpisodeLabel: "Skill",
	topicKindIcon: "cpuAi",
	badgeLabel: "Skill",
	titlePrefix: "Skill · ",
	topicFeedKind: "skills",
	filterLabel: "Skills",
	calendarFilterLabel: "Skills",
	calendarCountNoun: "Skill",
	startButton: {
		startLabel: "Update",
		startTooltip: "Check this Skill for new discoveries",
		runningLabel: "Carl is updating…",
		stopLabel: "Stop this update",
		startFailedText: "Carl couldn't start this update.",
		stopFailedText: "Carl couldn't stop this update.",
	},
	infoTitle: "Specs",
	settingsTitle: "Configuration",
	findingLabels: {
		sectionTitle: "New discoveries",
		popupHeading: "Skill discovery",
		noteTooltip: "A Skill discovery note from Carl",
	},
	historyTitle: "Checkpoints",
	journalCopy: NOTEBOOK_COPY,
	notesTitle: "Skill notes",
	podcastName: "Skill podcast",
	topicVideoTitle: "Skill film",
	podcastEpisodeVideoTitle: "Skill film",
	explainerLink: INSPECTIONS_EXPLAINER_LINK,
	editActionLabel: "Edit skill",
	editFormTitle: "Edit skill",
	defaultMaxTopicFindings: 20,
	hasExplainerTopicPost: true,
	shouldOpenEditFormDirectly: true,
}

const RELEASES_TOPIC_DEFINITION: TopicKindDefinition = {
	...SKILL_DEFINITION,
	topicKindLabel: "Releases",
	podcastEpisodeLabel: "Releases",
	topicKindIcon: "rocket",
	badgeLabel: "Releases",
	titlePrefix: "Releases · ",
	topicFeedKind: "releases",
	filterLabel: "Releases",
	calendarFilterLabel: "Releases",
	calendarCountNoun: "Release",
	startButton: { ...SKILL_DEFINITION.startButton, startTooltip: "Check popular packages for new major versions" },
	findingLabels: {
		sectionTitle: "New releases",
		popupHeading: "New release",
		noteTooltip: "A new release note from Carl",
	},
	notesTitle: "Releases notes",
	topicPostsTitle: CHANGELOG_TITLE,
	emptyTopicPostsText: CHANGELOG_EMPTY_TEXT,
	podcastName: "Releases podcast",
	topicVideoTitle: "Releases film",
	podcastEpisodeVideoTitle: "Releases film",
	editActionLabel: "Edit releases",
	editFormTitle: "Edit releases",
	fixedSettings: {
		settingNames: ["visibility", "frequency", "maxTopicFindings", "sources", "packageSkill"],
		editRefusal:
			"This is the Releases Topic: its visibility, frequency, max findings and Source stay as they are, so only its name, prompt, scheduled time and day, Team, image, tags and podcast change.",
	},
	areFindingsChosenByCode: true,
	areFindingsRatedByAdminsOnly: true,
}

// build the definition of an Inspection. its badge and its headings name the inspection kind, like "Performance notes"
function toInspectionDefinition(inspectionName: string | null): TopicKindDefinition {
	return {
		...TOPIC_DEFINITION,
		topicKindLabel: "Inspection",
		podcastEpisodeLabel: "Inspection",
		topicNoun: "inspection",
		topicKindIcon: "inspection",
		badgeLabel: inspectionName ?? "Inspection",
		topicFeedKind: "inspections",
		filterLabel: "Inspections",
		calendarFilterLabel: "Inspections",
		calendarCountNoun: "inspection",
		startButton: {
			startLabel: "Inspect",
			startTooltip: null,
			runningLabel: "Carl is inspecting…",
			stopLabel: "Stop this inspection",
			startFailedText: "That didn't go through. Try again.",
			stopFailedText: "That didn't go through. Try again.",
		},
		bylineLabel: "Inspection by",
		ownerLabel: "Inspection by",
		infoTitle: inspectionName ? `${inspectionName} inspection` : "Inspection",
		findingLabels: {
			...TOPIC_DEFINITION.findingLabels,
			sectionTitle: "Issues",
			popupHeading: `${inspectionName ?? "Inspection"} issue`,
		},
		historyTitle: INSPECTION_LOG_TITLE,
		journalCopy: BINDER_COPY,
		notesTitle: `${inspectionName ?? "Inspection"} notes`,
		topicPostsTitle: CHANGELOG_TITLE,
		emptyTopicPostsText: CHANGELOG_EMPTY_TEXT,
		podcastName: "Health Code podcast",
		topicVideoTitle: "Health Code film",
		podcastEpisodeVideoTitle: "Health Code film",
		widgetTitle: "Inspection Widget",
		explainerLink: INSPECTIONS_EXPLAINER_LINK,
		editActionLabel: "Edit inspection",
		editFormTitle: "Edit your inspection",
		// the edit form may still change scheduledWeekOfMonth and scheduledTimeZone. the chat and MCP may not
		fixedSettings: {
			settingNames: [
				"prompt",
				"frequency",
				"scheduledWeekOfMonth",
				"scheduledTimeZone",
				"maxTopicFindings",
				"isPodcastEnabled",
				"isPodcastCommentsEnabled",
				"sources",
				"packageSkill",
			],
			editRefusal:
				"This is an inspection Topic: its inspection sets its prompt, frequency, max results, podcast, and Sources, so only its name, visibility, scheduled time and day, Team, image, and tags change.",
		},
		hasInspections: true,
		shouldOpenEditFormDirectly: true,
		isTopicTransferable: true,
	}
}

// the definition of each kind. the inspection entry is for an inspection kind that this version of the app doesn't know
export const TOPIC_KIND_DEFINITIONS: Record<TopicKind, TopicKindDefinition> = {
	topic: TOPIC_DEFINITION,
	inspection: toInspectionDefinition(null),
	skill: SKILL_DEFINITION,
	releases: RELEASES_TOPIC_DEFINITION,
}

// the definition of each inspection kind that this version of the app knows
const INSPECTION_DEFINITIONS = new Map<string | null | undefined, TopicKindDefinition>(
	inspectionKinds.map((inspectionKind) => [
		inspectionKind,
		toInspectionDefinition(INSPECTION_KIND_NAMES[inspectionKind]),
	]),
)

// the kinds of Topic that run Scans, and the kinds that run Inspections
export const SCAN_TOPIC_KINDS = topicKinds.filter((topicKind) => !TOPIC_KIND_DEFINITIONS[topicKind].hasInspections)
export const INSPECTION_TOPIC_KINDS = topicKinds.filter((topicKind) => TOPIC_KIND_DEFINITIONS[topicKind].hasInspections)

// the fields of a Topic that say its kind. a response of the previous release has no topicKind
export type TopicKindFields = {
	topicKind?: TopicKind | UnknownCase | null
	inspectionKind?: string | null
	packageSkill?: PackageSkill | null
}

/**
 * Returns a Topic's kind. Without a topicKind the inspection kind or the package decides it. A kind that this version
 * of the app doesn't know reads as an ordinary Topic.
 */
export function toTopicKind(topic: TopicKindFields | null | undefined): TopicKind {
	if (topic?.topicKind) {
		return topic.topicKind === "unknown" ? "topic" : topic.topicKind
	}

	// read the kind from the two older fields
	if (topic?.inspectionKind != null) {
		return "inspection"
	}
	return topic?.packageSkill != null ? "skill" : "topic"
}

/**
 * Returns what a Topic shows and what it can do. An Inspection's texts name which Inspection it is.
 */
export function toTopicKindDefinition(topic: TopicKindFields | null | undefined): TopicKindDefinition {
	const topicKind = toTopicKind(topic)
	const inspectionDefinition = INSPECTION_DEFINITIONS.get(topic?.inspectionKind)
	return topicKind === "inspection" && inspectionDefinition ? inspectionDefinition : TOPIC_KIND_DEFINITIONS[topicKind]
}

/**
 * Returns whether code sets a setting of the Topic, so that no edit may change it.
 */
export function isFixedTopicSetting(
	topic: TopicKindFields | null | undefined,
	topicSettingName: TopicSettingName,
): boolean {
	return toTopicKindDefinition(topic).fixedSettings?.settingNames.includes(topicSettingName) ?? false
}

/**
 * Returns whether a Topic runs Inspections of a repository, in place of Scans of its Sources.
 */
export function isInspectionTopic<Topic extends TopicKindFields>(
	topic: Topic | null | undefined,
): topic is Topic & { inspectionKind: NonNullable<Topic["inspectionKind"]> } {
	return toTopicKindDefinition(topic).hasInspections
}
