import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { API_ROUTE_CONTRACTS } from "./apiRouteContracts"
import { type TopicKind, topicKinds } from "./enums"
import {
	INSPECTION_TOPIC_KINDS,
	isFixedTopicSetting,
	isInspectionTopic,
	SCAN_TOPIC_KINDS,
	TOPIC_KIND_DEFINITIONS,
	toTopicKind,
	toTopicKindDefinition,
} from "./topicKinds"
import { TOPIC_FEED_KINDS } from "./topics"

const packageSkill = { registry: "npm", name: "zod" } as const

// the recorded texts of three kinds. a changed text here is a change that people see
const recordedTopicKindTexts = {
	topic: {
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
		notesTitle: "Tasting notes",
		topicPostsTitle: "Open Mic 🎤",
		emptyTopicPostsText: "No one stepped up to the mic yet.",
		podcastName: "Coffee Break podcast",
		topicVideoTitle: "Coffee Break cinema",
		podcastEpisodeVideoTitle: "Coffee Break film",
		widgetTitle: "Topic Widget",
		editActionLabel: "Edit topic",
		editFormTitle: "Edit your topic",
		shouldOpenEditFormDirectly: false,
	},
	inspection: {
		topicKindLabel: "Inspection",
		podcastEpisodeLabel: "Inspection",
		topicNoun: "inspection",
		topicKindIcon: "inspection",
		badgeLabel: "Performance",
		titlePrefix: "",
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
		infoTitle: "Performance inspection",
		findingLabels: {
			sectionTitle: "Issues",
			popupHeading: "Performance issue",
			noteTooltip: "A topic finding note from Carl",
		},
		historyTitle: "Inspection log",
		notesTitle: "Performance notes",
		topicPostsTitle: "Changelog 🚀",
		emptyTopicPostsText: "No one posted yet.",
		podcastName: "Health Code podcast",
		topicVideoTitle: "Health Code film",
		podcastEpisodeVideoTitle: "Health Code film",
		widgetTitle: "Inspection Widget",
		editActionLabel: "Edit inspection",
		editFormTitle: "Edit your inspection",
		shouldOpenEditFormDirectly: true,
	},
	skill: {
		topicKindLabel: "Skill",
		podcastEpisodeLabel: "Skill",
		topicNoun: "topic",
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
		bylineLabel: "Brewed by",
		ownerLabel: "Carl's Barista",
		infoTitle: "Specs",
		settingsTitle: "Configuration",
		findingLabels: {
			sectionTitle: "New discoveries",
			popupHeading: "Skill discovery",
			noteTooltip: "A Skill discovery note from Carl",
		},
		historyTitle: "Checkpoints",
		notesTitle: "Skill notes",
		topicPostsTitle: "Open Mic 🎤",
		emptyTopicPostsText: "No one stepped up to the mic yet.",
		podcastName: "Skill podcast",
		topicVideoTitle: "Skill film",
		podcastEpisodeVideoTitle: "Skill film",
		widgetTitle: "Topic Widget",
		editActionLabel: "Edit skill",
		editFormTitle: "Edit skill",
		shouldOpenEditFormDirectly: true,
	},
} as const

// the recorded texts of each kind's Journal, which an Inspection calls a Binder and a Skill calls a Notebook
const recordedJournalTexts = {
	topic: [
		"Journal",
		"Topic Takeaways 🧠",
		"takeaways",
		"Carl hasn’t written any takeaways yet. Check back after a brew.",
	],
	inspection: ["Binder", "Inspection checklist", "inspection notes", "Nothing yet."],
	skill: ["Notebook", "Release notes", "notes", "No release notes yet. Check back after the next update."],
} as const

const topicsByKind = {
	topic: { topicKind: "topic", inspectionKind: null, packageSkill: null },
	inspection: { topicKind: "inspection", inspectionKind: "performance", packageSkill: null },
	skill: { topicKind: "skill", inspectionKind: null, packageSkill },
} as const

describe("the texts of the older kinds", () => {
	test.each(["topic", "inspection", "skill"] as const)("%s keeps every recorded text", (topicKind) => {
		const topicKindDefinition = toTopicKindDefinition(topicsByKind[topicKind])
		expect(topicKindDefinition).toMatchObject(recordedTopicKindTexts[topicKind])
		const { buttonLabel, journalTitle, topicMemoriesName, emptyJournalText } = topicKindDefinition.journalCopy
		expect([buttonLabel, journalTitle, topicMemoriesName, emptyJournalText]).toEqual([
			...recordedJournalTexts[topicKind],
		])
	})

	// each Inspection names itself on its badge and in its headings
	test.each([
		["performance", "Performance"],
		["quality", "Code Quality"],
		["upgrades", "Tech Stack"],
		["security", "Security"],
	])("the %s Inspection names itself", (inspectionKind, inspectionName) => {
		expect(toTopicKindDefinition({ topicKind: "inspection", inspectionKind })).toMatchObject({
			badgeLabel: inspectionName,
			infoTitle: `${inspectionName} inspection`,
			notesTitle: `${inspectionName} notes`,
			findingLabels: { popupHeading: `${inspectionName} issue` },
		})
	})

	test("an Inspection that this version does not know is still an Inspection", () => {
		expect(toTopicKindDefinition({ topicKind: "inspection", inspectionKind: "unknown" })).toMatchObject({
			badgeLabel: "Inspection",
			infoTitle: "Inspection",
			notesTitle: "Inspection notes",
			findingLabels: { popupHeading: "Inspection issue" },
		})
	})
})

describe("the kind of a Topic", () => {
	test("the stored kind wins", () => {
		expect(toTopicKind({ topicKind: "releases", inspectionKind: null, packageSkill: null })).toBe("releases")
		expect(toTopicKind({ topicKind: "topic", packageSkill })).toBe("topic")
	})

	test("a response of the previous release says its kind with inspectionKind and packageSkill", () => {
		expect(toTopicKind({ inspectionKind: "quality", packageSkill: null })).toBe("inspection")
		expect(toTopicKind({ inspectionKind: "unknown" })).toBe("inspection")
		expect(toTopicKind({ inspectionKind: null, packageSkill })).toBe("skill")
		expect(toTopicKind({ inspectionKind: null, packageSkill: null })).toBe("topic")
		expect(toTopicKind(null)).toBe("topic")
	})

	test("a kind that this version does not know reads as an ordinary Topic", () => {
		expect(toTopicKindDefinition({ topicKind: "unknown" })).toBe(TOPIC_KIND_DEFINITIONS.topic)
	})
})

// expect the Inspection's refusal word for word, and no fixed setting on an ordinary Topic and a Skill
test("an Inspection and the Releases Topic say which settings change, and the other kinds fix none", () => {
	expect(TOPIC_KIND_DEFINITIONS.inspection.fixedSettings?.editRefusal).toBe(
		"This is an inspection Topic: its inspection sets its prompt, frequency, max results, podcast, and Sources, so only its name, visibility, scheduled time and day, Team, image, and tags change.",
	)
	expect([TOPIC_KIND_DEFINITIONS.topic.fixedSettings, TOPIC_KIND_DEFINITIONS.skill.fixedSettings]).toEqual([null, null])

	// expect the Releases Topic to fix its visibility, frequency, findings limit, Sources and package, and nothing else
	const releasesTopic = { topicKind: "releases" } as const
	const fixedSettingNames = ["visibility", "frequency", "maxTopicFindings", "sources", "packageSkill"] as const
	expect(fixedSettingNames.every((topicSettingName) => isFixedTopicSetting(releasesTopic, topicSettingName))).toBe(true)
	const openSettingNames = [
		"name",
		"prompt",
		"tags",
		"scheduledTime",
		"scheduledDayOfWeek",
		"isPodcastEnabled",
	] as const
	expect(openSettingNames.some((topicSettingName) => isFixedTopicSetting(releasesTopic, topicSettingName))).toBe(false)
	expect(isFixedTopicSetting({ topicKind: "skill", packageSkill }, "sources")).toBe(false)
})

// expect Releases to name what it doesn't take from the Skill definition that it spreads
test("Releases names its podcast, its films and its Topic Posts itself", () => {
	expect(TOPIC_KIND_DEFINITIONS.releases).toMatchObject({
		podcastName: "Releases podcast",
		topicVideoTitle: "Releases film",
		podcastEpisodeVideoTitle: "Releases film",
		topicPostsTitle: "Changelog 🚀",
		emptyTopicPostsText: "No one posted yet.",
	})
})

test("a Skill, Releases and an Inspection link the explainer page, and only the first two get its Topic Post", () => {
	const explainerLinkLabels = topicKinds.map(
		(topicKind) => TOPIC_KIND_DEFINITIONS[topicKind].explainerLink?.linkLabel ?? null,
	)
	const explainerLinkLabel = "How CarlNotes inspections work"
	expect(explainerLinkLabels).toEqual([null, explainerLinkLabel, explainerLinkLabel, explainerLinkLabel])
	expect(topicKinds.filter((topicKind) => TOPIC_KIND_DEFINITIONS[topicKind].hasExplainerTopicPost)).toEqual([
		"skill",
		"releases",
	])
})

test("every kind runs Scans or Inspections and has a feed kind of its own", () => {
	expect(INSPECTION_TOPIC_KINDS).toEqual(["inspection"])
	expect(SCAN_TOPIC_KINDS).toEqual(["topic", "skill", "releases"])
	const topicFeedKinds = topicKinds.map((topicKind: TopicKind) => TOPIC_KIND_DEFINITIONS[topicKind].topicFeedKind)
	expect(topicFeedKinds).toEqual([...TOPIC_FEED_KINDS])
	expect(isInspectionTopic({ topicKind: "inspection", inspectionKind: "performance" })).toBe(true)
	expect(isInspectionTopic({ topicKind: "releases" })).toBe(false)
})

// expect the kind in each response shape that has a Topic's package
test("every API response that names a Topic's package names its kind", () => {
	const shapesWithPackage = Object.entries(API_ROUTE_CONTRACTS).flatMap(([routeKey, { response }]) => {
		const jsonSchema = response ? z.toJSONSchema(response, { unrepresentable: "any" }) : {}
		const packageShapes = toObjectShapes(jsonSchema).filter(
			(objectShape) => "packageSkill" in objectShape || "topicPackageSkill" in objectShape,
		)
		return packageShapes.map((packageShape) => ({ routeKey, hasTopicKind: "topicKind" in packageShape }))
	})

	// expect the search to find the shapes, and each of them to have the kind
	expect(shapesWithPackage.length).toBeGreaterThan(20)
	expect(shapesWithPackage.filter(({ hasTopicKind }) => !hasTopicKind)).toEqual([])
})

// the properties of each object that a JSON Schema holds, at any depth
function toObjectShapes(jsonSchema: unknown): Record<string, unknown>[] {
	if (typeof jsonSchema !== "object" || jsonSchema === null) {
		return []
	}

	// this object's own properties, then those of every schema inside it
	const { properties } = jsonSchema as { properties?: Record<string, unknown> }
	return [...(properties ? [properties] : []), ...Object.values(jsonSchema).flatMap(toObjectShapes)]
}
