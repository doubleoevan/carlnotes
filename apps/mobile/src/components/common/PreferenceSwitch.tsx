import { colors } from "@carlnotes/nightshift/colors"
import { Pressable, Switch } from "react-native"
import { useColorMode } from "@/theme"

/**
 * Gives the native switch Nightshift's orange selected state and a platform-sized touch target. The native switch
 * takes touches only inside its own frame, so a press on the row around it turns it too.
 */
export function PreferenceSwitch({
	label,
	isChecked,
	isDisabled = false,
	onChange,
}: {
	label: string
	isChecked: boolean
	isDisabled?: boolean
	onChange: (isChecked: boolean) => void
}) {
	const colorMode = useColorMode()
	return (
		<Pressable
			className="min-h-12 justify-center"
			accessible={false}
			disabled={isDisabled}
			onPress={() => onChange(!isChecked)}
		>
			<Switch
				accessibilityLabel={label}
				value={isChecked}
				disabled={isDisabled}
				onValueChange={onChange}
				trackColor={{ false: colors.input[colorMode], true: colors.primary[colorMode] }}
				thumbColor={colors.card[colorMode]}
			/>
		</Pressable>
	)
}
