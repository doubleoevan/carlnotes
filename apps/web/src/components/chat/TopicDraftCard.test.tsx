// the topic draft card's empty state, and what it leaves out for an inspection topic
import { expect, test } from "bun:test"
import { EMPTY_TOPIC_DRAFT, type TopicDraft } from "@carlnotes/contracts/topicPayloads"
import { renderToStaticMarkup } from "react-dom/server"
import { TopicDraftCard } from "./TopicDraftCard"

// a create leaves the team on the empty topic draft for the next topic, and the card must not linger on that alone
test("a topic draft holding only a team is empty", () => {
	const teamOnlyDraft: TopicDraft = { ...EMPTY_TOPIC_DRAFT, team: { teamId: "team-1", name: "Notes of Carl" } }
	expect(renderToStaticMarkup(<TopicDraftCard topicDraft={teamOnlyDraft} />)).toBe("")
	// anything the user actually dictated brings it back
	expect(renderToStaticMarkup(<TopicDraftCard topicDraft={{ ...teamOnlyDraft, name: "Hoops" }} />)).toContain("Hoops")
})

test("an inspection topic's draft shows how often it runs and leaves out what only a scan topic has", () => {
	// the same topic as a scan topic and as an inspection topic
	const topicDraft = { ...EMPTY_TOPIC_DRAFT, tags: ["coffee"], isPodcastEnabled: true }
	const scanTopicCard = renderToStaticMarkup(<TopicDraftCard topicDraft={topicDraft} topicId="topic-1" />)
	const inspectionTopicCard = renderToStaticMarkup(
		<TopicDraftCard topicDraft={{ ...topicDraft, frequency: "push", isInspection: true }} topicId="topic-1" />,
	)
	for (const scanTopicFieldLabel of ["Max findings", "Podcast", "Sources"]) {
		expect(scanTopicCard).toContain(scanTopicFieldLabel)
		expect(inspectionTopicCard).not.toContain(scanTopicFieldLabel)
	}
	expect(inspectionTopicCard).toContain("On push")
})
