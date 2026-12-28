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
import type { Meta, StoryObj } from "@storybook/react-native"
import { ScrollView, View } from "react-native"
import { Pagination } from "@/components/common/Pagination"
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
// and after a failed Inspection. a row opens its popup in a sheet. the calls change nothing and reach no api
const meta = {
	title: "Inspection/InspectionTopicSection",
	component: InspectionTopicSectionExample,
	parameters: { webReference: "apps/web/src/components/inspection/InspectionTopicSection.tsx" },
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

// Exercise status and issue type together without a live repository.
export const PerformanceFilter: Story = {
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
}
export const Editor: Story = {}
export const FixPromptReader: Story = { args: { canUpdateInspectionFindings: false, canEdit: false } }
export const Visitor: Story = { args: { canReadFixPrompts: false, canUpdateInspectionFindings: false, canEdit: false } }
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
export const Paused: Story = { args: { inspectionRepository: INSPECTION_STORY_PAUSED_REPOSITORY } }
export const Failed: Story = { args: { inspectionRepository: INSPECTION_STORY_FAILED_REPOSITORY } }

// the repository line and the lines above the list, with the Fix Prompt the screen gives each open or reopened
// finding's popup and the Inspection report button at the card's top right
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
		<ScrollView contentContainerClassName="p-4">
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
		</ScrollView>
	)
}

// The same Issues card opens Report even when this read only collected package evidence.
export const TechStack: Story = {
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
	render: () => (
		<View className="flex-row flex-wrap gap-3 p-4">
			{INSPECTION_README_BADGE_STORY_REPORTS.map(({ reportState, score, partialOpenCount }) => (
				<InspectionReadmeBadge
					key={reportState}
					{...toInspectionReadmeBadgeStory("performance")}
					score={score}
					partialOpenCount={partialOpenCount}
					elements={INSPECTION_README_BADGE_ELEMENTS}
				/>
			))}
		</View>
	),
}

// an inspection Topic's row on the Topics screen keeps its issue pages inside the issue card, apart from the section's
// pages under the last row
export const TopicsFeedRow: Story = {
	render: ({ findingsState, canRate, canReadFixPrompts, canUpdateInspectionFindings }) => (
		<ScrollView contentContainerClassName="py-4">
			<InspectionFindingsList
				findingsState={findingsState}
				inspectionKind="performance"
				canRate={canRate}
				canReadFixPrompts={canReadFixPrompts}
				canUpdateInspectionFindings={canUpdateInspectionFindings}
				elements={INSPECTION_TOPIC_FINDINGS_ELEMENTS}
			/>
			<Pagination label="Topic feed pages" pageNumber={1} pageCount={6} onOpenPage={() => undefined} />
		</ScrollView>
	),
}
