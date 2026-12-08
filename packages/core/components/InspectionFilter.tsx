import type { ComponentType, ReactNode } from "react"
import type { DashboardChoice } from "../lib/dashboardCharts"

// a menu of choices any of which may be checked: its name, its button's word, and the checked choices' labels
export type InspectionFilterProps = {
	label: string
	buttonLabel: string
	valueLabel: string
	values: string[]
	choices: DashboardChoice<string>[]
	onToggle: (value: string) => void
}

export type InspectionFilterElements = {
	Menu: ComponentType<Pick<InspectionFilterProps, "label" | "buttonLabel" | "valueLabel"> & { children: ReactNode }>
	Choice: ComponentType<{ label: string; isSelected: boolean; onSelect: () => void }>
}

/** Keep the Issues and Codebase checklist menus open while changing the checked choices. */
export function InspectionFilter({
	elements: { Menu, Choice },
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
					label={choice.label}
					isSelected={values.includes(choice.value)}
					onSelect={() => onToggle(choice.value)}
				/>
			))}
		</Menu>
	)
}
