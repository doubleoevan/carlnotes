import { nonPublicVisibilities, type Visibility, visibilities } from "@carlnotes/contracts/enums"
import { NEW_INSPECTION_COPY } from "@carlnotes/core/lib/newInspection"
import { cn } from "@carlnotes/nightshift/classNames"
import { View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Text } from "@/components/primitives/text"
import { VISIBILITY_ICONS } from "./TopicInfo"

/**
 * A Topic's visibility field, as the web's: its label over a native choice of each allowed visibility with its icon.
 */
export function VisibilitySelect({
	visibility,
	isDisabled,
	isInspection,
	isPrivateRepository,
	className,
	onChange,
}: {
	visibility: Visibility
	isDisabled?: boolean
	isInspection?: boolean
	isPrivateRepository?: boolean
	className?: string
	onChange: (visibility: Visibility) => void
}) {
	const options = isPrivateRepository ? nonPublicVisibilities : visibilities
	const message = isPrivateRepository ? NEW_INSPECTION_COPY.privateVisibility : NEW_INSPECTION_COPY.publicVisibility
	return (
		<View className={cn("gap-2", className)}>
			<Text className="text-sm font-medium">Visibility</Text>
			<View className="flex-row items-center gap-3">
				<View className={isInspection ? "w-32" : "flex-1"}>
					<ChoiceSelect
						label="Visibility"
						value={visibility}
						options={options.map((value) => ({ value, label: value, icon: VISIBILITY_ICONS[value] }))}
						isDisabled={isDisabled}
						onChange={(value) => onChange(value as Visibility)}
					/>
				</View>
				{isInspection && <Text className="flex-1 text-sm text-link">{message}</Text>}
			</View>
		</View>
	)
}
