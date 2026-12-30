// a Topic Post page's top row: the button its Topic's page leads with on the left, and on the right its author's
// status with Publish, or Share on a published Topic Post
import { authClient } from "@carlnotes/client/authClient"
import { fetchTopicPage } from "@carlnotes/client/topicClient"
import type { TopicPageResult } from "@carlnotes/client/topicPageResult"
import { publishTopicPost } from "@carlnotes/client/topicPostClient"
import {
	isLinkTopicPost,
	isTopicPostComplete,
	type TopicPostResponse,
	toTopicPostCompleteness,
} from "@carlnotes/contracts/topicPosts"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { useQuery } from "@tanstack/react-query"
import { type ComponentType, type ReactNode, useState } from "react"
import { type TopicPostTopicAction, toTopicPostTopicAction } from "../lib/topicActions"
import { isTopicPostPublishShown, TOPIC_POST_LABELS, toTopicPostStatusLabel } from "../lib/topicPosts"
import { toTopicPostFailureMessage } from "../lib/topicPostWriteFailures"
import { visitAction } from "../lib/visitActions"

// the Topic's button: Join Team, Team Up, or Follow, with the read of the Topic again once it changes the Topic
export type TopicPostTopicButtonProps = {
	topic: TopicResponse
	topicAction: TopicPostTopicAction
	isSignedIn: boolean
	onChanged: () => void
}

// the author's Publish with the Topic Post's status beside it: Draft, Edited, or none
export type TopicPostPublishButtonProps = {
	statusLabel: string | null
	label: string
	isDisabled: boolean
	onPress: () => void
}

// each app's elements: the row with its two sides, the Topic's button, Publish, and Share
export type TopicPostActionBarElements = {
	Row: ComponentType<{ left: ReactNode; right: ReactNode }>
	TopicButton: ComponentType<TopicPostTopicButtonProps>
	PublishButton: ComponentType<TopicPostPublishButtonProps>
	ShareButton: ComponentType<{ label: string; onPress: () => void }>
	// a button's shape while what it shows loads
	ButtonSkeleton: ComponentType
}

// the Topic Post, what a publish does, the share, how a failure is shown, and the Topic's read, which a story fakes
export type TopicPostActionBarProps = {
	topicPost: TopicPostResponse
	onPublished: (topicPost: TopicPostResponse) => void
	onShare: () => void
	onError: (message: string) => void
	fetchTopic?: typeof fetchTopicPage
}

/**
 * Shows a Topic Post page's top row: Join Team, Team Up, or Follow for its Topic on the left, and Publish beside the
 * Topic Post's status for its author on a draft or an unpublished edit, or Share on a published Topic Post, on the
 * right.
 */
export function TopicPostActionBar({
	topicPost,
	onPublished,
	onShare,
	onError,
	fetchTopic = fetchTopicPage,
	elements: { Row, TopicButton, PublishButton, ShareButton, ButtonSkeleton },
}: TopicPostActionBarProps & { elements: TopicPostActionBarElements }) {
	// the Topic Post's Topic, read under the Topic page's own cache key, and the button it leads with
	const { data: session } = authClient().useSession()
	const isSignedIn = Boolean(session)
	const topicPageQuery = useQuery<TopicPageResult>({
		queryKey: ["topic-page", session?.user.id ?? null, topicPost.topicId],
		queryFn: () => fetchTopic(topicPost.topicId),
		retry: false,
	})
	const topic = topicPageQuery.data?.status === "visible" ? topicPageQuery.data.topic : null
	const topicPostTopicAction = topic && toTopicPostTopicAction(topic, isSignedIn)

	// publish the draft or the edit. a refused publish keeps the Topic Post as it is
	const [isPublishing, setIsPublishing] = useState(false)
	async function handlePublish(): Promise<void> {
		visitAction("visit_topic_post_action", { action: "publish" })
		setIsPublishing(true)
		try {
			const topicPostWriteResult = await publishTopicPost(topicPost.id)
			if (topicPostWriteResult.status === "saved") {
				onPublished(topicPostWriteResult.topicPost)
			} else {
				onError(toTopicPostFailureMessage(topicPostWriteResult, TOPIC_POST_LABELS.publishError))
			}
		} finally {
			setIsPublishing(false)
		}
	}

	// Publish for the author of a draft or an unpublished edit, enabled once the Topic Post is enough to publish, and
	// Share for anyone on a published Topic Post
	const isPublishShown = isTopicPostPublishShown(topicPost)
	const isComplete = isTopicPostComplete(
		toTopicPostCompleteness({
			...topicPost,
			kind: isLinkTopicPost(topicPost) ? "link" : "written",
			linkUrl: topicPost.linkUrl ?? null,
		}),
	)
	return (
		<Row
			left={
				topicPageQuery.isPending ? (
					<ButtonSkeleton />
				) : (
					topic &&
					topicPostTopicAction && (
						<TopicButton
							topic={topic}
							topicAction={topicPostTopicAction}
							isSignedIn={isSignedIn}
							onChanged={() => void topicPageQuery.refetch()}
						/>
					)
				)
			}
			right={
				isPublishShown ? (
					<PublishButton
						statusLabel={toTopicPostStatusLabel(topicPost)}
						label={isPublishing ? TOPIC_POST_LABELS.publishing : TOPIC_POST_LABELS.publish}
						isDisabled={isPublishing || !isComplete}
						onPress={() => void handlePublish()}
					/>
				) : (
					topicPost.publishedAt && <ShareButton label={TOPIC_POST_LABELS.share} onPress={onShare} />
				)
			}
		/>
	)
}
