import {
	type UsePageUpdateBadgesOptions,
	useAllUpdateBadges,
	usePageUpdateBadges,
} from "@carlnotes/core/hooks/useUpdateCounts"
import {
	toListedLines,
	toMenuTriggerLabel,
	toUpdateAccessibleLabel,
	toUpdateCount,
	toUpdateSections,
	type UpdateBadges,
	type UpdateLine,
} from "@carlnotes/core/lib/updateCounts"
import { loadNoteBadgeDetails } from "@carlnotes/core/stores/noteBadgeStore"
import { cn } from "@carlnotes/nightshift/classNames"
import type * as React from "react"
import { useState } from "react"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/primitives/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"
import { CommentMentionListPanel } from "@/components/social/CommentMentionBadge"
import { CommentMentionList } from "@/components/social/CommentMentionList"
import { captureVisitEvent } from "@/lib/visitAnalytics"
import { AnchorLink } from "./AnchorLink"
import { CountBadge } from "./CountBadge"

// one line of a tooltip section, keyed by the thing that it names.
// a marker, such as an avatar, shows in place of the line's bullet
export type TooltipLine = { key: string; line: React.ReactNode; marker?: React.ReactNode }

/**
 * Bolds a label in a tooltip: a user, a topic, a team, or a note.
 */
export function TooltipLabel({ children }: { children: string }) {
	return <span className="font-semibold">{children}</span>
}

/**
 * One tooltip section, with an optional heading over its lines, the first listedLineCount listed and the rest counted.
 */
export function TooltipSection({
	heading,
	tooltipLines,
	listedLineCount,
	totalLineCount,
}: {
	heading?: string
	tooltipLines: TooltipLine[]
	listedLineCount?: number
	totalLineCount?: number
}) {
	// a section whose lines have markers shows each marker in place of a bullet, and the rest are counted
	const hasMarkers = tooltipLines.some((tooltipLine) => tooltipLine.marker)
	const { listedLines, moreLinesLabel } = toListedLines(tooltipLines, listedLineCount, totalLineCount)
	return (
		<div>
			{heading ? <p className="font-semibold">{heading}</p> : null}
			<ul className={hasMarkers ? "mt-0.5 space-y-0.5" : "list-disc pl-4"}>
				{listedLines.map(({ key, line, marker }) => (
					<li key={key} className={hasMarkers ? "flex items-center gap-1.5" : undefined}>
						{marker}
						{line}
					</li>
				))}
			</ul>
			{moreLinesLabel && <p>{moreLinesLabel}</p>}
		</div>
	)
}

/**
 * Renders a shared update line as a tooltip line, its labels bold.
 */
export function toTooltipLine(updateLine: UpdateLine): TooltipLine {
	return {
		key: updateLine.key,
		line: updateLine.parts.map((part) =>
			part.isLabel ? <TooltipLabel key={part.key}>{part.text}</TooltipLabel> : part.text,
		),
	}
}

/**
 * Shows one badge that sums the given updates, with a tooltip heading for each kind of update. The badge is a link if
 * an href is given, and nothing shows while no update waits.
 */
export function UpdateCountBadge({
	chatMentions = [],
	chatMentionCount,
	commentMentions = [],
	noteBadges = [],
	noteTotals,
	invites = [],
	transferNotices = [],
	topicInviteCount,
	openReportCount = 0,
	href,
	onClick,
	onMouseEnter,
	className,
	countBadgeClassName,
}: Partial<UpdateBadges> & {
	// where the badge's click goes, and what else it does
	href?: string
	onClick?: (event: React.MouseEvent) => void
	onMouseEnter?: () => void
	// the trigger's placement, and the count's size
	className?: string
	countBadgeClassName?: string
}) {
	const updateBadges = {
		chatMentions,
		chatMentionCount,
		commentMentions,
		noteBadges,
		noteTotals,
		invites,
		topicInviteCount,
		transferNotices,
		openReportCount,
	}
	const unreadCount = toUpdateCount(updateBadges)
	if (unreadCount === 0) {
		return null
	}

	// a screen reader hears the shown count, then each waiting group's own label
	const countBadge = (
		<>
			<CountBadge count={unreadCount} className={countBadgeClassName} />
			<span className="sr-only">{toUpdateAccessibleLabel(updateBadges)}</span>
		</>
	)

	// the trigger is a link when the badge goes somewhere, else a status
	return (
		<Tooltip
			onOpenChange={(open) => {
				if (open && noteTotals) {
					void loadNoteBadgeDetails()
				}
			}}
		>
			<TooltipTrigger asChild>
				{href ? (
					<AnchorLink
						href={href}
						onClick={onClick}
						onMouseEnter={onMouseEnter}
						// the padding grows the link to the 24-pixel minimum target, and the negative margin keeps the count in place
						className={cn("-m-1 p-1", className)}
					>
						{countBadge}
					</AnchorLink>
				) : (
					<span role="status" className={className}>
						{countBadge}
					</span>
				)}
			</TooltipTrigger>
			<TooltipContent className="grid max-w-[min(28rem,calc(100vw-1rem))] gap-2">
				{toUpdateSections(updateBadges).map((section) => (
					<TooltipSection
						key={section.heading}
						heading={section.heading}
						tooltipLines={section.lines.map(toTooltipLine)}
						totalLineCount={section.totalLineCount}
					/>
				))}
			</TooltipContent>
		</Tooltip>
	)
}

/**
 * Shows a menu trigger's one badge, which sums every update that waits for the user, with the trigger's accessible
 * name: its own name, then each waiting group's label.
 */
export function MenuTriggerUpdateCountBadge({
	name,
	className,
	countBadgeClassName,
}: {
	// the trigger's own name, such as Menu
	name: string
	// the badge's placement on the trigger, and the count's size
	className?: string
	countBadgeClassName?: string
}) {
	// every update that waits for the user
	const updateBadges = useAllUpdateBadges()
	return (
		<>
			{/* the trigger's name, read from its content. a screen reader skips the status badge inside a button */}
			<span className="sr-only">{toMenuTriggerLabel(name, updateBadges)}</span>
			<UpdateCountBadge {...updateBadges} className={className} countBadgeClassName={countBadgeClassName} />
		</>
	)
}

/**
 * Sums a page's mentions, note changes and any invitation on its Activity row.
 * A click opens chat for chat mentions, the list for other mentions, or the page for everything else.
 */
export function PageUpdateCountBadge({
	topicId,
	teamId,
	pendingTopicInvite,
	href,
	onClick,
	onMouseEnter,
	className,
}: UsePageUpdateBadgesOptions & {
	// where the badge's click goes instead of the topic's chat room
	href?: string
	// a page title's badge opens the chat here instead of following the link
	onClick?: (event: React.MouseEvent) => void
	onMouseEnter?: () => void
	className?: string
}) {
	// the page's waiting groups, already minus the chat rooms and notes opened this session
	const {
		chatMentions,
		commentMentions = [],
		noteBadges,
		noteTotals,
		invites,
		hasChatMention,
		chatTeamId,
	} = usePageUpdateBadges({ topicId, teamId, pendingTopicInvite })

	// a waiting chat mention sends the click to the chat, else it goes to the notes' page
	const pageHref = href ?? (topicId ? `/topics/${topicId}` : `/teams/${teamId}`)
	const chatHref = href ?? `${pageHref}?chat=${chatTeamId}`

	// a waiting Comment Mention with no chat mention opens the mentions list instead, and reports the open by its place
	const [isMentionListOpen, setIsMentionListOpen] = useState(false)
	const handleClick = (event: React.MouseEvent): void => {
		if (hasChatMention) {
			onClick?.(event)
			return
		}
		if (commentMentions.length > 0) {
			event.preventDefault()
			captureVisitEvent("social_mention_badge_open", { place: "title" })
			setIsMentionListOpen(true)
		}
	}
	return (
		<Popover open={isMentionListOpen} onOpenChange={setIsMentionListOpen}>
			{/* Give an invitation its own space beside the Topic name in the fixed column. */}
			<PopoverAnchor asChild>
				<span className={cn("z-10 flex", pendingTopicInvite ? "shrink-0" : "absolute -top-2 -right-3.5", className)}>
					<UpdateCountBadge
						chatMentions={chatMentions}
						commentMentions={commentMentions}
						noteBadges={noteBadges}
						noteTotals={noteTotals}
						invites={invites}
						className={pendingTopicInvite ? "m-0 flex items-center justify-center pointer-coarse:size-12" : undefined}
						href={hasChatMention ? chatHref : pageHref}
						onClick={handleClick}
						onMouseEnter={onMouseEnter}
					/>
				</span>
			</PopoverAnchor>
			<PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)]" bodyClassName="p-2">
				<CommentMentionListPanel>
					<CommentMentionList onChoose={() => setIsMentionListOpen(false)} />
				</CommentMentionListPanel>
			</PopoverContent>
		</Popover>
	)
}
