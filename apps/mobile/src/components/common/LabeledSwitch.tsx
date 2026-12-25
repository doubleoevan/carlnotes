import { View } from "react-native"
import { PreferenceSwitch } from "@/components/common/PreferenceSwitch"
import { Text } from "@/components/primitives/text"

/**
 * Shows a switch with its label after it. A press on the switch turns it.
 */
export function LabeledSwitch({
	label,
	isChecked,
	isDisabled,
	onChange,
}: {
	label: string
	isChecked: boolean
	isDisabled?: boolean
	onChange: (isChecked: boolean) => void
}) {
	return (
		<View className="flex-row items-center gap-2">
			<PreferenceSwitch label={label} isChecked={isChecked} isDisabled={isDisabled} onChange={onChange} />
			<Text>{label}</Text>
		</View>
	)
}
