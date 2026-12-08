import {
	type InspectionFilterElements,
	type InspectionFilterProps,
	InspectionFilter as SharedInspectionFilter,
} from "@carlnotes/core/components/InspectionFilter"
import { cn } from "@carlnotes/nightshift/classNames"
import { ChevronDown, SlidersHorizontal } from "lucide-react-native"
import { type ComponentRef, useRef, useState } from "react"
import { Pressable, type View } from "react-native"
import { FilterChoice } from "@/components/common/FilterChoice"
import { Sheet } from "@/components/common/Sheet"
import { Icon } from "@/components/primitives/icon"
import { SELECT_TRIGGER_CLASS } from "@/components/primitives/select"
import { Text } from "@/components/primitives/text"
/** Shared inspection choices in the platform's sheet. */
export function InspectionFilter(props: InspectionFilterProps) {
	return <SharedInspectionFilter {...props} elements={ELEMENTS} />
}

const ELEMENTS: InspectionFilterElements = {
	Choice: FilterChoice,
	Menu: ({ label, buttonLabel, valueLabel, children }) => {
		// whether the sheet is open, and the button that focus returns to as it closes
		const [isOpen, setIsOpen] = useState(false)
		const triggerRef = useRef<ComponentRef<typeof View>>(null)
		return (
			<>
				<Pressable
					ref={triggerRef}
					accessibilityRole="button"
					accessibilityLabel={buttonLabel}
					accessibilityValue={{ text: valueLabel }}
					accessibilityState={{ expanded: isOpen }}
					onPress={() => setIsOpen(true)}
					className={cn(SELECT_TRIGGER_CLASS, "min-w-0 px-2")}
				>
					<Icon as={SlidersHorizontal} className="size-4 text-muted-foreground" />
					<Text numberOfLines={1} className="shrink text-sm">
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
