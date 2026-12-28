import type { InspectionRepositoryLineData } from "@carlnotes/contracts/inspectionRepositories"
import { InspectionFindingsList } from "@carlnotes/core/components/InspectionFindingsList"
import { InspectionReadmeBadge } from "@carlnotes/core/components/InspectionReadmeBadge"
import { InspectionRepositoryActions } from "@carlnotes/core/components/InspectionRepositoryActions"
import { InspectionRepositoryLine } from "@carlnotes/core/components/InspectionRepositoryLine"
import type { InspectionFindingsState } from "@carlnotes/core/hooks/useInspectionFindings"
import { FIX_PROMPT_STORY_REQUESTS } from "@carlnotes/core/lib/fixPromptDialogStories"
import {
	INSPECTION_README_BADGE_STORY_REPORTS,
	toInspectionReadmeBadgeStory,
	toInspectionStoryReport,
} from "@carlnotes/core/lib/inspectionReportCardStories"
import {
	INSPECTION_STORY_FAILED_REPOSITORY,
	INSPECTION_STORY_PAUSED_REPOSITORY,
	INSPECTION_STORY_REPOSITORY,
	INSPECTION_STORY_RUNNING_REPOSITORY,
	SECURITY_PROOF_STORY,
	STORY_PACKAGE_COVERAGE_GAPS,
	toStoryFindingsState,
	useInspectionIssueFiltersStory,
	useTechStackStoryState,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import { TOPICS_PAGE_SECTION_TITLES } from "@carlnotes/core/lib/topicFeedLabels"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, screen, userEvent, waitFor, within } from "storybook/test"
import { Pagination } from "@/components/common/Pagination"
import { findVisibleByRole, findVisibleByText } from "../../../.storybook/play"
import { FixPromptPanel } from "./FixPromptDialog"
import { InspectionReportButton } from "./InspectionReportCard"
import { INSPECTION_REPOSITORY_LINE_ELEMENTS } from "./InspectionRepositoryLine"
import {
	INSPECTION_FINDINGS_LIST_ELEMENTS,
	INSPECTION_README_BADGE_ELEMENTS,
	INSPECTION_REPOSITORY_ACTIONS_ELEMENTS,
	INSPECTION_TOPIC_FINDINGS_ELEMENTS,
} from "./InspectionTopicSection"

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

// All three kinds share one popup. Keep its order, feedback and model section covered by the same assertion.
async function checkIssuePopup(
	canvasElement: HTMLElement,
	title: string,
	issueType: string,
	evidence = "The code",
): Promise<void> {
	const canvas = within(canvasElement)
	await userEvent.click(canvas.getByRole("button", { name: title }))
	const agent = await findVisibleByText("The agent")
	const popup = agent.closest<HTMLElement>('[role="dialog"]')
	if (!popup) {
		throw new Error("The agent must appear in the issue popup")
	}
	// A closing filter or report can still be present while the issue opens.
	const dialog = within(popup)
	await expect(popup).toHaveTextContent(`· ${issueType}`)
	await expect(dialog.getByText("Reasoning effort")).toBeVisible()
	await expect(agent.closest(".border-dotted")).toBeNull()
	if (evidence === "The dependency") {
		// Versions and evidence stay in the issue. The dependency holds only the package link.
		const issue = dialog.getByText("The issue").parentElement?.nextElementSibling
		await expect(issue).toHaveTextContent("Latest at inspection 1.2.0")
		await expect(issue).toContainElement(dialog.getByRole("link", { name: "Evidence" }))
		await expect(dialog.getByText(evidence).parentElement?.nextElementSibling).toHaveTextContent(/^page-kit$/)
	}

	// The agent recommendation follows the prompt. Rating and status controls stay at the bottom.
	const sections = ["The issue", evidence, "The fix", "The prompt", "The agent"].map((label) => dialog.getByText(label))
	sections.push(
		dialog.getByPlaceholderText("Tell Carl why this was good or bad…"),
		dialog.getByRole("button", { name: "Mark fixed" }),
	)
	for (const [index, section] of sections.entries()) {
		const next = sections[index + 1]
		if (next) {
			await expect(section.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
		}
	}
	await userEvent.keyboard("{Escape}")
}

// Exercise status and issue type together without a live repository.
export const PerformanceFilter: Story = {
	play: async ({ canvasElement }) => {
		// Narrow the list by issue type, then restore every type without changing the status filter.
		const canvas = within(canvasElement)
		await userEvent.click(canvas.getByRole("button", { name: "Filter: All" }))
		const group = within(await findVisibleByRole("group", { name: "Issue type" }))
		await userEvent.click(group.getByText("Hot-path I/O"))
		await expect(group.getByRole("button", { name: "Database queries" })).toHaveAttribute("aria-pressed", "true")
		await expect(group.getByRole("button", { name: "Memory and allocation" })).toHaveAttribute("aria-pressed", "true")
		await expect(canvas.queryByText(/The PDF renders/)).toBeNull()
		await userEvent.click(group.getByText("Hot-path I/O"))
		await userEvent.keyboard("{Escape}")
		await checkIssuePopup(canvasElement, "Cart totals read each product in its own query", "Database queries")
	},
	render: function PerformanceFilterExample(args) {
		const findingsState = useInspectionIssueFiltersStory("performance")
		return <InspectionTopicSectionExample {...args} inspectionKind="performance" findingsState={findingsState} />
	},
}

// the Quality list reuses the same filter menu and issue rows
export const QualitySort: Story = {
	render: function QualitySortExample(args) {
		const findingsState = useInspectionIssueFiltersStory("quality")
		return <InspectionTopicSectionExample {...args} inspectionKind="quality" findingsState={findingsState} />
	},
	play: async ({ canvasElement }) => {
		// switch to the newer issue and confirm that the selection is announced
		const canvas = within(canvasElement)
		await userEvent.click(canvas.getByRole("button", { name: "Sort: Impact" }))
		await userEvent.click(await findVisibleByRole("button", { name: "Newest" }))
		await expect(canvas.getByRole("button", { name: "Sort: Newest" })).toBeVisible()
		await userEvent.click(await findVisibleByRole("button", { name: "Impact" }))
		await userEvent.keyboard("{Escape}")
		await checkIssuePopup(canvasElement, "Two checkout paths calculate different totals", "Duplication")
	},
}

// Compare a fixed issue with full coverage to one with a missing case.
export const ProofTests: Story = {
	args: { findingsState: SECURITY_PROOF_STORY },
	render: (args) => <InspectionTopicSectionExample {...args} inspectionKind="security" />,
}

// the Security list filters by its own subjects with the same menu, and has its README badge
export const SecurityFilter: Story = {
	render: function SecurityFilterExample(args) {
		const findingsState = useInspectionIssueFiltersStory("security")
		return <InspectionTopicSectionExample {...args} inspectionKind="security" findingsState={findingsState} />
	},
	play: async ({ canvasElement }) => {
		// the Security badge, then narrow the list to Access control and restore every subject
		const canvas = within(canvasElement)
		await expect(canvas.getByRole("button", { name: "Open Security badge options" })).toBeVisible()
		await userEvent.click(canvas.getByRole("button", { name: "Filter: All" }))
		const issueTypeGroup = within(await findVisibleByRole("group", { name: "Issue type" }))
		await userEvent.click(issueTypeGroup.getByText("Injection"))
		await expect(canvas.queryByText(/Order search builds its query/)).toBeNull()
		await expect(canvas.getByText(/another account's invoice/)).toBeVisible()
		await userEvent.click(issueTypeGroup.getByText("Injection"))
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
		await expect(canvas.getByRole("button", { name: "Open Performance badge options" })).toBeVisible()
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
	inspectionKind?: "performance" | "quality" | "upgrades" | "security"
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
				titleAside={
					<InspectionReadmeBadge
						{...toInspectionReadmeBadgeStory(inspectionKind)}
						elements={INSPECTION_README_BADGE_ELEMENTS}
					/>
				}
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
					<InspectionReportButton
						{...toInspectionStoryReport(inspectionKind)}
						canFixAll={canReadFixPrompts}
						onOpenSubject={findingsState.showSubject}
						isPackageCoverageIncomplete={findingsState.isPackageCoverageIncomplete}
						packageCoverageGaps={findingsState.isPackageCoverageIncomplete ? STORY_PACKAGE_COVERAGE_GAPS : undefined}
					/>
				}
				elements={INSPECTION_FINDINGS_LIST_ELEMENTS}
			/>
		</div>
	)
}

// The same Issues card opens Report even when this read only collected package evidence.
export const TechStack: Story = {
	play: async ({ canvasElement, args }) => {
		// Package changes open in Issues. Report holds the scores.
		const canvas = within(canvasElement)
		await expect(canvas.queryByPlaceholderText("Search packages")).toBeNull()
		await userEvent.click(canvas.getByRole("button", { name: "Report" }))
		const dialog = within(await findVisibleByRole("dialog", { name: "Tech Stack inspection report" }))
		await expect(dialog.queryByPlaceholderText("Search packages")).toBeNull()
		await userEvent.keyboard("{Escape}")
		if (args.canReadFixPrompts && !args.findingsState.inspectionPackageChanges) {
			await checkIssuePopup(canvasElement, "page-kit 1.0.0 is deprecated.", "Deprecations", "The dependency")
		}
	},
	render: function TechStackExample(args) {
		const state = useTechStackStoryState(args.findingsState)
		return <InspectionTopicSectionExample {...args} inspectionKind="upgrades" findingsState={state} />
	},
}
export const TechStackVisitor: Story = {
	...TechStack,
	args: { canReadFixPrompts: false },
}
export const TechStackPartial: Story = {
	...TechStack,
	args: { findingsState: toStoryFindingsState({ isPackageCoverageIncomplete: true }) },
}
export const TechStackEmpty: Story = {
	...TechStack,
	args: { findingsState: { ...toStoryFindingsState(), inspectionPackageChanges: [] } },
}

// a complete, a partial and an ungraded report's README badges show the score or the issue count and never say partial
export const ReadmeBadges: Story = {
	play: async ({ canvasElement }) => {
		// each badge draws its own text and no partial marker
		const badgeImageSources = [...canvasElement.querySelectorAll("img")].map((badgeImage) =>
			decodeURIComponent(badgeImage.src),
		)
		await expect(badgeImageSources).toHaveLength(INSPECTION_README_BADGE_STORY_REPORTS.length)
		for (const [index, { badgeText }] of INSPECTION_README_BADGE_STORY_REPORTS.entries()) {
			await expect(badgeImageSources[index]).toContain(`>${badgeText}</text>`)
			await expect(badgeImageSources[index]).not.toContain("partial")
		}
	},
	render: () => (
		<div className="flex flex-wrap gap-3">
			{INSPECTION_README_BADGE_STORY_REPORTS.map(({ reportState, score, partialOpenCount }) => (
				<InspectionReadmeBadge
					key={reportState}
					{...toInspectionReadmeBadgeStory("performance")}
					score={score}
					partialOpenCount={partialOpenCount}
					elements={INSPECTION_README_BADGE_ELEMENTS}
				/>
			))}
		</div>
	),
}

// the accessible name of the Your topics section's page numbers
const YOUR_TOPICS_PAGES_LABEL = `${TOPICS_PAGE_SECTION_TITLES.yours} pages`

// an inspection Topic's row on the Topics page keeps its issue pages inside the issue card, apart from the section's
// pages under the last row
export const TopicsFeedRow: Story = {
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const issueCard = canvas.getByRole("navigation", { name: "Issue pages" }).closest(".shadow-raised")
		await expect(issueCard).toContainElement(canvas.getByRole("button", { name: "Filter: All" }))
		await expect(issueCard).not.toContainElement(canvas.getByRole("navigation", { name: YOUR_TOPICS_PAGES_LABEL }))
	},
	render: ({ findingsState, canRate, canReadFixPrompts, canUpdateInspectionFindings }) => (
		<div className="max-w-2xl">
			<InspectionFindingsList
				findingsState={findingsState}
				inspectionKind="performance"
				canRate={canRate}
				canReadFixPrompts={canReadFixPrompts}
				canUpdateInspectionFindings={canUpdateInspectionFindings}
				elements={INSPECTION_TOPIC_FINDINGS_ELEMENTS}
			/>
			<Pagination ariaLabel={YOUR_TOPICS_PAGES_LABEL} pageNumber={1} pageCount={6} onOpenPage={() => undefined} />
		</div>
	),
}
