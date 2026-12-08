import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { INSPECTION_STORY_TOPIC_FIELDS } from "@carlnotes/core/lib/inspectionTopicPageStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, screen, waitFor } from "storybook/test"
import { DeleteTopicDialog } from "./DeleteTopicDialog"

// the delete confirm of a topic, which counts its findings and its scans, and of an inspection Topic, which counts its
// Inspection Findings and its Inspections. the delete reaches no api
const meta = {
	title: "Topic/DeleteTopicDialog",
	component: DeleteTopicDialog,
	args: { topic: toTestTopicResponse({ name: "LLM evals" }), onClose: fn(), onTopicDeleted: fn(async () => undefined) },
} satisfies Meta<typeof DeleteTopicDialog>
export default meta
type Story = StoryObj<typeof meta>
export const Topic: Story = {}
export const InspectionTopic: Story = {
	args: { topic: toTestTopicResponse(INSPECTION_STORY_TOPIC_FIELDS) },
	play: async () => {
		// the line counts the Inspection Findings and the Inspections, once the dialog has opened
		const deleteLine = await screen.findByText(
			"'Bean Market Performance' and its 14 findings and 3 inspections go with it.",
		)
		await waitFor(() => expect(deleteLine).toBeVisible())
	},
}
