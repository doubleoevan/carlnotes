import { type Visibility, visibilities } from "@carlnotes/contracts/enums"
import { cn } from "@carlnotes/nightshift/classNames"
import { View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Text } from "@/components/primitives/text"
import { VISIBILITY_ICONS } from "./TopicInfo"

/**
 * A Topic's visibility field, as the web's: its label over a native choice of every visibility with its icon.
 */
export function VisibilitySelect({
	visibility,
	isDisabled,
	className,
	onChange,
}: {
	visibility: Visibility
	isDisabled?: boolean
	className?: string
	onChange: (visibility: Visibility) => void
}) {
	return (
		<View className={cn("gap-2", className)}>
			<Text className="text-sm font-medium">Visibility</Text>
			<ChoiceSelect
				label="Visibility"
				value={visibility}
				options={visibilities.map((value) => ({ value, label: value, icon: VISIBILITY_ICONS[value] }))}
				isDisabled={isDisabled}
				onChange={(value) => onChange(value as Visibility)}
			/>
		</View>
	)
}
