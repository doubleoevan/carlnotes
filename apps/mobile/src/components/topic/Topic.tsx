import { toTopicPath } from "@carlnotes/contracts/seo"
import type { TopicDetails } from "@carlnotes/contracts/topics"
import { cn } from "@carlnotes/nightshift/classNames"
import { Text as NativeText, View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { PageUpdateCountBadge } from "@/components/common/UpdateCountBadge"
import { PodcastEpisodePlayButton } from "@/components/podcast/PodcastEpisodePlayButton"
import { toTouchTargetHitSlop } from "@/components/primitives/button"
import { ShareTopic } from "@/components/share/ShareTopic"
import { LIST_TOPIC_IMAGE_CLASS } from "@/topicImageClasses"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import { TopicByline } from "./TopicByline"
import { TopicImageLink } from "./TopicImageLink"
import { TopicInfoButton } from "./TopicInfo"
import { TopicTags } from "./TopicTags"

/**
 * Matches the web Topic heading, attribution, unread count, share action, and tags. The first topic in a section sits
 * as far below the section's title as the title sits below the line above it.
 */
export function Topic({ topic, isFirstInSection = false }: { topic: TopicDetails; isFirstInSection?: boolean }) {
	// match the web's leading-tight title and extend its touch area without adding padding
	const titleStyle = toTypeRoleStyle("sectionHeading")
	const titleLineHeight = Number(titleStyle.fontSize) * 1.25
	return (
		<View className={cn("mx-4 mb-4", isFirstInSection ? "mt-2" : "mt-4")}>
			{/* the image at the left edge of the findings card, which opens the topic's screen as the title does, with
			    the title beside it */}
			<View className="flex-row items-start gap-4">
				<TopicImageLink
					isBadgeIconOnly
					inspectionKind={topic.inspectionKind}
					packageSkill={topic.packageSkill}
					image={topic.image}
					size="page"
					name={topic.name}
					className={LIST_TOPIC_IMAGE_CLASS}
					path={toTopicPath(topic)}
				/>
				<View className="min-w-0 flex-1">
					<View className="flex-row flex-wrap items-center gap-x-2">
						<AnchorLink
							href={{ pathname: "/topics/[topicId]", params: { topicId: topic.id } }}
							accessibilityLabel={`Open ${topic.name}`}
							hitSlop={toTouchTargetHitSlop(titleLineHeight + 8)}
							className="min-w-0 shrink justify-center pb-1 active:opacity-75"
						>
							<NativeText
								accessibilityRole="header"
								style={[titleStyle, { lineHeight: titleLineHeight }]}
								className="text-link"
							>
								{topic.name}
							</NativeText>
						</AnchorLink>
						<PageUpdateCountBadge topicId={topic.id} />
						{topic.latestPodcastEpisode ? (
							<PodcastEpisodePlayButton podcastEpisode={topic.latestPodcastEpisode} />
						) : null}
						<TopicInfoButton topic={topic} />
					</View>
				</View>
			</View>
			{/* the tags under the image, wrapping from the left edge as the web's tags do at phone width */}
			<TopicTags tags={topic.tags} />
			{/* the byline under the image at the row's full width, as on the web at phone width, with the unread count and
			    the share action at the right of its row, over the findings card's top right corner */}
			<View className="mt-1.5 flex-row items-center justify-between gap-3">
				<View className="min-w-0 shrink">
					<TopicByline topic={topic} isInset={false} />
				</View>
				<TopicRowActions topic={topic} />
			</View>
		</View>
	)
}

// the plain unread count and the share action, at the right of a Topics row. the touch box reaches into the gaps
// around its row
function TopicRowActions({ topic }: { topic: TopicDetails }) {
	return (
		<View className="-my-2.5 min-h-11 shrink-0 flex-row items-center">
			{topic.newCount > 0 ? (
				<NativeText style={toTypeRoleStyle("label")} className="pr-1 text-badge">
					{topic.newCount} new
				</NativeText>
			) : null}
			<ShareTopic topic={topic} />
		</View>
	)
}
