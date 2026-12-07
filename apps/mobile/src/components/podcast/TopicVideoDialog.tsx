import {
	TopicVideoDialog as SharedTopicVideoDialog,
	type TopicVideoDialogElements,
	type TopicVideoDialogInput,
} from "@carlnotes/core/components/TopicVideoDialog"
import { type ComponentRef, type RefObject, useMemo } from "react"
import { View } from "react-native"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Sheet } from "@/components/common/Sheet"
import { InspectionWorkspacesPopover } from "@/components/inspection/InspectionWorkspacesPopover"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { ChapterPlaylistSlot } from "./ChapterPlaylistSlot"
import { PodcastEpisodeByline } from "./PodcastEpisodeByline"
import { TOPIC_VIDEO_PLAYER_ELEMENTS, TopicVideoPlayer } from "./TopicVideoPlayer"

const elements: Omit<TopicVideoDialogElements, "Frame"> = {
	playlist: {
		...TOPIC_VIDEO_PLAYER_ELEMENTS,
		Slot: ChapterPlaylistSlot,
		Loading: () => <CoffeeLoading className="aspect-video w-full min-h-0" />,
		Action: ({ label, onPress, disabled }) => (
			<Button variant="outline" size="sm" accessibilityLabel={label} disabled={disabled} onPress={onPress}>
				<Text>{label}</Text>
			</Button>
		),
		Byline: PodcastEpisodeByline,
		EpisodeLink: ({ href, children }) => (
			<AnchorLink href={href} accessibilityLabel={children}>
				<Text className="font-display text-lg leading-tight text-link">{children}</Text>
			</AnchorLink>
		),
	},
	Player: TopicVideoPlayer,
	Loading: () => <CoffeeLoading className="aspect-video w-full min-h-0" />,
	Failure: ({ children }) => (
		<Text accessibilityRole="alert" className="text-sm text-destructive">
			{children}
		</Text>
	),
	Workspaces: ({ modulePaths }) => <InspectionWorkspacesPopover modulePaths={modulePaths} variant="pill" />,
}

/**
 * Adapts the Video dialog to a sheet, which returns focus to the control that opened it.
 */
export function TopicVideoDialog({
	triggerRef,
	...props
}: TopicVideoDialogInput & {
	triggerRef?: RefObject<ComponentRef<typeof View> | null>
}) {
	// keep the frame renderer stable while the podcast episode loads
	const platformElements = useMemo<TopicVideoDialogElements>(
		() => ({
			...elements,
			// the sheet, with what sits at the top right over the film
			// biome-ignore lint/correctness/noComponentHookFactories: memoized on the ref, so the sheet stays mounted
			Frame: ({ title, onClose, aside, children }) => (
				<Sheet title={title} onClose={onClose} triggerRef={triggerRef}>
					{aside && <View className="flex-row justify-end pb-2">{aside}</View>}
					{children}
				</Sheet>
			),
		}),
		[triggerRef],
	)
	return <SharedTopicVideoDialog {...props} elements={platformElements} />
}
