import {
	type InspectionFilterElements,
	type InspectionFilterProps,
	InspectionFilter as SharedInspectionFilter,
} from "@carlnotes/core/components/InspectionFilter"
import { cn } from "@carlnotes/nightshift/classNames"
import { ArrowUpDown, Check, ChevronDown, Clock, SlidersHorizontal } from "lucide-react"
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
			{icon === "clock" ? (
				<Clock className="size-4 text-muted-foreground" />
			) : (
				icon && (
					<span aria-hidden className="grid size-4 place-items-center text-sm leading-none">
						{icon}
					</span>
				)
			)}
			<span className="flex-1 text-left">{label}</span>
			{count !== undefined && <span className="text-muted-foreground text-xs tabular-nums">{count}</span>}
			<span className="size-4 shrink-0">{isSelected && <Check className="size-4" />}</span>
		</button>
	),
}
