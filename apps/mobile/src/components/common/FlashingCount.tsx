import {
	type FlashingCountElements,
	FlashingCount as SharedFlashingCount,
} from "@carlnotes/core/components/FlashingCount"
import { fontFamilies } from "@carlnotes/nightshift/typography"
import { View } from "react-native"
import { Text } from "@/components/primitives/text"
import { FlashingValue } from "./FlashingValue"

/**
 * Keep the label and its live number together as one accessible element.
 */
export function FlashingCount({ label, count }: { label: string; count: number }) {
	return <SharedFlashingCount label={label} count={count} elements={COUNT_ELEMENTS} />
}

const COUNT_ELEMENTS: FlashingCountElements = {
	Display: ({ label, formattedCount, flashKey }) => (
		<View accessible accessibilityLabel={`${label}: ${formattedCount}`} className="flex-row items-center gap-1.5">
			<Text style={{ fontFamily: fontFamilies.display.name }} className="text-sm text-muted-foreground">
				{label}:
			</Text>
			<FlashingValue value={formattedCount} flashKey={flashKey} />
		</View>
	),
}
