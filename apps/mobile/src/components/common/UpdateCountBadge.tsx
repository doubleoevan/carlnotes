import {
	type UsePageUpdateBadgesOptions,
	type UserMenuBadgeLabel,
	usePageUpdateBadges,
	useUserMenuUpdateBadges,
} from "@carlnotes/core/hooks/useUpdateCounts"
import { COMMENT_MENTIONS_TITLE } from "@carlnotes/core/lib/socialLabels"
import {
	toListedLines,
	toUpdateAccessibleLabel,
	toUpdateCount,
	toUpdateSections,
	type UpdateBadges,
	type UpdateSection,
} from "@carlnotes/core/lib/updateCounts"
import { loadNoteBadgeDetails } from "@carlnotes/core/stores/noteBadgeStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { type Href, router } from "expo-router"
import { type ComponentRef, type ReactNode, type RefObject, useEffect, useRef, useState } from "react"
import { Pressable, View } from "react-native"
import { toChatRoomHref } from "@/components/chat/chatNavigation"
import { toTouchTargetHitSlop } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { CommentMentionList } from "@/components/social/CommentMentionList"
import { captureVisitEvent } from "@/visitAnalytics"
import { CountBadge } from "./CountBadge"
import { Sheet } from "./Sheet"

/**
 * Shows one badge that sums the given updates, or nothing while no update waits. A long press lists each update.
 * A decorative badge is hidden from a screen reader, because the control around the badge reads the count.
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
	onPress,
	isDecorative = false,
	className,
	countBadgeClassName,
}: Partial<UpdateBadges> & {
	// where the badge's press goes, or nothing for a badge inside a control that reads its count itself
	href?: Href
	// what the badge's press does instead of going there
	onPress?: () => void
	isDecorative?: boolean
	// the badge's placement, and the count's size
	className?: string
	countBadgeClassName?: string
}) {
	// share the long press and focus return with menu controls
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
	const { triggerRef, unreadCount, handleOpenUpdatesSheet, updatesSheetHint, updatesSheet } =
		useUpdatesSheet(updateBadges)
	if (unreadCount === 0) {
		return null
	}
	if (isDecorative) {
		return (
			<View className={className} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
				<CountBadge count={unreadCount} className={countBadgeClassName} />
			</View>
		)
	}

	// a press runs the badge's own press, follows the destination, or opens the sheet if the badge goes nowhere
	const handlePress = (): void => {
		if (onPress) {
			onPress()
		} else if (href) {
			router.push(href)
		} else {
			handleOpenUpdatesSheet?.()
		}
	}
	return (
		<>
			<Pressable
				ref={triggerRef}
				accessibilityRole="button"
				accessibilityLabel={`${unreadCount}${toUpdateAccessibleLabel(updateBadges)}`}
				accessibilityHint={updatesSheetHint}
				hitSlop={toTouchTargetHitSlop(24)}
				className={cn("min-h-6 min-w-6 items-center justify-center", className)}
				onPress={handlePress}
				onLongPress={handleOpenUpdatesSheet}
			>
				<CountBadge count={unreadCount} className={countBadgeClassName} />
			</Pressable>
			{updatesSheet}
		</>
	)
}

/**
 * Shows a user menu row's badge beside the title of the page that row opens, reading the stores in this leaf alone.
 */
export function UserMenuUpdateCountBadge({ label, className }: { label: UserMenuBadgeLabel; className?: string }) {
	return <UpdateCountBadge {...useUserMenuUpdateBadges()[label]} className={className} />
}

/**
 * Sums a page's mentions, note changes and any invitation on its Activity row beside its name. Its
 * press opens the chat room if a chat mention waits, else the mentions list in a sheet if a Comment Mention waits,
 * else the page.
 */
export function PageUpdateCountBadge({
	topicId,
	teamId,
	pendingTopicInvite,
	href,
	className,
}: UsePageUpdateBadgesOptions & {
	// where the badge's press goes instead of the page
	href?: Href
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

	// a waiting chat mention sends the press to its chat room, else it goes to the page
	const pageHref: Href = href ?? (topicId ? `/topics/${topicId}` : `/teams/${teamId}`)

	// a waiting Comment Mention with no chat mention opens the mentions list instead, and reports the open by its place
	const [isMentionListOpen, setIsMentionListOpen] = useState(false)
	const hasMentionList = !hasChatMention && commentMentions.length > 0
	const handleOpenMentionList = (): void => {
		captureVisitEvent("social_mention_badge_open", { place: "title" })
		setIsMentionListOpen(true)
	}
	return (
		<>
			<UpdateCountBadge
				chatMentions={chatMentions}
				commentMentions={commentMentions}
				noteBadges={noteBadges}
				noteTotals={noteTotals}
				invites={invites}
				countBadgeClassName={pendingTopicInvite ? "min-w-5 text-xs leading-5" : undefined}
				href={hasChatMention ? toChatRoomHref({ topicId, teamId, chatTeamId }) : pageHref}
				onPress={hasMentionList ? handleOpenMentionList : undefined}
				className={className}
			/>
			{/* the list of every unseen mention, each row opening its Comment */}
			{isMentionListOpen ? (
				<Sheet title={COMMENT_MENTIONS_TITLE} onClose={() => setIsMentionListOpen(false)}>
					<CommentMentionList onChoose={() => setIsMentionListOpen(false)} />
				</Sheet>
			) : null}
		</>
	)
}

/**
 * Gives the control that owns the badge a long press while updates wait, and restores focus on dismissal.
 */
export function useUpdatesSheet(updateBadges?: UpdateBadges): {
	triggerRef: RefObject<ComponentRef<typeof View> | null>
	unreadCount: number
	handleOpenUpdatesSheet: (() => void) | undefined
	updatesSheetHint: string | undefined
	updatesSheet: ReactNode
} {
	// allow a long press to navigate when there are no updates
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	const [isUpdatesSheetOpen, setIsUpdatesSheetOpen] = useState(false)
	const unreadCount = updateBadges ? toUpdateCount(updateBadges) : 0
	const updatesSheetHint = unreadCount > 0 ? "Long press to see what is waiting" : undefined
	const handleOpenUpdatesSheet =
		unreadCount > 0
			? () => {
					if (updateBadges?.noteTotals) {
						void loadNoteBadgeDetails()
					}
					setIsUpdatesSheetOpen(true)
				}
			: undefined
	// prevent later updates from reopening a sheet that cleared during a refresh
	useEffect(() => {
		if (unreadCount === 0) {
			setIsUpdatesSheetOpen(false)
		}
	}, [unreadCount])
	const updatesSheet =
		isUpdatesSheetOpen && updateBadges && unreadCount > 0 ? (
			<Sheet title="Updates" triggerRef={triggerRef} onClose={() => setIsUpdatesSheetOpen(false)}>
				<View className="gap-3 px-2 pb-2">
					{toUpdateSections(updateBadges).map((section) => (
						<UpdatesSheetSection key={section.heading} section={section} />
					))}
				</View>
			</Sheet>
		) : null
	return { triggerRef, unreadCount, handleOpenUpdatesSheet, updatesSheetHint, updatesSheet }
}

// one group of the sheet: its heading, its first listed lines, and the count of the rest
function UpdatesSheetSection({ section }: { section: UpdateSection }) {
	const { listedLines, moreLinesLabel } = toListedLines(section.lines, undefined, section.totalLineCount)
	return (
		<View className="gap-1">
			<Text className="font-semibold">{section.heading}</Text>
			{listedLines.map((line) => (
				<Text key={line.key} className="text-sm">
					{"• "}
					{line.parts.map((part) =>
						part.isLabel ? (
							<Text key={part.key} className="text-sm font-semibold">
								{part.text}
							</Text>
						) : (
							part.text
						),
					)}
				</Text>
			))}
			{moreLinesLabel ? <Text className="text-sm">{moreLinesLabel}</Text> : null}
		</View>
	)
}
