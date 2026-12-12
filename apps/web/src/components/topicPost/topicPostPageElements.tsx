// the web's elements of a Topic Post's page and of its loading state: the topic header's layout, the note's
// typography on a page card, a link Topic Post's article card, the card of the takes, and the lazy editor
import type {
	TopicPostBodyProps,
	TopicPostPageElements,
	TopicPostTakesProps,
} from "@carlnotes/core/components/TopicPostPage"
import { EDIT_IMAGE_DIALOG_TITLES } from "@carlnotes/core/lib/topicImageEditor"
import { TOPIC_POST_LABELS } from "@carlnotes/core/lib/topicPosts"
import { cn } from "@carlnotes/nightshift/classNames"
import { RefreshCw } from "lucide-react"
import { lazy, type ReactNode, Suspense } from "react"
import { HostAvatar } from "@/components/branding/HostAvatar"
import { UserAvatar } from "@/components/branding/UserAvatar"
import { SpeechPlaybackButton } from "@/components/chat/SpeechPlaybackButton"
import { AccordionSection } from "@/components/common/AccordionSection"
import { AnchorLink } from "@/components/common/AnchorLink"
import { DetailsLine } from "@/components/common/DetailsLine"
import { LinkPreviewCard } from "@/components/common/LinkPreviewCard"
import { UserProfileLink } from "@/components/common/UserProfileLink"
import { WordByWordText } from "@/components/common/WordByWordText"
import { Accordion } from "@/components/primitives/accordion"
import { Button } from "@/components/primitives/button"
import { CommentMentionBadge } from "@/components/social/CommentMentionBadge"
import { ReactionRow } from "@/components/social/ReactionRow"
import { TopicHeaderImage } from "@/components/topic/TopicImageButton"
import { PLAIN_TOPIC_HEADER_GRID_CLASS, TOPIC_HEADER_AREA_CLASSES } from "@/lib/pageHeaderClasses"
import { CARD_CLASS, FULL_WIDTH_LINK_PREVIEW_CLASS, INFO_CARD_CLASS, SECTION_LABEL_CLASS } from "@/lib/styleClasses"
import { TOPIC_POST_ACTION_BAR_ELEMENTS } from "./TopicPostActionBar"
import { TOPIC_POST_DISCUSSION_CARD_ELEMENTS } from "./TopicPostDiscussionCard"
import { TopicPostReader } from "./TopicPostReader"

// the editor loads with the editor package, in the browser alone
const TopicPostEditor = lazy(() =>
	import("./TopicPostEditor").then((editorModule) => ({ default: editorModule.TopicPostEditor })),
)

// the line shown while the Topic Post's editor is on its way
const LOADING_LINE = <p className="text-muted-foreground mt-6 text-sm">{TOPIC_POST_LABELS.loading}</p>

// the cards of a link Topic Post's article, of the takes, and of the body, which the page's skeleton draws too
const TOPIC_POST_LINK_CARD_CLASS = cn(CARD_CLASS, "my-4 overflow-hidden p-0", FULL_WIDTH_LINK_PREVIEW_CLASS)
const TOPIC_POST_TAKES_CARD_CLASS = cn(CARD_CLASS, "my-4 space-y-5 sm:p-6")
const TOPIC_POST_BODY_CARD_CLASS = cn(CARD_CLASS, "my-4 px-0 sm:py-6")

// a take's heading row: its author's avatar beside the heading, which holds the take's name alone
const TAKE_HEADING_ROW_CLASS = "flex items-center gap-2"

/**
 * The comment thread's section under the Topic Post. Its title row's padding and its font's space above the letters
 * are pulled up, so the gap above the title matches the gap between the cards.
 */
export const TOPIC_POST_COMMENT_THREAD_CLASS = "-mt-3.5"

// the web's elements: the topic header's layout, the note's typography on a page card, a link Topic Post's article
// card, the takes card, and the lazy editor
export const TOPIC_POST_PAGE_ELEMENTS: TopicPostPageElements = {
	Header: ({ image, title, children }) => (
		<header className={image ? PLAIN_TOPIC_HEADER_GRID_CLASS : "my-4"}>
			{image}
			{title}
			<div className={TOPIC_HEADER_AREA_CLASSES.byline}>{children}</div>
		</header>
	),
	Image: ({ image, name, isPending, onEdit }) => (
		<TopicHeaderImage
			image={image}
			name={name}
			isPending={isPending}
			editLabel={EDIT_IMAGE_DIALOG_TITLES.topicPost}
			onEdit={onEdit}
		/>
	),
	Title: ({ mentionBadge, children }) => (
		<h1 className={cn(TOPIC_HEADER_AREA_CLASSES.title, "font-display text-2xl leading-tight text-balance sm:text-3xl")}>
			{children}
			{mentionBadge && <span className="ml-2 inline-flex align-middle">{mentionBadge}</span>}
		</h1>
	),
	MentionBadge: ({ commentMentions }) => <CommentMentionBadge commentMentions={commentMentions} place="title" />,
	BylineRow: ({ children }) => (
		<div className="mt-1.5 flex flex-col items-start gap-y-1 max-sm:clear-left">{children}</div>
	),
	Byline: ({ author, topic, label }) => (
		<span className="text-muted-foreground inline-flex flex-wrap items-center gap-x-1 text-sm">
			<UserProfileLink user={author} label={label} className="text-sm" />
			<span>
				{"for "}
				<AnchorLink href={topic.path} className="sentence-link">
					{topic.name}
				</AnchorLink>
			</span>
		</span>
	),
	Reactions: ReactionRow,
	DetailsLine: (props) => <DetailsLine className="mt-1" {...props} />,
	discussionElements: TOPIC_POST_DISCUSSION_CARD_ELEMENTS,
	Body: TopicPostBody,
	LinkCard: ({ linkPreview, onOpen }) => (
		<LinkPreviewCard
			linkPreview={linkPreview}
			isUserContent
			onOpen={onOpen}
			className={cn(TOPIC_POST_LINK_CARD_CLASS, "hover:bg-card")}
		/>
	),
	Takes: TopicPostTakesCard,
	Editor: (props) => (
		<Suspense fallback={LOADING_LINE}>
			<TopicPostEditor {...props} />
		</Suspense>
	),
}

// the page's own top row, header, byline row, discussion card, and the cards of the takes and the body, which its
// skeleton is laid out in. the body's lines sit in the reader's own side padding
export const TOPIC_POST_SKELETON_ELEMENTS = {
	...TOPIC_POST_PAGE_ELEMENTS,
	actionBarElements: TOPIC_POST_ACTION_BAR_ELEMENTS,
	LinkCard: ({ children }: { children: ReactNode }) => <div className={TOPIC_POST_LINK_CARD_CLASS}>{children}</div>,
	TakesCard: ({ children }: { children: ReactNode }) => (
		<section className={TOPIC_POST_TAKES_CARD_CLASS}>{children}</section>
	),
	BodyCard: ({ children }: { children: ReactNode }) => (
		<article className={TOPIC_POST_BODY_CARD_CLASS}>
			<div className="px-4 sm:px-6">{children}</div>
		</article>
	),
	CommentThreadSection: ({ children }: { children: ReactNode }) => (
		<div className={TOPIC_POST_COMMENT_THREAD_CLASS}>
			<Accordion type="multiple" value={["commentThread"]}>
				<AccordionSection value="commentThread" title="" isLoading>
					<div className={cn(INFO_CARD_CLASS, "flex flex-col")}>{children}</div>
				</AccordionSection>
			</Accordion>
		</div>
	),
}

// the card of the takes: Carl's Take with his avatar, its play button, and its author's Regenerate, then a link Topic
// Post's author's take
function TopicPostTakesCard({ carlsTake, authorTake }: TopicPostTakesProps) {
	return (
		<section className={TOPIC_POST_TAKES_CARD_CLASS}>
			{/* Carl's summary written out a word at a time, Carl reading while it has none, or the line its author reads if
			    no take came */}
			{carlsTake && (
				<div>
					{/* Carl's avatar, the heading, and the play button, and the author's Regenerate at the right */}
					<div className="mb-2 flex items-center justify-between gap-2">
						<div className={TAKE_HEADING_ROW_CLASS}>
							<HostAvatar speaker="host" />
							<h2 className={SECTION_LABEL_CLASS}>{carlsTake.title}</h2>
							{carlsTake.playback && <SpeechPlaybackButton {...carlsTake.playback} />}
						</div>
						{carlsTake.onRegenerate && (
							<Button type="button" variant="outline" size="sm" onClick={carlsTake.onRegenerate}>
								<RefreshCw className="size-4" />
								{carlsTake.regenerateLabel}
							</Button>
						)}
					</div>
					{carlsTake.summary && <WordByWordText isFullLength>{carlsTake.summary}</WordByWordText>}
					{!carlsTake.summary && carlsTake.isReading && (
						<p className="shimmer-text w-fit font-semibold text-sm">{carlsTake.readingLabel}</p>
					)}
					{!carlsTake.summary && !carlsTake.isReading && (
						<p className="text-muted-foreground text-sm">{carlsTake.noTakeLabel}</p>
					)}
				</div>
			)}
			{/* the author's note under their avatar and name */}
			{authorTake && (
				<div>
					<div className={cn(TAKE_HEADING_ROW_CLASS, "mb-2")}>
						<UserAvatar
							userId={authorTake.author.userId}
							username={authorTake.author.username}
							avatarVersion={authorTake.author.avatarVersion}
							className="size-6"
						/>
						<h2 className={SECTION_LABEL_CLASS}>{authorTake.title}</h2>
					</div>
					<p className="whitespace-pre-line text-card-foreground text-sm">{authorTake.noteText}</p>
				</div>
			)}
		</section>
	)
}

// the full reader on the body's card, present in the server html with its image dimensions
function TopicPostBody(props: TopicPostBodyProps) {
	return (
		<article className={TOPIC_POST_BODY_CARD_CLASS}>
			<TopicPostReader {...props} />
		</article>
	)
}
