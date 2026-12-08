import {
	type InspectionProviderElements,
	InspectionProviderSettings as SharedInspectionProviderSettings,
} from "@carlnotes/core/components/InspectionProviderSettings"
import { View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"
import { repositoryPriorityElements } from "./RepositoryPriorities"

const elements: InspectionProviderElements = {
	...repositoryPriorityElements,
	Choice: ChoiceSelect,
	MonthlyLimit: ({ label, currencySymbol, placeholder, value, onChange }) => (
		<View className="flex-row items-center gap-2">
			<Text className="shrink text-sm">{label}</Text>
			<Text className="-mr-1 text-sm">{currencySymbol}</Text>
			<SessionTextInput
				label={label}
				isLabelVisible={false}
				className="w-32 px-2 tabular-nums"
				keyboardType="decimal-pad"
				placeholder={placeholder}
				value={value}
				onChangeText={onChange}
			/>
		</View>
	),
	Field: ({ label, secret, value, onChange, action, placeholder }) => (
		<View className="flex-row items-end gap-2">
			<View className="min-w-0 max-w-sm flex-1">
				<SessionTextInput
					label={label}
					value={value}
					secureTextEntry={secret}
					isLabelVisible={!placeholder}
					placeholder={placeholder}
					onChangeText={onChange}
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect={false}
				/>
			</View>
			{action}
		</View>
	),
}
export function InspectionProviderSettings({ ownerId }: { ownerId: string }) {
	return <SharedInspectionProviderSettings elements={elements} ownerId={ownerId} />
}
