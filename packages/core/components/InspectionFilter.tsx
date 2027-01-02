import type { InspectionIssueType } from "@carlnotes/contracts/inspectionFindings"
import type { TopicKindIcon } from "@carlnotes/contracts/topicKinds"
import type { ComponentType, ReactNode } from "react"
import type { DashboardChoice, DashboardSelectProps } from "../lib/dashboardCharts"
import { visitAction } from "../lib/visitActions"

// a menu of choices any of which may be checked: its name, its button's word, and the checked choices' labels
export type InspectionFilterProps = {
	label: string
	buttonLabel: string
	valueLabel: string
	counts?: Record<string, number>
	values: string[]
	choices: (DashboardChoice<string> & { sortIcon?: "clock" | "🚀" })[]
	onToggle: (value: string) => void
	issueTypes?: {
		choices: { value: InspectionIssueType; label: string }[]
		selected: InspectionIssueType[]
		onToggle: (value: InspectionIssueType) => void
	}
}

// the menu, whose button is the standard field or, on a page's row of buttons, the plain page button, a group under a
// divider, and a choice with its check
// a choice's icon by name, which each app draws, or an emoji in its place
export type FilterChoiceIcon = "clock" | "calendarDays" | "calendarClock" | "followed" | "🚀" | TopicKindIcon

export type InspectionFilterElements = {
	Menu: ComponentType<
		Pick<InspectionFilterProps, "label" | "buttonLabel" | "valueLabel"> & {
			triggerVariant?: DashboardSelectProps["triggerVariant"]
			children: ReactNode
		}
	>
	Group: ComponentType<{ label: string; children: ReactNode }>
	Choice: ComponentType<{
		icon?: FilterChoiceIcon
		count?: number
		label: string
		isSelected: boolean
		onSelect: () => void
	}>
}

/** Keep the Issues and Codebase checklist menus open while changing the checked choices. */
export function InspectionFilter({
	elements: { Menu, Choice, Group },
	issueTypes,
	counts: filterCounts,
	choices: filterChoices,
	values: selectedFilterValues,
	onToggle: toggleInspectionFilter,
	...menu
}: InspectionFilterProps & { elements: InspectionFilterElements }) {
	return (
		<Menu {...menu}>
			{filterChoices.map((filterChoice) => (
				<Choice
					key={filterChoice.value}
					icon={filterChoice.sortIcon}
					count={filterCounts ? (filterCounts[filterChoice.value] ?? 0) : undefined}
					label={filterChoice.label}
					isSelected={selectedFilterValues.includes(filterChoice.value)}
					onSelect={() => {
						visitAction("visit_inspection_filter_changed", { kind: "status" })
						toggleInspectionFilter(filterChoice.value)
					}}
				/>
			))}
			{issueTypes && (
				<Group label="Issue type">
					{issueTypes.choices.map(({ value: issueTypeValue, label: issueTypeLabel }) => (
						<Choice
							key={issueTypeValue}
							count={filterCounts?.[issueTypeValue] ?? 0}
							label={issueTypeLabel}
							isSelected={!issueTypes.selected.length || issueTypes.selected.includes(issueTypeValue)}
							onSelect={() => {
								visitAction("visit_inspection_filter_changed", { kind: "issueType" })
								issueTypes.onToggle(issueTypeValue)
							}}
						/>
					))}
				</Group>
			)}
		</Menu>
	)
}
