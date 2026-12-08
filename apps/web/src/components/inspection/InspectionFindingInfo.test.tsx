import { expect, test } from "bun:test"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { FixPromptPanel } from "@carlnotes/core/components/FixPromptDialog"
import { InspectionFindingInfo } from "@carlnotes/core/components/InspectionFindingInfo"
import { FIX_PROMPT_STORY_STATES, FIX_PROMPT_STORY_SUBJECT } from "@carlnotes/core/lib/fixPromptDialogStories"
import { INSPECTION_STORY_TOPIC_FIELDS, toStoryFindingsState } from "@carlnotes/core/lib/inspectionTopicPageStories"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderWithRouter } from "../chat/renderWithRouter"
import { TopicInfo } from "../topic/TopicInfo"
import { FIX_PROMPT_DIALOG_ELEMENTS } from "./FixPromptDialog"
import { INSPECTION_FINDING_INFO_ELEMENTS } from "./inspectionFindingElements"

test("an inspection popup omits the Clipboard footer and the default read label", async () => {
	const topic = toTestTopicResponse({
		owner: { userId: "user-1", username: "CoffeeReader", avatarSource: "generated", avatarVersion: null },
		visibility: "private",
		findings: [],
		scanSummary: null,
		...INSPECTION_STORY_TOPIC_FIELDS,
		inspectionRepository: { ...INSPECTION_STORY_TOPIC_FIELDS.inspectionRepository, readMode: "full" },
	})
	const html = await renderWithRouter(
		<QueryClientProvider client={new QueryClient()}>
			<TopicInfo topic={topic} />
		</QueryClientProvider>,
	)
	expect(html).toContain("roastery-labs/bean-market")
	expect(html).not.toContain("Cost this month")
	expect(html).not.toContain("Visibility")
	expect(html).not.toContain("Full read")
})

for (const canReadFixPrompts of [true, false]) {
	test(`feedback precedes issue actions with prompt access ${canReadFixPrompts}`, async () => {
		const finding = toStoryFindingsState().findings[0]
		if (!finding) {
			throw new Error("Missing inspection finding fixture")
		}
		const html = await renderWithRouter(
			<InspectionFindingInfo
				finding={finding}
				isUpdating={false}
				canRate
				canReadFixPrompts={canReadFixPrompts}
				canUpdateInspectionFindings
				onUpdate={() => undefined}
				onRate={() => undefined}
				elements={INSPECTION_FINDING_INFO_ELEMENTS}
				renderFixPrompt={(_, actions) => (
					<FixPromptPanel
						{...FIX_PROMPT_STORY_SUBJECT}
						initialState={FIX_PROMPT_STORY_STATES.ready}
						findingActions={actions}
						copyToClipboard={async () => true}
						elements={FIX_PROMPT_DIALOG_ELEMENTS}
					/>
				)}
			/>,
		)
		const feedback = html.indexOf("Tell Carl why")
		expect(feedback).toBeGreaterThan(0)
		expect(html.indexOf("Dismiss")).toBeGreaterThan(feedback)
		expect(html.indexOf("Mark fixed")).toBeGreaterThan(feedback)
		if (canReadFixPrompts) {
			expect(html.indexOf("</table>")).toBeGreaterThan(0)
			expect(html.indexOf("</table>")).toBeLessThan(feedback)
		}
	})
}
