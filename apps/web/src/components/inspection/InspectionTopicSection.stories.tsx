import type { InspectionRepositoryLineData } from "@carlnotes/contracts/inspections"
import { InspectionFindingsList } from "@carlnotes/core/components/InspectionFindingsList"
import { InspectionRepositoryActions } from "@carlnotes/core/components/InspectionRepositoryActions"
import { InspectionRepositoryLine } from "@carlnotes/core/components/InspectionRepositoryLine"
import type { InspectionFindingsState } from "@carlnotes/core/hooks/useInspectionFindings"
import { FIX_PROMPT_STORY_REQUESTS } from "@carlnotes/core/lib/fixPromptDialogStories"
import {
	INSPECTION_REPORT_CARD_STORY_READS,
	INSPECTION_REPORT_CARD_STORY_TOPIC,
} from "@carlnotes/core/lib/inspectionReportCardStories"
import {
	INSPECTION_STORY_FAILED_REPOSITORY,
	INSPECTION_STORY_PAUSED_REPOSITORY,
	INSPECTION_STORY_REPOSITORY,
	INSPECTION_STORY_RUNNING_REPOSITORY,
	toStoryFindingsState,
	useQualitySortStory,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, screen, userEvent, waitFor, within } from "storybook/test"
import { findVisibleByRole, findVisibleByText } from "../../../.storybook/play"
import { FixPromptPanel } from "./FixPromptDialog"
import { InspectionReportButton } from "./InspectionReportCard"
import { INSPECTION_REPOSITORY_LINE_ELEMENTS } from "./InspectionRepositoryLine"
import { INSPECTION_FINDINGS_LIST_ELEMENTS, INSPECTION_REPOSITORY_ACTIONS_ELEMENTS } from "./InspectionTopicSection"

// the repository line the header shows, the pause and failure lines, and the findings list as an
// editor, a member who reads Fix Prompts, and a visitor see them, loading, with no finding under a filter, after a
// failed read, while an Inspection runs, for a paused repository,
// and after a failed Inspection. the calls change nothing and reach no api
const meta = {
	title: "Inspection/InspectionTopicSection",
	component: InspectionTopicSectionExample,
	args: {
		inspectionRepository: INSPECTION_STORY_REPOSITORY,
		findingsState: toStoryFindingsState(),
		canRate: true,
		canReadFixPrompts: true,
		canUpdateInspectionFindings: true,
		canEdit: true,
	},
} satisfies Meta<typeof InspectionTopicSectionExample>
export default meta
type Story = StoryObj<typeof meta>

// the Quality list reuses the same filter menu and issue rows
export const QualitySort: Story = {
	render: function QualitySortExample(args) {
		const findingsState = useQualitySortStory()
		return <InspectionTopicSectionExample {...args} inspectionKind="quality" findingsState={findingsState} />
	},
	play: async ({ canvasElement }) => {
		// switch to the newer issue and confirm that the selection is announced
		const canvas = within(canvasElement)
		await userEvent.click(canvas.getByRole("button", { name: "Sort: Severe" }))
		await userEvent.click(await findVisibleByRole("button", { name: "Recent" }))
		await expect(canvas.getByRole("button", { name: "Sort: Recent" })).toBeVisible()
		await userEvent.click(await findVisibleByRole("button", { name: "Severe" }))
		await userEvent.keyboard("{Escape}")
	},
}

// an editor sees each finding's title with GitHub and its status, and the row opens its popup with the thumbs, the
// fix, Mark fixed, the Dismiss dialog, and the Fix Prompt, and no promotion
export const Editor: Story = {
	play: async ({ canvasElement }) => {
		// the rows read the model's title, or the mechanism without one
		const canvas = within(canvasElement)
		await expect(canvas.getByText(/Not inspected$/)).toBeVisible()
		await expect(canvas.getByText(/The PDF renders on the request's thread/)).toBeVisible()
		await expect(canvas.queryByRole("button", { name: "Run an inspection on your own repo" })).toBeNull()

		// the first row opens its popup with its sections
		await userEvent.click(canvas.getByRole("button", { name: "Cart totals read each product in its own query" }))
		await findVisibleByText("The fix")
		await expect(screen.getByRole("button", { name: "Mark fixed" })).toBeVisible()
		await expect(screen.getByText("The issue")).toBeVisible()
		await expect(screen.getByText("The code")).toBeVisible()
		await expect(screen.getByText("The prompt")).toBeVisible()

		// Dismiss asks in a dialog over the popup, and Cancel closes the dialog alone
		await userEvent.click(screen.getByRole("button", { name: "Dismiss" }))
		const dismissDialog = within(await findVisibleByRole("dialog", { name: "Dismiss this issue?" }))
		await expect(dismissDialog.getByRole("button", { name: "Dismiss issue" })).toBeVisible()
		await userEvent.click(dismissDialog.getByRole("button", { name: "Cancel" }))
		await waitFor(() => expect(screen.queryByRole("dialog", { name: "Dismiss this issue?" })).toBeNull())
		await expect(screen.getByText("The prompt")).toBeVisible()
	},
}
export const FixPromptReader: Story = { args: { canUpdateInspectionFindings: false, canEdit: false } }
export const Visitor: Story = {
	args: { canReadFixPrompts: false, canUpdateInspectionFindings: false, canEdit: false },
	play: async ({ canvasElement }) => {
		// a visitor can read issues without any edit or promotion controls
		const canvas = within(canvasElement)
		await expect(canvas.queryByRole("button", { name: "Mark fixed" })).toBeNull()
		await expect(canvas.queryByRole("button", { name: "Run an inspection on your own repo" })).toBeNull()
	},
}
export const Loading: Story = { args: { findingsState: toStoryFindingsState({ findings: [], isLoading: true }) } }
export const EmptyFilter: Story = {
	args: { findingsState: toStoryFindingsState({ filters: ["actionable"], findings: [], pageCount: 0 }) },
}
export const ReadFailed: Story = {
	args: {
		findingsState: toStoryFindingsState({ findings: [], errorLine: "Carl couldn't load the findings. Try again." }),
	},
}
export const Running: Story = { args: { inspectionRepository: INSPECTION_STORY_RUNNING_REPOSITORY } }

// a repository that went private or was deleted shows its reason with Check again to an editor
export const Paused: Story = {
	args: { inspectionRepository: INSPECTION_STORY_PAUSED_REPOSITORY },
	play: async ({ canvasElement }) => {
		// the reason and Check again show
		const canvas = within(canvasElement)
		await expect(canvas.getByText(/is private or was deleted/)).toBeVisible()
		await expect(canvas.getByRole("button", { name: "Check again" })).toBeVisible()
	},
}

// a failed Inspection at the admin's recording pause reads as a plain failure that names no pause
export const Failed: Story = {
	args: { inspectionRepository: INSPECTION_STORY_FAILED_REPOSITORY },
	play: async ({ canvasElement }) => {
		// the failure shows, and nothing says pause
		const canvas = within(canvasElement)
		await expect(canvas.getByText(/The last inspection failed/)).toBeVisible()
		await expect(canvas.queryByText(/pause/i)).toBeNull()
	},
}

// the repository line and the lines above the list, with the Fix Prompt the page gives each open or reopened finding's
// popup and the Inspection report button at the card's top right
function InspectionTopicSectionExample({
	inspectionKind = "performance",
	inspectionRepository,
	findingsState,
	canRate,
	canReadFixPrompts,
	canUpdateInspectionFindings,
	canEdit,
}: {
	inspectionKind?: "performance" | "quality"
	inspectionRepository: InspectionRepositoryLineData
	findingsState: InspectionFindingsState
	canRate: boolean
	canReadFixPrompts: boolean
	canUpdateInspectionFindings: boolean
	canEdit: boolean
}) {
	return (
		<div className="max-w-2xl">
			<InspectionRepositoryLine
				inspectionRepository={inspectionRepository}
				elements={INSPECTION_REPOSITORY_LINE_ELEMENTS}
			/>
			<InspectionRepositoryActions
				topic={{ id: "story-topic", canEdit, inspectionRepository }}
				onReloadTopicPage={() => undefined}
				elements={INSPECTION_REPOSITORY_ACTIONS_ELEMENTS}
			/>
			<InspectionFindingsList
				findingsState={findingsState}
				inspectionKind={inspectionKind}
				canRate={canRate}
				canReadFixPrompts={canReadFixPrompts}
				canUpdateInspectionFindings={canUpdateInspectionFindings}
				renderFixPrompt={(finding, findingActions) => (
					<FixPromptPanel
						topicId="story-topic"
						inspectionFindingId={finding.id}
						requests={FIX_PROMPT_STORY_REQUESTS}
						findingActions={findingActions}
					/>
				)}
				reportButton={
					inspectionKind === "performance" && (
						<InspectionReportButton
							topic={INSPECTION_REPORT_CARD_STORY_TOPIC}
							{...INSPECTION_REPORT_CARD_STORY_READS[canReadFixPrompts ? "member" : "visitor"]}
							onOpenSubject={findingsState.showSubject}
						/>
					)
				}
				elements={INSPECTION_FINDINGS_LIST_ELEMENTS}
			/>
		</div>
	)
}
