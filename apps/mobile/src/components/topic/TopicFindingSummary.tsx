import type { TopicFinding } from "@carlnotes/contracts/findings"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toPlainText } from "@carlnotes/contracts/spokenText"
import { toOneLineText } from "@carlnotes/contracts/text"
import { hasFindingSkillAction } from "@carlnotes/core/components/FindingSkillAction"
import {
	type ResourceMetadataComponents,
	ResourceMetadata as SharedResourceMetadata,
} from "@carlnotes/core/components/ResourceMetadata"
import { useTeamBookmarks } from "@carlnotes/core/hooks/useTeamBookmarks"
import { cn } from "@carlnotes/nightshift/classNames"
import { fontFamilies } from "@carlnotes/nightshift/typography"
import { Bookmark } from "lucide-react-native"
import type { ComponentRef, ReactNode, RefObject } from "react"
import { Pressable, Text, View } from "react-native"
import { HostFavicon } from "@/components/common/HostFavicon"
import { FindingChapterPill } from "@/components/podcast/PodcastEpisodePill"
import { Button, toTouchTargetHitSlop } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { useFontScaledSize } from "@/hooks/useFontScaledSize"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import { FindingSkillAction } from "./FindingSkillAction"

// the finding, its place in the list, and the pressable title that opens its details
type TopicFindingSummaryProps = {
	resource: TopicFinding
	topicFindingRank?: number | null
	latestPodcastEpisode?: PodcastEpisode | null
	isBookmarkOnLine?: boolean
	metadata?: ReactNode
	children?: ReactNode
	triggerRef: RefObject<ComponentRef<typeof View> | null>
	isInfoOpen: boolean
	onOpen: () => void
}

/**
 * Shows a finding's rank, title, and source in the web's two-line layout, with its package's Skill at the far right.
 */
export function TopicFindingSummary({
	resource,
	topicFindingRank = 1,
	latestPodcastEpisode,
	metadata,
	isBookmarkOnLine,
	children,
	triggerRef,
	isInfoOpen,
	onOpen,
}: TopicFindingSummaryProps) {
	// format the title, which a consumed finding shows muted
	const title = toOneLineText(toPlainText(resource.title ?? "")) || resource.url
	return (
		<View className="flex-row items-start gap-2.5">
			{/* a saved finding takes the rank's place */}
			<FindingRank rank={topicFindingRank} isBookmarked={resource.isBookmarked && !isBookmarkOnLine} />
			<View className="flex-1 flex-row flex-wrap items-center gap-x-2.5 gap-y-1">
				{/* the title keeps a third of the row. a wider action then wraps below it, as it does with large text */}
				<View className="min-w-1/3 flex-1 gap-0.5">
					{/* expose the details separately from the podcast and parent Topic links.
					    a title beside View Skill or Make a Skill may take two lines, so a long package name keeps its version */}
					<FindingTitleButton
						title={title}
						isMuted={resource.isConsumed}
						numberOfLines={metadata || hasFindingSkillAction(resource) ? 2 : 1}
						accessibilityHint="Opens Carl's notes and finding actions"
						triggerRef={triggerRef}
						isInfoOpen={isInfoOpen}
						onOpen={onOpen}
					/>
					<ResourceMetadata
						metadata={metadata}
						resource={resource}
						latestPodcastEpisode={latestPodcastEpisode}
						isBookmarkOnLine={isBookmarkOnLine}
					>
						{children}
					</ResourceMetadata>
				</View>
				{/* the Skill of the finding's package, or an admin's Make a Skill button.
				    the key gives a recycled row a new button for its new finding */}
				<FindingSkillAction key={resource.findingId} finding={resource} className="ml-auto max-w-full" />
			</View>
		</View>
	)
}

/**
 * A finding row's rank in the display font, in a column that keeps a two-digit rank inside it, or the bookmark in its
 * place.
 */
export function FindingRank({ rank, isBookmarked = false }: { rank?: number | null; isBookmarked?: boolean }) {
	const rankWidth = useFontScaledSize(16)
	return (
		<View style={{ width: rankWidth }} className="items-center pt-0.5">
			{isBookmarked ? (
				<Icon as={Bookmark} className="size-3.5 text-link" fill="currentColor" accessibilityLabel="Bookmarked" />
			) : (
				<Text
					style={{
						...toTypeRoleStyle("body"),
						fontFamily: fontFamilies.display.name,
						width: rankWidth * 2,
						textAlign: "center",
					}}
					numberOfLines={1}
					className="text-muted-foreground"
				>
					{rank}
				</Text>
			)}
		</View>
	)
}

/**
 * A finding row's title, which opens its details sheet: bold, or muted in body type once it is read or closed.
 */
export function FindingTitleButton({
	title,
	isMuted,
	numberOfLines,
	accessibilityHint,
	triggerRef,
	isInfoOpen,
	onOpen,
}: {
	title: string
	isMuted: boolean
	numberOfLines: number
	accessibilityHint: string
	triggerRef: RefObject<ComponentRef<typeof View> | null>
	isInfoOpen: boolean
	onOpen: () => void
}) {
	return (
		<Pressable
			ref={triggerRef}
			accessibilityRole="button"
			accessibilityLabel={`Details for ${title}`}
			accessibilityHint={accessibilityHint}
			accessibilityState={{ expanded: isInfoOpen }}
			hitSlop={toTouchTargetHitSlop(20)}
			onPress={(event) => {
				event.stopPropagation()
				onOpen()
			}}
		>
			<Text
				style={toTypeRoleStyle(isMuted ? "body" : "label")}
				className={cn("text-card-foreground", isMuted && "text-muted-foreground")}
				numberOfLines={numberOfLines}
			>
				{title}
			</Text>
		</Pressable>
	)
}

/**
 * Shows the source favicon, host, and publication age with a safe image fallback, then the children, such as the
 * finding's topic, and the chapter pill.
 */
export function ResourceMetadata({
	resource,
	latestPodcastEpisode,
	metadata,
	isBookmarkOnLine,
	children,
}: Pick<TopicFindingSummaryProps, "resource" | "latestPodcastEpisode" | "isBookmarkOnLine" | "metadata" | "children">) {
	return (
		<View className="gap-1">
			<View className="flex-row flex-wrap items-center gap-1.5">
				{metadata ?? <SharedResourceMetadata resource={resource} components={RESOURCE_METADATA_COMPONENTS} />}
				{children}
				<FindingChapterPill podcastEpisode={latestPodcastEpisode} findingId={resource.findingId} />
				{isBookmarkOnLine && resource.isBookmarked ? (
					<Icon as={Bookmark} className="size-3.5 text-link" fill="currentColor" accessibilityLabel="Bookmarked" />
				) : null}
			</View>
			{resource.teamBookmarks.length > 0 ? <BookmarkNames resource={resource} /> : null}
		</View>
	)
}

// Request the next page only when the reader asks to see more names.
function BookmarkNames({ resource }: { resource: TopicFinding }) {
	const { members, remainingMemberCount, canLoadMore, isFetching, isError, loadMore } = useTeamBookmarks(resource)
	const memberNames = members.map((profile) => profile.username).join(", ")
	const loadMoreLabel = isError ? "Try again" : isFetching ? "Loading…" : `and ${remainingMemberCount} more`
	return (
		<View className="flex-row flex-wrap items-center gap-2">
			<Text style={toTypeRoleStyle("caption")} className="text-muted-foreground">
				{`Bookmarked by ${memberNames}`}
			</Text>
			{canLoadMore ? (
				<Button
					accessibilityLabel="Load more bookmarks"
					variant="link"
					hasFullTouchTarget
					disabled={isFetching}
					onPress={(event) => {
						event.stopPropagation()
						void loadMore()
					}}
				>
					<Text>{loadMoreLabel}</Text>
				</Button>
			) : null}
		</View>
	)
}

// use native text and image fallbacks around the shared source and publication metadata
const RESOURCE_METADATA_COMPONENTS: ResourceMetadataComponents = {
	Favicon: HostFavicon,
	Text: ({ children, isAfterDot }) => (
		<Text
			style={toTypeRoleStyle("caption")}
			className={cn("text-muted-foreground", isAfterDot ? "-ml-0.5" : "shrink")}
			numberOfLines={1}
		>
			{children}
		</Text>
	),
}
