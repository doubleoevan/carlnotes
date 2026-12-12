// a Topic Post's page: its top row of actions, its image, its title with the count of the reader's unseen Comment
// Mentions in its thread, its author's byline with the reactions on their own line under it, its details line, a link
// Topic Post's article card, its discussion, Carl's Take, a written Topic Post's body, then what the page adds after
// it. a draft, and a published Topic Post its author is editing, show the editor under the top row instead
import { showClientError } from "@carlnotes/client/apiClient"
import { regenerateTopicPostSummary } from "@carlnotes/client/topicPostClient"
import { sendTopicPostLinkClick } from "@carlnotes/client/viewerCountsClient"
import type { ChatLinkPreview } from "@carlnotes/contracts/chat"
import type { UnseenCommentMention } from "@carlnotes/contracts/commentMentions"
import type { ProfileIdentity } from "@carlnotes/contracts/profiles"
import { toTopicPath } from "@carlnotes/contracts/seo"
import type { ReactionSummary, SocialTarget } from "@carlnotes/contracts/social"
import type { TopicImageUrls } from "@carlnotes/contracts/topicImages"
import { isLinkTopicPost, type TopicPostResponse, toTopicPostNoteText } from "@carlnotes/contracts/topicPosts"
import { type ComponentType, type PropsWithChildren, type ReactNode, useEffect, useMemo, useState } from "react"
import type { SpeechPlaybackButtonOptions } from "../hooks/useSpeechPlaybackButton"
import { useStableCallback } from "../hooks/useStableCallback"
import { useCarlsTakePlayback } from "../hooks/useTopicScanNotePlayback"
import { toTopicPostPageLinkPreview } from "../lib/linkTopicPosts"
import { toTopicPostReaderHtml } from "../lib/topicPostBodyHtml"
import {
	isTopicPostEditorShown,
	TOPIC_POST_LABELS,
	type TopicPostBodyImageReport,
	toTopicPostBodyImageReports,
	toTopicPostBylineLabel,
	toTopicPostDetails,
	toTopicPostTitle,
} from "../lib/topicPosts"
import { isCarlReading, toAuthorTakeLabel, toCarlReadingPollDelayMs } from "../lib/topicPostTakes"
import { usePageCommentMentions } from "../stores/commentMentionStore"
import type { DetailsLineProps } from "./DetailsLine"
import { TopicPostActionBar, type TopicPostActionBarElements } from "./TopicPostActionBar"
import {
	TopicPostDiscussionCard,
	type TopicPostDiscussionCardElements,
	type TopicPostDiscussionCardProps,
} from "./TopicPostDiscussionCard"
import type { TopicPostEditorProps } from "./TopicPostEditor"

// the Topic Post, whether its reader is signed in, whether its author edits it, where null opens a draft in its editor,
// the count its comment thread reports as it stands, what a publish and the end of an edit do, the read of the Topic
// Post again that its discussion asks for, the read of its discussion's status that the discussion's poll needs, the
// press on an editor's image, the top row's elements with its share and how its failure shows, whether Carl's Take is
// read only, and what follows the body. a page with no top row leaves it out
export type TopicPostPageProps = PropsWithChildren<{
	topicPost: TopicPostResponse
	isSignedIn: boolean
	isEditing: boolean | null
	// left out or null, the details line counts the comments the Topic Post's own read came with
	commentCount?: number | null
	onPublished: (topicPost: TopicPostResponse) => void
	onEditDone: () => void
	onChanged: () => void
	readDiscussionStatus?: TopicPostDiscussionCardProps["readDiscussionStatus"]
	onEditImage?: () => void
	actionBar?: { elements: TopicPostActionBarElements; onShare: () => void; onError: (message: string) => void }
	// an MCP view's Carl's Take has no Regenerate and no play button, and a Topic Post with no take shows its author no
	// card
	isTakeReadOnly?: boolean
}>

// the body's html, what a report of each of its images names, and the read of the Topic Post again after a report,
// which hides the reported image from its reporter
export type TopicPostBodyProps = {
	html: string
	bodyImageReports: TopicPostBodyImageReport[]
	onBodyImageReportClosed: () => void
}

// a Topic Post's card of takes: Carl's, with his avatar and the summary, Carl reading while it has none, or the line
// its author reads if no take came, and the author's, with their avatar and the note they shared it with. either is
// null if it has nothing to show
export type TopicPostTakesProps = {
	carlsTake: {
		title: string
		summary: string | null
		isReading: boolean
		readingLabel: string
		noTakeLabel: string
		regenerateLabel: string
		onRegenerate: (() => void) | null
		playback: SpeechPlaybackButtonOptions | null
	} | null
	authorTake: { author: ProfileIdentity; title: string; noteText: string } | null
}

// each app's elements: the header's layout, the image, pulsing until it is drawn, the title with its mention badge, the
// badge that counts the mentions and opens their list, the row of the byline and the reactions, the details line under
// that row, the discussion card's elements, the body, a link Topic Post's article card, which counts its open, and its
// card of takes, and the app's editor
export type TopicPostPageElements = {
	Header: ComponentType<PropsWithChildren<{ image: ReactNode; title: ReactNode }>>
	Image: ComponentType<{ image: TopicImageUrls | null; name: string; isPending: boolean; onEdit?: () => void }>
	Title: ComponentType<{ mentionBadge: ReactNode; children: string }>
	MentionBadge: ComponentType<{ commentMentions: UnseenCommentMention[] }>
	BylineRow: ComponentType<PropsWithChildren>
	Byline: ComponentType<{
		author: ProfileIdentity
		topic: { name: string; path: string }
		label: string
	}>
	Reactions: ComponentType<{ target: SocialTarget; summary: ReactionSummary; isSignedIn: boolean }>
	DetailsLine: ComponentType<DetailsLineProps>
	discussionElements: TopicPostDiscussionCardElements
	Body: ComponentType<TopicPostBodyProps>
	LinkCard: ComponentType<{ linkPreview: ChatLinkPreview; onOpen: () => void }>
	Takes: ComponentType<TopicPostTakesProps>
	Editor: ComponentType<Omit<TopicPostEditorProps, "onError">>
}

/**
 * Shows a published Topic Post to its readers, and the editor to the author of a draft or of a published Topic Post
 * they are editing.
 */
export function TopicPostPage({
	topicPost,
	isSignedIn,
	isEditing,
	commentCount,
	onPublished,
	onEditDone,
	onChanged,
	readDiscussionStatus,
	onEditImage,
	actionBar,
	isTakeReadOnly = false,
	children,
	elements,
}: TopicPostPageProps & { elements: TopicPostPageElements }) {
	const { Header, Image, Title, MentionBadge, BylineRow, Byline, Reactions, DetailsLine, Body, LinkCard } = elements
	const { Takes, Editor } = elements

	// the reader's unseen mentions in the Topic Post's own thread, which the title's badge counts
	const commentMentions = usePageCommentMentions({ kind: "post", id: topicPost.id })

	// what a report of each body image names, kept across renders so the app's buttons place once per body
	const bodyImageReports = useMemo(() => toTopicPostBodyImageReports(topicPost, isSignedIn), [topicPost, isSignedIn])

	// the author's editor, whose Done opens the Topic Post with its Publish. another Topic Post opens a new editor, which
	// aborts the uploads that the last one started
	if (isTopicPostEditorShown(topicPost, isEditing)) {
		return <Editor key={topicPost.id} topicPost={topicPost} onDone={onEditDone} />
	}

	// the top row over the Topic Post, with its Publish or its Share
	const topicPostActionBar = actionBar && (
		<TopicPostActionBar
			topicPost={topicPost}
			onPublished={onPublished}
			onShare={actionBar.onShare}
			onError={actionBar.onError}
			elements={actionBar.elements}
		/>
	)

	const title = toTopicPostTitle(topicPost)

	// a link Topic Post's article card leads its page, and an open of the article counts a Link Click and never waits for
	// it. its body is the card of Carl's Take and the author's
	const isLinkKind = isLinkTopicPost(topicPost)
	const linkPreview = toTopicPostPageLinkPreview(topicPost)
	const handleArticleOpen = (): void => sendTopicPostLinkClick(topicPost.id)
	const topicPostDetails = toTopicPostDetails(topicPost, commentCount ?? topicPost.commentThread?.commentCount)
	return (
		<>
			{topicPostActionBar}
			<Header
				image={
					!isLinkKind && (
						<Image
							image={topicPost.image}
							name={title}
							isPending={!topicPost.image && topicPost.publishedAt !== null}
							onEdit={onEditImage}
						/>
					)
				}
				title={
					<Title mentionBadge={commentMentions.length > 0 && <MentionBadge commentMentions={commentMentions} />}>
						{title}
					</Title>
				}
			>
				{/* the byline, then the reactions on their own line */}
				<BylineRow>
					<Byline
						author={topicPost.author}
						label={toTopicPostBylineLabel(topicPost)}
						topic={{
							name: topicPost.topicName,
							path: toTopicPath({ id: topicPost.topicId, name: topicPost.topicName }),
						}}
					/>
					{topicPost.publishedAt && (
						<Reactions
							target={{ kind: "post", id: topicPost.id }}
							summary={topicPost.reactions}
							isSignedIn={isSignedIn}
						/>
					)}
				</BylineRow>
				{/* the publish date and the reading time or a link Topic Post's domain, then the comment count, on their own
				    line */}
				{topicPostDetails.length > 0 && <DetailsLine details={topicPostDetails} />}
			</Header>
			{/* a link Topic Post's article card, then the discussion, then the takes, then a written Topic Post's body */}
			{linkPreview && <LinkCard linkPreview={linkPreview} onOpen={handleArticleOpen} />}
			<TopicPostDiscussionCard
				topicPost={topicPost}
				onChanged={onChanged}
				readDiscussionStatus={readDiscussionStatus}
				elements={elements.discussionElements}
			/>
			{/* Carl's Take, fresh for each Topic Post, beside a link Topic Post's author's take, or a written one's body */}
			<TopicPostTakes
				key={topicPost.id}
				topicPost={topicPost}
				isSignedIn={isSignedIn}
				isTakeReadOnly={isTakeReadOnly}
				onChanged={onChanged}
				Takes={Takes}
			/>
			{!isLinkKind && (
				<Body
					html={toTopicPostReaderHtml(topicPost)}
					bodyImageReports={bodyImageReports}
					onBodyImageReportClosed={onChanged}
				/>
			)}
			{children}
		</>
	)
}

// a Topic Post's card of Carl's Take, and a link Topic Post's author's take beside it. the page reads the Topic Post
// again while Carl reads, until the summary is saved, and its author's regenerate shows Carl reading until the new one
// is. its author reads a line and Regenerate if no take came
function TopicPostTakes({
	topicPost,
	isSignedIn,
	isTakeReadOnly,
	onChanged,
	Takes,
}: {
	topicPost: TopicPostResponse
	isSignedIn: boolean
	isTakeReadOnly: boolean
	onChanged: () => void
	Takes: TopicPostPageElements["Takes"]
}) {
	// whether Carl reads: after a publish or a changed link until the summary is saved, and while a regenerate runs
	const [nowMs, setNowMs] = useState(() => Date.now())
	const [isRegeneratingTake, setIsRegeneratingTake] = useState(false)
	const isWaitingForTake = isCarlReading(topicPost, nowMs)
	const isCarlReadingShown = isRegeneratingTake || isWaitingForTake

	// read the Topic Post again while Carl reads, except while a regenerate runs, which reads it once it ends
	useCarlReadingPoll({
		isPolling: isWaitingForTake && !isRegeneratingTake,
		onPoll: () => {
			setNowMs(Date.now())
			onChanged()
		},
	})

	// write Carl's Take again, then read the Topic Post with it
	const handleTakeRegenerate = async (): Promise<void> => {
		setIsRegeneratingTake(true)
		try {
			await regenerateTopicPostSummary(topicPost.id)
			onChanged()
		} catch (error) {
			showClientError(error instanceof Error ? error.message : TOPIC_POST_LABELS.regenerateTakeError)
		} finally {
			setIsRegeneratingTake(false)
		}
	}

	// the saved summary, empty while it regenerates, and its play button. a read only take plays nothing
	const summary = isRegeneratingTake ? null : topicPost.summary
	const playback = useCarlsTakePlayback({
		topicId: topicPost.topicId,
		topicPostId: topicPost.id,
		title: toTopicPostTitle(topicPost),
		summary: isTakeReadOnly ? null : summary,
		isSignedIn,
	})

	// a published Topic Post's author sees Carl's Take with Regenerate even with no take, and the author's take shows
	// while it has a note
	const canRegenerateTake = topicPost.isAuthor && topicPost.publishedAt !== null && !isTakeReadOnly
	const isCarlsTakeShown = Boolean(summary) || isCarlReadingShown || canRegenerateTake
	const noteText = isLinkTopicPost(topicPost) ? toTopicPostNoteText(topicPost.html) : ""
	if (!isCarlsTakeShown && !noteText) {
		return null
	}
	const carlsTake = {
		title: TOPIC_POST_LABELS.carlsTake,
		summary,
		isReading: isCarlReadingShown,
		readingLabel: TOPIC_POST_LABELS.carlIsReading,
		noTakeLabel: TOPIC_POST_LABELS.noTake,
		regenerateLabel: TOPIC_POST_LABELS.regenerateTake,
		onRegenerate: canRegenerateTake && !isCarlReadingShown ? () => void handleTakeRegenerate() : null,
		playback,
	}
	return (
		<Takes
			carlsTake={isCarlsTakeShown ? carlsTake : null}
			authorTake={
				noteText ? { author: topicPost.author, title: toAuthorTakeLabel(topicPost.author.username), noteText } : null
			}
		/>
	)
}

// whether the page reads the Topic Post while Carl reads, and the read
type UseCarlReadingPollOptions = { isPolling: boolean; onPoll: () => void }

// run the read 5 seconds after polling starts, then 10 seconds after that, then every 20 seconds until it stops
function useCarlReadingPoll({ isPolling, onPoll }: UseCarlReadingPollOptions): void {
	const handlePoll = useStableCallback(onPoll)
	useEffect(() => {
		if (!isPolling) {
			return
		}

		// schedule each read after the last, with the delay for how many reads came before it
		let completedPollCount = 0
		let pollTimeoutId: ReturnType<typeof setTimeout> | undefined
		const schedulePoll = (): void => {
			pollTimeoutId = setTimeout(() => {
				handlePoll()
				completedPollCount += 1
				schedulePoll()
			}, toCarlReadingPollDelayMs(completedPollCount))
		}
		schedulePoll()
		return () => clearTimeout(pollTimeoutId)
	}, [isPolling, handlePoll])
}
