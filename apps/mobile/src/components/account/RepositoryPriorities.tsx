import {
	type RepositoryPriorityElements,
	RepositoryPriorities as SharedRepositoryPriorities,
} from "@carlnotes/core/components/RepositoryPriorities"
import { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { ACCOUNT_FIELD_ELEMENTS } from "./AccountFields"

export function RepositoryPriorities({ ownerId }: { ownerId: string }) {
	return <SharedRepositoryPriorities ownerId={ownerId} elements={repositoryPriorityElements} />
}
export const repositoryPriorityElements: RepositoryPriorityElements = {
	Panel: ({ children }) => (
		<ACCOUNT_FIELD_ELEMENTS.Card>
			<View className="gap-3">{children}</View>
		</ACCOUNT_FIELD_ELEMENTS.Card>
	),
	Row: ({ children }) => <View className="flex-row flex-wrap items-center gap-2">{children}</View>,
	Heading: ACCOUNT_FIELD_ELEMENTS.Heading,
	Name: ({ children }) => <Text className="min-w-0 flex-1">{children}</Text>,
	Note: ({ children }) => <Text className="text-sm text-muted-foreground">{children}</Text>,
	Action: ({ label, accessibleName, isHighlighted, disabled, onPress }) => (
		<Button
			variant={isHighlighted ? "default" : "outline"}
			size={isHighlighted ? "default" : "sm"}
			accessibilityLabel={accessibleName ?? label}
			disabled={disabled}
			onPress={onPress}
		>
			<Text>{label}</Text>
		</Button>
	),
}
