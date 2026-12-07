import {
	TopicVideoDialog as SharedTopicVideoDialog,
	type TopicVideoDialogElements,
	type TopicVideoDialogInput,
} from "@carlnotes/core/components/TopicVideoDialog"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { AnchorLink } from "@/components/common/AnchorLink"
import { InspectionWorkspacesPopover } from "@/components/inspection/InspectionWorkspacesPopover"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/primitives/dialog"
import { ChapterPlaylistSlot } from "./ChapterPlaylistSlot"
import { PodcastEpisodeByline } from "./PodcastEpisodeByline"
import { TOPIC_VIDEO_PLAYER_ELEMENTS, TopicVideoPlayer } from "./TopicVideoPlayer"

const elements: TopicVideoDialogElements = {
	// the title, with what sits at the top right before the close
	Frame: ({ title, onClose, aside, children }) => (
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent data-topic-video-dialog="" aria-describedby={undefined} className="sm:max-w-3xl [&>*]:min-w-0">
				<div className="flex items-center gap-3 pr-8">
					<DialogTitle className="min-w-0 flex-1">{title}</DialogTitle>
					{aside}
				</div>
				{children}
			</DialogContent>
		</Dialog>
	),
	playlist: {
		...TOPIC_VIDEO_PLAYER_ELEMENTS,
		Slot: ChapterPlaylistSlot,
		Loading: () => <CoffeeLoading className="aspect-video w-full min-h-0" />,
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
	Loading: () => <CoffeeLoading className="aspect-video w-full min-h-0" />,
	Failure: ({ children }) => (
		<p role="alert" className="text-sm text-destructive">
			{children}
		</p>
	),
	Workspaces: ({ modulePaths }) => <InspectionWorkspacesPopover modulePaths={modulePaths} variant="pill" />,
}

/**
 * Adapts the Video dialog to the browser's dialog.
 */
export function TopicVideoDialog(props: TopicVideoDialogInput) {
	return <SharedTopicVideoDialog {...props} elements={elements} />
}
