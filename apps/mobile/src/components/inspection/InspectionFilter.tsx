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
	ChevronDown,
	Clock,
	Coffee,
	type LucideIcon,
	Package,
	PawPrint,
	SlidersHorizontal,
} from "lucide-react-native"
import { type ComponentRef, useRef, useState } from "react"
import { Pressable, View } from "react-native"
import { FilterChoice } from "@/components/common/FilterChoice"
import { Sheet } from "@/components/common/Sheet"
import { InspectionIcon } from "@/components/inspection/inspectionIcon"
import { Icon } from "@/components/primitives/icon"
import { SELECT_TRIGGER_CLASS } from "@/components/primitives/select"
import { Text } from "@/components/primitives/text"
import { PLAIN_PAGE_BUTTON_CLASS, PLAIN_PAGE_BUTTON_TEXT_CLASS } from "@/pageButtonClasses"
/** Shared inspection choices in the platform's sheet. */
export function InspectionFilter(props: InspectionFilterProps) {
	return <SharedInspectionFilter {...props} elements={inspectionFilterElements} />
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

// the checklist menu's sheet, divider and checked rows, which the calendar's Filters menu takes too
export const inspectionFilterElements: InspectionFilterElements = {
	Choice: ({ icon, ...choice }) => (
		<FilterChoice {...choice} icon={icon === "🚀" || !icon ? icon : FILTER_CHOICE_ICONS[icon]} />
	),
	Group: ({ label, children }) => (
		<View className="mt-1 border-t border-border pt-1" accessibilityLabel={label}>
			<Text className="px-2 py-1 text-xs text-muted-foreground">{label}</Text>
			{children}
		</View>
	),
	Menu: ({ label, buttonLabel, valueLabel, triggerVariant, children }) => {
		// whether the sheet is open, the button that focus returns to as it closes, and whether that button is the
		// plain page button with its icon alone in the highlight color
		const [isOpen, setIsOpen] = useState(false)
		const triggerRef = useRef<ComponentRef<typeof View>>(null)
		const isPlain = triggerVariant === "plain"
		return (
			<>
				<Pressable
					ref={triggerRef}
					accessibilityRole="button"
					accessibilityLabel={buttonLabel}
					accessibilityValue={{ text: valueLabel }}
					accessibilityState={{ expanded: isOpen }}
					onPress={() => setIsOpen(true)}
					className={cn(SELECT_TRIGGER_CLASS, "min-w-0 px-2", isPlain && PLAIN_PAGE_BUTTON_CLASS)}
				>
					<Icon
						as={buttonLabel === "Sort" ? ArrowUpDown : SlidersHorizontal}
						className="size-4 text-muted-foreground"
					/>
					<Text numberOfLines={1} className={cn("shrink text-sm", isPlain && PLAIN_PAGE_BUTTON_TEXT_CLASS)}>
						{buttonLabel}
					</Text>
					<Icon as={ChevronDown} className="size-4 text-muted-foreground" />
				</Pressable>
				{isOpen && (
					<Sheet title={label} triggerRef={triggerRef} onClose={() => setIsOpen(false)}>
						{children}
					</Sheet>
				)}
			</>
		)
	},
}
