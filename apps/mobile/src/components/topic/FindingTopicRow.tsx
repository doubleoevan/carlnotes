// the app's row of a Topic in a Finding's popup
import {
	type FindingTopicRowElements,
	type FindingTopicRowProps,
	FindingTopicRow as SharedFindingTopicRow,
} from "@carlnotes/core/components/FindingTopicRow"
import { Text, View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { PodcastEpisodePlayButton } from "@/components/podcast/PodcastEpisodePlayButton"
import { PodcastEpisodeVideoButton } from "@/components/podcast/PodcastEpisodeVideoButton"
import { toTouchTargetHitSlop } from "@/components/primitives/button"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import { TopicImageLink } from "./TopicImageLink"

const FINDING_TOPIC_ROW_ELEMENTS: FindingTopicRowElements = {
	Group: ({ className, children }) => <View className={className}>{children}</View>,
	ImageLink: TopicImageLink,
	NameLink: ({ path, name, onOpen }) => (
		<AnchorLink
			href={path}
			accessibilityLabel={`Open ${name}`}
			onPress={onOpen}
			hitSlop={toTouchTargetHitSlop(20)}
			className="shrink active:opacity-75"
		>
			<Text style={toTypeRoleStyle("label")} className="text-link">
				{name}
			</Text>
		</AnchorLink>
	),
	PlayButton: PodcastEpisodePlayButton,
	VideoButton: PodcastEpisodeVideoButton,
}

/**
 * Shows a Topic in a Finding's popup: its image, its name, its play button and film button, and its byline.
 */
export function FindingTopicRow(props: FindingTopicRowProps) {
	return <SharedFindingTopicRow {...props} elements={FINDING_TOPIC_ROW_ELEMENTS} />
}
