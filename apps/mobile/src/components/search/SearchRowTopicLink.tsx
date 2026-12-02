import { AnchorLink } from "@/components/common/AnchorLink"
import { toTouchTargetHitSlop } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
// let attribution open its Topic without opening the surrounding finding sheet
export function SearchRowTopicLink({ topic }: { topic: { id: string; name: string } }) {
	return (
		<AnchorLink
			href={{ pathname: "/topics/[topicId]", params: { topicId: topic.id } }}
			accessibilityLabel={`Open topic ${topic.name}`}
			onPress={(event) => event.stopPropagation()}
			hitSlop={toTouchTargetHitSlop(20)}
			className="-ml-0.5 py-0.5"
		>
			{/* the dot stays with the topic's name when the line wraps, and the margin evens the line's gap with a space */}
			<Text className="text-xs text-muted-foreground">
				{"· "}
				<Text className="text-xs text-link">{topic.name}</Text>
			</Text>
		</AnchorLink>
	)
}
