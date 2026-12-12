import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import {
	type PodcastEpisodePlayerCardElements,
	PodcastEpisodePlayerCard as SharedPodcastEpisodePlayerCard,
} from "@carlnotes/core/components/PodcastEpisodePlayerCard"
import { cn } from "@carlnotes/nightshift/classNames"
import { Rss } from "lucide-react-native"
import { type ComponentProps, type ComponentRef, type RefObject, useMemo } from "react"
import { View } from "react-native"
import { InspectionWorkspacesPopover } from "@/components/inspection/InspectionWorkspacesPopover"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { MoreButton } from "@/components/topic/MoreButton"
import { INFO_CARD_CLASS } from "@/sectionClasses"
import {
	MOBILE_PLAYBACK_CONTROL_BUTTON_CLASS,
	PlaybackSpeedButton,
	SkipPlaybackButtons,
} from "./PlaybackControlButtons"
import { type ChapterTopicFeed, PodcastEpisodeChapters } from "./PodcastEpisodeChapters"
import { PodcastEpisodeDetails } from "./PodcastEpisodeDetails"
import { PodcastEpisodePlayButton } from "./PodcastEpisodePlayButton"
import { isPodcastEpisodeQuestionButtonShown, PodcastEpisodeQuestionButton } from "./PodcastEpisodeQuestionControls"
import { PodcastEpisodeSeekBar } from "./PodcastEpisodeSeekBar"

const elements: PodcastEpisodePlayerCardElements<ChapterTopicFeed> = {
	Group: View,
	Card: ({ children }) => <View className={cn(INFO_CARD_CLASS, "gap-4")}>{children}</View>,
	PlayButton: PodcastEpisodePlayButton,
	Details: PodcastEpisodeDetails,
	Controls: ({ podcastEpisode, playbackRate }) => (
		<>
			<SkipPlaybackButtons />
			<PlaybackSpeedButton playbackRate={playbackRate} />
			{isPodcastEpisodeQuestionButtonShown(podcastEpisode) && (
				<PodcastEpisodeQuestionButton
					podcastEpisode={podcastEpisode}
					className={MOBILE_PLAYBACK_CONTROL_BUTTON_CLASS}
				/>
			)}
		</>
	),
	SeekBar: PodcastEpisodeSeekBar,
	Chapters: PodcastEpisodeChapters,
	FeedButton,
	More: ({ className: _className, ...props }) => <MoreButton {...props} />,
	Feedback: ({ isLoading, errorMessage }) =>
		errorMessage ? (
			<Text accessibilityRole="alert" className="text-sm text-destructive">
				{errorMessage}
			</Text>
		) : isLoading ? (
			<Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">
				Loading audio…
			</Text>
		) : null,
	// the workspaces' count as plain text at the card's top right corner
	Workspaces: ({ modulePaths }) => (
		<View pointerEvents="box-none" className="absolute top-2 right-3">
			<InspectionWorkspacesPopover modulePaths={modulePaths} variant="text" />
		</View>
	),
}

/**
 * Adapts the shared player card to platform controls, Finding sheets, and spoken questions.
 */
export function PodcastEpisodePlayerCard({
	feedButtonRef,
	...props
}: {
	podcastEpisode: PodcastEpisode
	podcastEpisodePath?: string
	chapterTopicFeed: ChapterTopicFeed
	onOpenPodcastFeedDialog?: () => void
	feedButtonRef?: RefObject<ComponentRef<typeof View> | null>
}) {
	// keep the trigger renderer stable while playback position updates
	const platformElements = useMemo(
		() => ({
			...elements,
			// biome-ignore lint/correctness/noComponentHookFactories: memoized on the ref, so the renderer stays mounted
			FeedButton: (buttonProps: ComponentProps<typeof FeedButton>) => (
				<FeedButton {...buttonProps} triggerRef={feedButtonRef} />
			),
		}),
		[feedButtonRef],
	)
	return <SharedPodcastEpisodePlayerCard {...props} elements={platformElements} />
}

// retain a concrete platform target for the feed sheet's focus return
function FeedButton({
	onPress,
	className,
	label,
	triggerRef,
}: ComponentProps<PodcastEpisodePlayerCardElements<ChapterTopicFeed>["FeedButton"]> & {
	triggerRef?: RefObject<ComponentRef<typeof View> | null>
}) {
	return (
		<Button ref={triggerRef} onPress={onPress} className={className} accessibilityLabel={label}>
			<Icon as={Rss} className="size-4" />
			<Text>{label}</Text>
		</Button>
	)
}
