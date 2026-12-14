import type { InspectionIssueType } from "@carlnotes/contracts/inspectionFindings"
import type { ComponentType, ReactNode } from "react"
import type { DashboardChoice } from "../lib/dashboardCharts"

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

export type InspectionFilterElements = {
	Menu: ComponentType<Pick<InspectionFilterProps, "label" | "buttonLabel" | "valueLabel"> & { children: ReactNode }>
	Group: ComponentType<{ label: string; children: ReactNode }>
	Choice: ComponentType<{
		icon?: "clock" | "🚀"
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
	counts,
	choices,
	values,
	onToggle,
	...menu
}: InspectionFilterProps & { elements: InspectionFilterElements }) {
	return (
		<Menu {...menu}>
			{choices.map((choice) => (
				<Choice
					key={choice.value}
					icon={choice.sortIcon}
					count={counts ? (counts[choice.value] ?? 0) : undefined}
					label={choice.label}
					isSelected={values.includes(choice.value)}
					onSelect={() => onToggle(choice.value)}
				/>
			))}
			{issueTypes && (
				<Group label="Issue type">
					{issueTypes.choices.map(({ value, label }) => (
						<Choice
							key={value}
							count={counts?.[value] ?? 0}
							label={label}
							isSelected={!issueTypes.selected.length || issueTypes.selected.includes(value)}
							onSelect={() => issueTypes.onToggle(value)}
						/>
					))}
				</Group>
			)}
		</Menu>
	)
}
