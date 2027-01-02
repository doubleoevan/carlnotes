import { View } from "react-native"
import { PreferenceSwitch } from "@/components/common/PreferenceSwitch"
import { Text } from "@/components/primitives/text"

/**
 * Shows a switch with its label after it, and a line of detail below the label. A press on the switch turns it.
 */
export function LabeledSwitch({
	label,
	detail,
	isChecked,
	isDisabled,
	onChange,
}: {
	label: string
	detail?: string
	isChecked: boolean
	isDisabled?: boolean
	onChange: (isChecked: boolean) => void
}) {
	return (
		<View className="flex-row items-center gap-2">
			<PreferenceSwitch label={label} isChecked={isChecked} isDisabled={isDisabled} onChange={onChange} />
			<View className="shrink">
				<Text>{label}</Text>
				{detail && <Text className="text-sm text-muted-foreground">{detail}</Text>}
			</View>
		</View>
	)
}
