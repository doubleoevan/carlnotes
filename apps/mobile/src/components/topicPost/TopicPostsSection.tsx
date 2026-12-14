// the app's section of a Topic's Topic Posts, on the topic screen: the shared section in the screen's collapsible
// section, in a card like the comment thread's with the button that starts a draft above the Topic Posts, and the page
// buttons under the card as in the scan history
import { showClientError } from "@carlnotes/client/apiClient"
import type { TopicPostCard as TopicPostCardFields, TopicPostsResponse } from "@carlnotes/contracts/topicPosts"
import {
	TopicPostsSection as SharedTopicPostsSection,
	type TopicPostsSectionElements,
} from "@carlnotes/core/components/TopicPostsSection"
import { useNewTopicPost } from "@carlnotes/core/hooks/useNewTopicPost"
import type { ServerCardPages } from "@carlnotes/core/hooks/useServerPagedCards"
import { cn } from "@carlnotes/nightshift/classNames"
import { router } from "expo-router"
import { NotebookPen } from "lucide-react-native"
import { View } from "react-native"
import { CARDS_SECTION_ELEMENTS } from "@/components/common/CardsSection"
import { Pagination } from "@/components/common/Pagination"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"
import { toPlatformPath } from "@/platformPath"
import { INFO_CARD_CLASS } from "@/sectionClasses"
import { TopicPostCard } from "./TopicPostCard"

// the app's elements. the cards stack in one column, and a card off the page shown is not rendered
const ELEMENTS: TopicPostsSectionElements = {
	...CARDS_SECTION_ELEMENTS,
	Section: ({ title, countLabel, action, pageButtons, children }) => (
		<CollapsibleSection title={title} countLabel={countLabel || undefined} hasClosedDivider>
			<View className={cn(INFO_CARD_CLASS, "gap-4")}>
				{action}
				{children}
			</View>
			{pageButtons}
		</CollapsibleSection>
	),
	// the section's card insets the cards, and the page buttons under the section's card keep the column's own inset
	Grid: ({ children }) => <View className="gap-3">{children}</View>,
	Pagination: ({ label, pageNumber, pageCount, onOpenPage, onReadAheadPage }) => (
		<View className="pt-2">
			<Pagination
				label={label}
				pageNumber={pageNumber}
				pageCount={pageCount}
				onOpenPage={onOpenPage}
				onReadAheadPage={onReadAheadPage}
			/>
		</View>
	),
	Card: TopicPostCard,
	// the highlighted button, as in the comment thread's card
	NewPostButton: ({ label, isDisabled, onPress }) => (
		<Button size="sm" accessibilityLabel={label} disabled={isDisabled} onPress={onPress} className="self-start">
			<Icon as={NotebookPen} className="size-4" />
			<Text>{label}</Text>
		</Button>
	),
	// the button at the left and the line at the far right
	Empty: ({ action, children }) => (
		<View className="flex-row flex-wrap items-center justify-between gap-x-4 gap-y-3">
			{action}
			<Text className="text-sm text-muted-foreground">{children}</Text>
		</View>
	),
}

/**
 * A Topic's Topic Posts section on the topic screen. The button creates a draft and opens its editor.
 */
export function TopicPostsSection({
	topicId,
	topicPosts,
	canPublish,
	title,
	emptyText,
	serverPages,
}: TopicPostsResponse & {
	topicId: string
	title?: string
	emptyText?: string
	serverPages?: ServerCardPages<TopicPostCardFields>
}) {
	const { isCreating, createTopicPost } = useNewTopicPost({
		topicId,
		openPath: (path) => router.push(toPlatformPath(path)),
		onError: showClientError,
	})
	return (
		<SharedTopicPostsSection
			topicPosts={topicPosts}
			canPublish={canPublish}
			title={title}
			emptyText={emptyText}
			isCreating={isCreating}
			onNewTopicPost={createTopicPost}
			serverPages={serverPages}
			elements={ELEMENTS}
		/>
	)
}
