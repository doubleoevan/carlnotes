import {
	TopicInfoSection as SharedTopicInfoSection,
	type TopicInfoSectionElements,
	type TopicInfoSectionProps,
} from "@carlnotes/core/components/TopicInfoSection"
import { Text, View } from "react-native"
import { toTypeRoleStyle } from "@/typeRoleStyles"

// native labels use the same Nightshift type role as the browser
const ELEMENTS: TopicInfoSectionElements = {
	Row: ({ children, className }) => <View className={className}>{children}</View>,
	Label: ({ children, action }) => (
		<View className="flex-row items-center gap-1">
			<Text
				style={toTypeRoleStyle("sectionLabel")}
				className={action ? "shrink text-muted-foreground" : "flex-1 text-muted-foreground"}
			>
				{children}
			</Text>
			{action}
		</View>
	),
	Content: ({ children }) => <View className="mt-1">{children}</View>,
}

/**
 * Adapts the shared Topic information section to platform elements.
 */
export function TopicInfoSection(props: TopicInfoSectionProps) {
	return <SharedTopicInfoSection {...props} elements={ELEMENTS} />
}
