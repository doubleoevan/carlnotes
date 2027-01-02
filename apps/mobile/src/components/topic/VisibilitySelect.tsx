import { nonPublicVisibilities, type Visibility, visibilities } from "@carlnotes/contracts/enums"
import { toInspectionVisibilityMessage } from "@carlnotes/core/lib/newInspection"
import { cn } from "@carlnotes/nightshift/classNames"
import { Globe, Lock, Mail } from "lucide-react-native"
import { View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Text } from "@/components/primitives/text"

// the icon of each visibility
export const VISIBILITY_ICONS = { private: Lock, public: Globe, invite: Mail }

/**
 * A Topic's visibility field, as the web's: its label over a native choice of each allowed visibility with its icon.
 */
export function VisibilitySelect({
	visibility,
	isDisabled,
	isInspection,
	isPrivateRepository,
	isSecurityInspection,
	className,
	onChange,
}: {
	visibility: Visibility
	isDisabled?: boolean
	isInspection?: boolean
	isPrivateRepository?: boolean
	isSecurityInspection?: boolean
	className?: string
	onChange: (visibility: Visibility) => void
}) {
	// Both restrictions exclude public visibility. The selected kind takes precedence in the note.
	const options = isPrivateRepository || isSecurityInspection ? nonPublicVisibilities : visibilities
	const message = toInspectionVisibilityMessage(isPrivateRepository, isSecurityInspection)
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
