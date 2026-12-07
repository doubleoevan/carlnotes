import {
	type ChatRejectionElements,
	ChatRejectionNotice as SharedChatRejectionNotice,
} from "@carlnotes/core/components/ChatRejectionNotice"
import {
	type ChatMessageAuthor,
	type ChatTurnBlockProps,
	type ChatTurnElements,
	ChatTurnBlock as SharedChatTurnBlock,
} from "@carlnotes/core/components/ChatTurnBlock"
// one chat turn as the private chat renders it: the question bubble, carl's answer bubble, and the compaction line

import { type ChatRejection, toChatAttachmentUrl } from "@carlnotes/client/chatClient"
import type { ChatMessageAttachment } from "@carlnotes/contracts/chat"
import { toPodcastEpisodeNoteParts } from "@carlnotes/contracts/chatQuestionNotes"
import type { VoiceChatPage } from "@carlnotes/contracts/payloads"
import { PODCAST_EPISODE_SPEAKER_NAMES } from "@carlnotes/contracts/podcastEpisodes"
import { hasPreviewableLink } from "@carlnotes/core/lib/chatLinkPreviews"
import { cn } from "@carlnotes/nightshift/classNames"
import { RotateCcw } from "lucide-react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { LinkPreviewCard } from "@/components/common/LinkPreviewCard"
import { LinkPreviewLoading } from "@/components/common/LinkPreviewLoading"
import { ANSWER_BUBBLE_CLASS, QUESTION_BUBBLE_CLASS } from "@/lib/chatClasses"
import { ChatAuthor } from "./ChatAuthor"
import { ChatBudgetNotice } from "./ChatBudgetNotice"
import { ChatMarkdown } from "./ChatMarkdown"
import { ChatVideo, CopyButton, ModelThinkingBubble, toTimeAgoLabel } from "./ChatMessageParts"
import type { ChatTurn } from "./chatTurns"
import { PodcastEpisodeChapterTag } from "./PodcastEpisodeChapterTag"
import { SpeechPlaybackButton } from "./SpeechPlaybackButton"
import { TopicPostTag } from "./TopicPostTag"

export type { ChatMessageAuthor } from "@carlnotes/core/components/ChatTurnBlock"

/**
 * Adapts shared chat turns and rejections to browser elements.
 */
export function ChatTurnBlock(props: ChatTurnBlockProps) {
	return <SharedChatTurnBlock {...props} elements={chatTurnElements} />
}

// the browser turn elements
const chatTurnElements: ChatTurnElements = {
	Frame: ({ children }) => <div className="space-y-3">{children}</div>,
	Compaction: CompactionNotice,
	Question: QuestionBubble,
	Answer: AnswerBubble,
	Thinking: ModelThinkingBubble,
	Rejection: ChatRejectionNotice,
}

// the divider marking where the model's compaction ends
function CompactionNotice() {
	return (
		<div className="flex items-center gap-2 py-1">
			<div className="border-separator flex-1 border-t" />
			<p className="shimmer-text text-center text-xs">
				{"Carl has a lot on his mind. Everything above got summarized."}
			</p>
			<div className="border-separator flex-1 border-t" />
		</div>
	)
}

// the user's own question to the right, with their avatar and name like every chat message. a question asked from the
// podcast player shows its note as a tag under it instead of as text
function QuestionBubble({ chatTurn, now, author }: { chatTurn: ChatTurn; now: number; author: ChatMessageAuthor }) {
	const { question, podcastEpisodeNote } = toPodcastEpisodeNoteParts(chatTurn.question)
	return (
		<ChatAuthor
			authorUserId={author.userId}
			authorUsername={author.username}
			avatarVersion={author.avatarVersion}
			isOwnChatMessage
		>
			<div className="group flex w-full flex-col items-end">
				<p className={QUESTION_BUBBLE_CLASS}>{question}</p>
				{chatTurn.podcastEpisodeChapter && podcastEpisodeNote && (
					<PodcastEpisodeChapterTag
						podcastEpisodeChapter={chatTurn.podcastEpisodeChapter}
						podcastEpisodeNote={podcastEpisodeNote}
					/>
				)}
				{chatTurn.topicPost && <TopicPostTag topicPost={chatTurn.topicPost} />}
				{/* the images and clips sent with the question, each shown under it in place */}
				{chatTurn.attachments.map((attachment) => {
					if (attachment.kind === "image") {
						return <ChatImage key={attachment.id} attachment={attachment} />
					}
					if (attachment.kind === "video") {
						return (
							<ChatVideo
								key={attachment.id}
								src={attachment.dataUrl ?? toChatAttachmentUrl(attachment.id)}
								name={attachment.name}
							/>
						)
					}
					return null
				})}
				{/* the cards for the question's first links */}
				{chatTurn.linkPreviews.map((linkPreview) => (
					<LinkPreviewCard key={linkPreview.url} linkPreview={linkPreview} />
				))}
				{chatTurn.linkPreviewsPending &&
					chatTurn.linkPreviews.length === 0 &&
					hasPreviewableLink(chatTurn.question) && <LinkPreviewLoading />}
				{/* the footer mirrors carl's, reading in from the user's own edge: the copy button, then the time ago */}
				<div className="text-muted-foreground -mr-1 mt-1 flex flex-row-reverse items-center gap-2 text-xs">
					<CopyButton text={question} isTooltipBelow />
					{chatTurn.at !== undefined && <span>{toTimeAgoLabel(chatTurn.at, now)}</span>}
				</div>
			</div>
		</ChatAuthor>
	)
}

/**
 * A chat image sent with a question, shown at a size that keeps the bubble readable. Clicking it opens the full file.
 */
function ChatImage({ attachment }: { attachment: ChatMessageAttachment & { dataUrl?: string } }) {
	// the image opens full size in a new tab, from its data url until the upload has an id
	const imageUrl = attachment.dataUrl ?? toChatAttachmentUrl(attachment.id)
	return (
		<AnchorLink href={imageUrl} isNewTab className="mt-1 block w-fit">
			<img
				src={imageUrl}
				alt={attachment.name}
				loading="lazy"
				decoding="async"
				className="max-h-60 max-w-full rounded-lg object-contain"
			/>
		</AnchorLink>
	)
}

// the llm reply on the left, under the host who gave it. it shows the CoffeeMug and thinking chat message shimmer
// before the response starts streaming
function AnswerBubble({
	chatTurn,
	isStreamingAnswer,
	now,
	voiceChatPage,
}: {
	chatTurn: ChatTurn
	isStreamingAnswer: boolean
	now: number
	voiceChatPage: VoiceChatPage | null
}) {
	return (
		<ChatAuthor
			authorUserId={null}
			authorUsername={PODCAST_EPISODE_SPEAKER_NAMES[chatTurn.speaker]}
			speaker={chatTurn.speaker}
		>
			<div className="group flex w-full flex-col items-start">
				<div className={ANSWER_BUBBLE_CLASS}>
					<div className={cn(isStreamingAnswer && "shimmer-text")}>
						<ChatMarkdown markdown={chatTurn.answer} />
					</div>
				</div>
				{/* the cards for the answer's first links, shown once the reply has finished streaming */}
				{!isStreamingAnswer &&
					chatTurn.answerLinkPreviews.map((linkPreview) => (
						<LinkPreviewCard key={linkPreview.url} linkPreview={linkPreview} />
					))}
				{!isStreamingAnswer &&
					chatTurn.linkPreviewsPending &&
					chatTurn.answerLinkPreviews.length === 0 &&
					hasPreviewableLink(chatTurn.answer) && <LinkPreviewLoading />}
				{!isStreamingAnswer && chatTurn.answer !== "" && (
					<AnswerFooter chatTurn={chatTurn} now={now} voiceChatPage={voiceChatPage} />
				)}
			</div>
		</ChatAuthor>
	)
}

// the footer shows the copy button, the play button, and the time ago to the left
function AnswerFooter({
	chatTurn,
	now,
	voiceChatPage,
}: {
	chatTurn: ChatTurn
	now: number
	voiceChatPage: VoiceChatPage | null
}) {
	return (
		<div className="text-muted-foreground -ml-1 mt-1 flex items-center gap-2 text-xs">
			{/* the copy and play buttons sit tighter than the rest of the footer */}
			<div className="flex items-center gap-0.5">
				<CopyButton text={chatTurn.answer} />
				{voiceChatPage && (
					<SpeechPlaybackButton
						spokenAnswerKey={chatTurn.spokenAnswerKey}
						page={voiceChatPage}
						text={chatTurn.answer}
						speaker={chatTurn.speaker}
					/>
				)}
			</div>
			{chatTurn.at !== undefined && <span>{toTimeAgoLabel(chatTurn.at, now)}</span>}
		</div>
	)
}

// retain the web's plan action and retry icon around the shared rejection wording
function ChatRejectionNotice({ rejection, onRetry }: { rejection: ChatRejection; onRetry?: () => void }) {
	return <SharedChatRejectionNotice rejection={rejection} onRetry={onRetry} elements={chatRejectionElements} />
}
// the browser rejection elements
const chatRejectionElements: ChatRejectionElements = {
	Text: ({ children }) => <p className="text-muted-foreground text-sm">{children}</p>,
	Retry: ({ onRetry }) => (
		<button type="button" onClick={onRetry} className="sentence-link">
			Try again?
			<RotateCcw className="ml-1.5 inline size-3.5 align-middle" aria-hidden="true" />
		</button>
	),
	Budget: ChatBudgetNotice,
}
