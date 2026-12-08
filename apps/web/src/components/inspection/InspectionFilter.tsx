import {
	type InspectionFilterElements,
	type InspectionFilterProps,
	InspectionFilter as SharedInspectionFilter,
} from "@carlnotes/core/components/InspectionFilter"
import { cn } from "@carlnotes/nightshift/classNames"
import { Check, ChevronDown, SlidersHorizontal } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { SELECT_TRIGGER_CLASS } from "@/components/primitives/select"
import { MENU_OPTION_CLASS, MENU_OPTION_SELECTED_CLASS } from "@/lib/styleClasses"
/** Shared inspection choices in the platform's popover. */
export function InspectionFilter(props: InspectionFilterProps) {
	return <SharedInspectionFilter {...props} elements={ELEMENTS} />
}

const ELEMENTS: InspectionFilterElements = {
	Menu: ({ label, buttonLabel, valueLabel, children }) => (
		<Popover>
			<PopoverTrigger data-size="sm" aria-label={`${buttonLabel}: ${valueLabel}`} className={SELECT_TRIGGER_CLASS}>
				<SlidersHorizontal className="text-muted-foreground size-4" />
				<span>{buttonLabel}</span>
				<ChevronDown className="size-4 opacity-50" />
			</PopoverTrigger>
			<PopoverContent align="start" className="w-44" bodyClassName="p-1">
				<fieldset aria-label={label}>{children}</fieldset>
			</PopoverContent>
		</Popover>
	),
	Choice: ({ label, isSelected, onSelect }) => (
		<button
			type="button"
			aria-pressed={isSelected}
			onClick={onSelect}
			className={cn(MENU_OPTION_CLASS, isSelected && MENU_OPTION_SELECTED_CLASS)}
		>
			<span className="flex-1 text-left">{label}</span>
			{isSelected && <Check className="size-4" />}
		</button>
	),
}
