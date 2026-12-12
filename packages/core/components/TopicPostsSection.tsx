// a Topic's Topic Posts as a section of cards: the author's own drafts first, then the published Topic Posts newest
// first, under the button that starts a draft for a user who may publish
import { OPEN_MIC_TITLE, type TopicPostCard, type TopicPostsResponse } from "@carlnotes/contracts/topicPosts"
import type { ComponentType, ReactNode } from "react"
import type { ServerCardPages } from "../hooks/useServerPagedCards"
import { type CardSection, TOPIC_POST_CARD_SECTION, TOPIC_POSTS_PAGE_SEARCH_KEY } from "../lib/cardSections"
import { TOPIC_POST_LABELS } from "../lib/topicPosts"
import { type CardsSectionElements, PagedCardsSection } from "./CardsSection"

// the section of a Topic's Topic Posts: its accordion value, its title, the url search key of its page, the noun its
// count counts, and each card's key
const TOPIC_POSTS_SECTION: CardSection<TopicPostCard> = {
	value: "topic-posts",
	title: OPEN_MIC_TITLE,
	pageSearchKey: TOPIC_POSTS_PAGE_SEARCH_KEY,
	...TOPIC_POST_CARD_SECTION,
}

// the platform's elements over a card section's: one Topic Post's card, the button that starts a draft, and the row
// that an empty section shows to a user who may publish
export type TopicPostsSectionElements = CardsSectionElements & {
	Card: ComponentType<{ topicPost: TopicPostCard }>
	NewPostButton: ComponentType<{ label: string; isDisabled: boolean; onPress: () => void }>
	// the button, then the section's one line
	Empty: ComponentType<{ action: ReactNode; children: string }>
}

// the Topic's Topic Posts with whether the user may publish, the section's title and its empty line if not Open Mic's,
// the press on the button, whether a draft is being created, and the server's pages of the posts if the topic page
// holds one page
export type TopicPostsSectionProps = TopicPostsResponse & {
	title?: string
	emptyText?: string
	onNewTopicPost: () => void
	isCreating: boolean
	serverPages?: ServerCardPages<TopicPostCard>
}

/**
 * Shows a Topic's Topic Posts as cards, six to a page, under the button that starts a draft for a user who may
 * publish. A section with no card is absent for a reader who may not publish.
 */
export function TopicPostsSection({
	topicPosts,
	canPublish,
	title = OPEN_MIC_TITLE,
	emptyText = TOPIC_POST_LABELS.empty,
	onNewTopicPost,
	isCreating,
	serverPages,
	elements,
}: TopicPostsSectionProps & { elements: TopicPostsSectionElements }) {
	const { Section, Card, NewPostButton, Empty } = elements
	const topicPostsSection = { ...TOPIC_POSTS_SECTION, title }
	const hasTopicPosts = topicPosts.length > 0
	const newPostButton = canPublish ? (
		<NewPostButton label={TOPIC_POST_LABELS.newPost} isDisabled={isCreating} onPress={onNewTopicPost} />
	) : null

	// a section with no Topic Post shows only to a user who may publish, with the button beside the empty line and no
	// count
	if (!hasTopicPosts) {
		return canPublish ? (
			<Section value={topicPostsSection.value} title={topicPostsSection.title} countLabel="" cardCount={0}>
				<Empty action={newPostButton}>{emptyText}</Empty>
			</Section>
		) : null
	}
	return (
		<PagedCardsSection
			section={topicPostsSection}
			rows={topicPosts}
			action={newPostButton}
			renderCard={(topicPost) => <Card topicPost={topicPost} />}
			serverPages={serverPages}
			elements={elements}
		/>
	)
}
