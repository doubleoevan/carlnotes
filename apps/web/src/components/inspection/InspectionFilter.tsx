import {
	type FilterChoiceIcon,
	type InspectionFilterElements,
	type InspectionFilterProps,
	InspectionFilter as SharedInspectionFilter,
} from "@carlnotes/core/components/InspectionFilter"
import { cn } from "@carlnotes/nightshift/classNames"
import {
	ArrowUpDown,
	CalendarClock,
	CalendarDays,
	Check,
	ChevronDown,
	Clock,
	Coffee,
	type LucideIcon,
	Package,
	PawPrint,
	SlidersHorizontal,
} from "lucide-react"
import { InspectionIcon } from "@/components/inspection/inspectionIcon"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { SELECT_TRIGGER_CLASS } from "@/components/primitives/select"
import { MENU_OPTION_CLASS, MENU_OPTION_SELECTED_CLASS, PLAIN_PAGE_SELECT_CLASS } from "@/lib/styleClasses"
/** Shared inspection choices in the platform's popover. */
export function InspectionFilter(props: InspectionFilterProps) {
	return <SharedInspectionFilter {...props} elements={inspectionFilterElements} />
}

// the checklist menu's popover, divider and checked rows, which the calendar's Filters menu takes too
export const inspectionFilterElements: InspectionFilterElements = {
	// the menu's button, plain on a page's row of buttons with its icon alone in the highlight color
	Menu: ({ label, buttonLabel, valueLabel, triggerVariant, children }) => (
		<Popover>
			<PopoverTrigger
				data-size={triggerVariant === "plain" ? "default" : "sm"}
				aria-label={`${buttonLabel}: ${valueLabel}`}
				className={cn(SELECT_TRIGGER_CLASS, triggerVariant === "plain" && PLAIN_PAGE_SELECT_CLASS)}
			>
				{buttonLabel === "Sort" ? (
					<ArrowUpDown className="text-muted-foreground size-4" />
				) : (
					<SlidersHorizontal className="text-muted-foreground size-4" />
				)}
				<span>{buttonLabel}</span>
				<ChevronDown className="size-4 opacity-50" />
			</PopoverTrigger>
			<PopoverContent
				align="start"
				className="w-44 has-[fieldset_fieldset]:w-72 max-w-[calc(100vw-2rem)]"
				bodyClassName="p-1"
			>
				<fieldset aria-label={label}>{children}</fieldset>
			</PopoverContent>
		</Popover>
	),
	Group: ({ label, children }) => (
		<>
			<hr className="border-border my-1" />
			<fieldset aria-label={label}>
				<div className="text-muted-foreground px-2 py-1 text-xs">{label}</div>
				{children}
			</fieldset>
		</>
	),
	Choice: ({ label, isSelected, onSelect, count, icon }) => (
		<button
			type="button"
			aria-label={label}
			aria-description={count === undefined ? undefined : `${count} ${count === 1 ? "issue" : "issues"}`}
			aria-pressed={isSelected}
			onClick={onSelect}
			className={cn(MENU_OPTION_CLASS, isSelected && MENU_OPTION_SELECTED_CLASS)}
		>
			<FilterChoiceIconMark icon={icon} />
			<span className="flex-1 text-left">{label}</span>
			{count !== undefined && <span className="text-muted-foreground text-xs tabular-nums">{count}</span>}
			<span className="size-4 shrink-0">{isSelected && <Check className="size-4" />}</span>
		</button>
	),
}

// a choice's named icons, the same ones the user menu, the Topic image and the follow action draw
const FILTER_CHOICE_ICONS: Record<Exclude<FilterChoiceIcon, "🚀">, LucideIcon> = {
	clock: Clock,
	calendarDays: CalendarDays,
	calendarClock: CalendarClock,
	brews: Coffee,
	inspection: InspectionIcon,
	skill: Package,
	followed: PawPrint,
}

// a choice's icon, or its emoji
function FilterChoiceIconMark({ icon }: { icon: FilterChoiceIcon | undefined }) {
	if (!icon) {
		return null
	}
	if (icon === "🚀") {
		return (
			<span aria-hidden className="grid size-4 place-items-center text-sm leading-none">
				{icon}
			</span>
		)
	}
	const Icon = FILTER_CHOICE_ICONS[icon]
	return <Icon className="size-4 text-muted-foreground" />
}
