import {
	TopicVideoDialog as SharedTopicVideoDialog,
	type TopicVideoDialogElements,
	type TopicVideoDialogInput,
} from "@carlnotes/core/components/TopicVideoDialog"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/primitives/dialog"
import { ChapterPlaylistSlot } from "./ChapterPlaylistSlot"
import { PodcastEpisodeByline } from "./PodcastEpisodeByline"
import { TOPIC_VIDEO_PLAYER_ELEMENTS, TopicVideoPlayer } from "./TopicVideoPlayer"

const elements: TopicVideoDialogElements = {
	Frame: ({ title, onClose, children }) => (
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent data-topic-video-dialog="" aria-describedby={undefined} className="sm:max-w-3xl [&>*]:min-w-0">
				<DialogTitle>{title}</DialogTitle>
				{children}
			</DialogContent>
		</Dialog>
	),
	playlist: {
		...TOPIC_VIDEO_PLAYER_ELEMENTS,
		Slot: ChapterPlaylistSlot,
		Loading: () => <CoffeeLoading className="aspect-video w-full min-h-0 text-base" />,
		Action: ({ label, onPress, disabled }) => (
			<Button variant="outline" size="sm" aria-label={label} disabled={disabled} onClick={onPress}>
				{label}
			</Button>
		),
		Byline: PodcastEpisodeByline,
		EpisodeLink: ({ href, children }) => (
			<AnchorLink href={href} className="font-display text-lg leading-tight text-link hover:underline">
				{children}
			</AnchorLink>
		),
	},
	Player: TopicVideoPlayer,
	Loading: () => <CoffeeLoading className="aspect-video w-full min-h-0 text-base" />,
	Failure: ({ children }) => (
		<p role="alert" className="text-sm text-destructive">
			{children}
		</p>
	),
}

/**
 * Adapts the Video dialog to the browser's dialog.
 */
export function TopicVideoDialog(props: TopicVideoDialogInput) {
	return <SharedTopicVideoDialog {...props} elements={elements} />
}
