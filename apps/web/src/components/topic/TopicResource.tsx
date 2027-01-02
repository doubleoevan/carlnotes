import { authClient } from "@carlnotes/client/authClient"
import type { TopicFinding } from "@carlnotes/contracts/findings"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toSessionProfileIdentity } from "@carlnotes/contracts/profiles"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { cn } from "@carlnotes/nightshift/classNames"
import { Bookmark } from "lucide-react"
import { type ReactNode, useState } from "react"
import { UserAvatar } from "@/components/branding/UserAvatar"
import { TooltipLabel, TooltipSection } from "@/components/common/UpdateCountBadge"
import { FindingChapterPill, useIsFindingChapterPlaying } from "@/components/podcast/PodcastEpisodePill"
import { Popover, PopoverAnchor } from "@/components/primitives/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"
import { DASHED_ROW_CLASS, LIST_ROW_HIGHLIGHTED_CLASS, LIST_ROW_HOVER_CLASS, RANK_SLOT_CLASS } from "@/lib/styleClasses"
import { type TopicFeedHandlers, useIsSignedIn, useTopicFeedActions } from "@/providers/TopicFeedProvider"
import { FindingSkillAction } from "./FindingSkillAction"
import { TopicFindingSummary } from "./TopicFindingSummary"
import { TopicResourceInfo, type TopicResourceInfoTopic } from "./TopicResourceInfo"

// the row's topic finding and its rank among the topic's auto-kept findings, null if a bookmark pins it
type TopicResourceProps = {
	resource: TopicFinding
	rank: number | null
	isRatable: boolean
	isBookmarkable: boolean
	topicFeedHandlers?: TopicFeedHandlers
	// the topic that the note popover's copied Markdown names, with its visibility
	topic: TopicResourceInfoTopic
	// the topic's latest podcast episode, whose chapters put a pill on the findings that the chapters narrate
	latestPodcastEpisode?: PodcastEpisode | null
	className?: string
	// what follows the age on the metadata line, such as the search's link to the finding's topic
	metadata?: ReactNode
	children?: ReactNode
	// whether the bookmark mark sits on the metadata line after the age instead of in the rank's slot
	isBookmarkOnLine?: boolean
}

/**
 * A single topic resource row. Clicking anywhere on the row opens the topic finding's note, which is where the
 * rank, the link out to the page, and Carl's words all live. Consumed rows appear muted, like an email inbox.
 */
export function TopicResource({
	resource,
	rank,
	isRatable,
	isBookmarkable,
	topicFeedHandlers,
	topic,
	latestPodcastEpisode,
	className,
	metadata,
	children,
	isBookmarkOnLine = false,
}: TopicResourceProps) {
	// the topic page and an MCP view pass their own handlers. the homepage falls back to the shared provider's handlers
	const providerTopicFeedHandlers = useTopicFeedActions()
	const resourceTopicFeedHandlers = topicFeedHandlers ?? providerTopicFeedHandlers
	if (!resourceTopicFeedHandlers) {
		throw new Error("TopicResource needs its handlers or a <TopicFeedProvider>")
	}
	const { bookmarkTopicFinding } = resourceTopicFeedHandlers
	// signed-out visitors don't get the per-user read and rating buttons
	const isSignedIn = useIsSignedIn()
	// whether the chapter that narrates this finding is playing, which keeps the row highlighted
	const isChapterPlaying = useIsFindingChapterPlaying(latestPodcastEpisode, resource.findingId)

	// the whole row opens the note popup for the topic finding and hovering it shows the hint
	const [isNoteOpen, setIsNoteOpen] = useState(false)
	const handleNoteOpenChange = (isOpen: boolean): void => {
		setIsNoteOpen(isOpen)
	}
	const [isHintOpen, setIsHintOpen] = useState(false)
	// a signed-in user's bookmark shows its mark, which removes the bookmark
	const isBookmarkMarkShown = isSignedIn && resource.isBookmarked
	const handleRemoveBookmark = (): void => bookmarkTopicFinding(resource.findingId, false)
	// the hover highlight paints on a rounded under-layer, so the separator above the row stays straight
	return (
		<Popover open={isNoteOpen} onOpenChange={handleNoteOpenChange}>
			{/* the row is a pointer shortcut to the note. the title is the trigger that holds the semantics */}
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: reachable by keyboard through the title trigger */}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut over children that have the semantics */}
			<div
				onClick={() => handleNoteOpenChange(true)}
				// a press on a button can open a dialog over the row, so the hint closes on every press
				onClickCapture={() => setIsHintOpen(false)}
				onMouseEnter={() => setIsHintOpen(true)}
				onMouseLeave={() => setIsHintOpen(false)}
				className={cn(
					DASHED_ROW_CLASS,
					LIST_ROW_HOVER_CLASS,
					"group flex cursor-pointer",
					// the finding whose chapter is playing stays highlighted
					isChapterPlaying && LIST_ROW_HIGHLIGHTED_CLASS,
					className,
				)}
			>
				{/* the rank, in the slot the bookmark mark takes over once the finding is bookmarked.
				    on a phone the taller slot starts at the row top, level with the title */}
				{rank !== null && (
					<span className={cn("text-muted-foreground", RANK_SLOT_CLASS)} aria-hidden="true">
						<span className="font-display text-sm tabular-nums">{rank}</span>
					</span>
				)}
				{/* the filled bookmark mark, sitting where the rank would be, unless it sits on the metadata line */}
				{isBookmarkMarkShown && !isBookmarkOnLine && (
					<BookmarkMark
						resource={resource}
						onRemove={handleRemoveBookmark}
						className="absolute top-0 left-0 size-11 sm:top-1.5 sm:size-8"
					/>
				)}
				{/* the left padding clears the rank slot, and the right padding is the row's own inset */}
				<TopicFindingSummary resource={resource} metadata={metadata} className="flex-1 py-3 pr-3 pl-9">
					{/* the children after the age, such as the finding's topic, then the bookmark mark, if it sits on the line,
					    then the pill of the podcast episode chapter that narrates this finding */}
					{children}
					{isBookmarkMarkShown && isBookmarkOnLine && (
						<BookmarkMark resource={resource} onRemove={handleRemoveBookmark} className="-my-1 size-6" />
					)}
					<FindingChapterPill podcastEpisode={latestPodcastEpisode} findingId={resource.findingId} />
				</TopicFindingSummary>
				{/* the Skill of the finding's package, or an admin's Make a Skill button, at the row's far right */}
				<FindingSkillAction finding={resource} className="mr-3 shrink-0 self-center" />
				{/* the note and its hint both anchor here, off the row's right edge */}
				<Tooltip open={isHintOpen && !isNoteOpen} onOpenChange={setIsHintOpen}>
					<TooltipTrigger asChild>
						<PopoverAnchor className="pointer-events-none absolute top-1.5 right-1 size-11 sm:size-8" />
					</TooltipTrigger>
					<TooltipContent side="top" className="row-hint pointer-events-none">
						{toTopicKindDefinition(topic).findingLabels.noteTooltip}
					</TooltipContent>
				</Tooltip>

				{/* the note itself, holding the rank, the link out, and Carl's words */}
				<TopicResourceInfo
					resource={resource}
					topicFindingRank={rank}
					podcastEpisode={latestPodcastEpisode}
					topic={topic}
					isRatable={isRatable}
					isBookmarkable={isBookmarkable}
					topicFeedHandlers={resourceTopicFeedHandlers}
				/>
			</div>
		</Popover>
	)
}

// the filled bookmark mark, which removes the bookmark. it stops the click so removing a bookmark never also opens the
// note, and its tooltip names everyone who kept the finding
function BookmarkMark({
	resource,
	onRemove,
	className,
}: {
	resource: TopicFinding
	onRemove: () => void
	className: string
}) {
	return (
		<Tooltip>
			<TooltipTrigger
				onClick={(event) => {
					event.stopPropagation()
					onRemove()
				}}
				aria-pressed={true}
				aria-label="Remove bookmark"
				className={cn("text-primary grid shrink-0 place-items-center", className)}
			>
				<Bookmark className="size-3.75 fill-current" strokeWidth={2.5} />
			</TooltipTrigger>
			<TooltipContent>
				<BookmarkMarkTooltip resource={resource} />
			</TooltipContent>
		</Tooltip>
	)
}

// the bookmark mark's tooltip, with the remove hint over everyone who kept the finding, the user first
function BookmarkMarkTooltip({ resource }: { resource: TopicFinding }) {
	const { teamBookmarks, teamBookmarkCount, teamBookmarksIncludeViewer } = resource
	// the user, then each team member who kept the finding
	const { data: session } = authClient().useSession()
	const sessionUser = session?.user
	const userBookmarks = sessionUser ? [toSessionProfileIdentity(sessionUser)] : []
	const teamMemberBookmarks = teamBookmarks.filter((teamBookmark) => teamBookmark.userId !== sessionUser?.id)

	// Count the reader once even when their Team bookmark is outside the preview.
	const includesReader = teamBookmarksIncludeViewer ?? teamMemberBookmarks.length < teamBookmarks.length
	const totalCount = (teamBookmarkCount ?? teamBookmarks.length) + (includesReader ? 0 : userBookmarks.length)

	// each bookmarking user by username, beside the user's avatar
	const bookmarkedByLines = [...userBookmarks, ...teamMemberBookmarks].map((bookmarkingUser) => ({
		key: bookmarkingUser.userId,
		line: <TooltipLabel>{bookmarkingUser.username}</TooltipLabel>,
		marker: (
			<UserAvatar
				userId={bookmarkingUser.userId}
				username={bookmarkingUser.username}
				avatarVersion={bookmarkingUser.avatarVersion}
				className="size-4"
			/>
		),
	}))
	return (
		<div className="space-y-1">
			<p>Remove your bookmark</p>
			<TooltipSection tooltipLines={bookmarkedByLines} totalLineCount={totalCount} />
		</div>
	)
}
