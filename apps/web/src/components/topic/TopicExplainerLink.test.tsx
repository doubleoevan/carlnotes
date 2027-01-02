// tests for the link right under a Topic's name to the docs page that explains Inspections: which Topics have the link,
// where the link leads, and what a press records
import { expect, test } from "bun:test"
import { inspectionKinds, type TopicKind } from "@carlnotes/contracts/enums"
import { INSPECTIONS_EXPLAINER_LINK } from "@carlnotes/contracts/inspectionsExplainer"
import type { TopicKindFields } from "@carlnotes/contracts/topicKinds"
import {
	TopicExplainerLink as SharedTopicExplainerLink,
	type TopicExplainerLinkElements,
} from "@carlnotes/core/components/TopicExplainerLink"
import { configureVisitActions } from "@carlnotes/core/lib/visitActions"
import { renderToStaticMarkup } from "react-dom/server"
import { TopicExplainerLink } from "./TopicExplainerLink"

// every kind of Topic with the link: a Skill, the Releases Topic and each kind of Inspection
const TOPICS_WITH_EXPLAINER_LINK: TopicKindFields[] = [
	{ topicKind: "skill", packageSkill: { registry: "npm", name: "hono" } },
	{ topicKind: "releases" },
	...inspectionKinds.map((inspectionKind) => ({ topicKind: "inspection" as const, inspectionKind })),
]

test("a Skill, Releases and every Inspection have the same link, and an ordinary Topic has none", () => {
	const linkMarkups = new Set(
		TOPICS_WITH_EXPLAINER_LINK.map((topic) => renderToStaticMarkup(<TopicExplainerLink topic={topic} />)),
	)
	expect(linkMarkups.size).toBe(1)
	expect(renderToStaticMarkup(<TopicExplainerLink topic={{ topicKind: "topic" }} />)).toBe("")

	// the link opens the docs page in a new tab, has the launch icon, and lets a crawler follow it
	const [linkMarkup = ""] = linkMarkups
	expect(linkMarkup).toMatch(
		new RegExp(
			`^<a href="${INSPECTIONS_EXPLAINER_LINK.docsPath}"[^>]*>How CarlNotes inspections work<svg[^>]*lucide-external-link`,
		),
	)
	expect(linkMarkup).toContain('target="_blank"')
	expect(linkMarkup).not.toContain("nofollow")
})

test("a press on the link records the Topic's kind", () => {
	const recordedTopicKinds: (TopicKind | undefined)[] = []
	configureVisitActions((actionName, actionProperties) => {
		expect(actionName).toBe("visit_explainer_opened")
		recordedTopicKinds.push((actionProperties as { topicKind?: TopicKind }).topicKind)
	})

	// press each link as it renders
	const linkPressingElements: TopicExplainerLinkElements = {
		Link: ({ onPress }) => {
			onPress()
			return null
		},
	}
	for (const topic of TOPICS_WITH_EXPLAINER_LINK) {
		renderToStaticMarkup(<SharedTopicExplainerLink topic={topic} elements={linkPressingElements} />)
	}
	configureVisitActions(() => {})
	expect(recordedTopicKinds).toEqual(["skill", "releases", ...inspectionKinds.map(() => "inspection" as const)])
})
