// the web podcast episode card: the shared card over a browser link, the topic's image, the play button that plays
// the episode where the card is, a film card's play button over its image, which opens its film in a dialog, and the
// count of an inspection podcast episode's workspaces at the image's top right

import {
	type PodcastEpisodeCardElements,
	type PodcastEpisodeCardProps,
	PodcastEpisodeCard as SharedPodcastEpisodeCard,
} from "@carlnotes/core/components/PodcastEpisodeCard"
import { AnchorLink } from "@/components/common/AnchorLink"
import { CARD_ELEMENTS } from "@/components/common/cardElements"
import { InspectionWorkspacesPopover } from "@/components/inspection/InspectionWorkspacesPopover"
import { STRETCHED_CARD_LINK_CLASS } from "@/lib/styleClasses"
import { PodcastEpisodePlayButton } from "./PodcastEpisodePlayButton"
import { PodcastEpisodeVideoButton } from "./PodcastEpisodeVideoButton"

// the browser elements over the shared card: the title as the link stretched over the whole card, the text, and the
// play button and a film card's play button above the link
export const PODCAST_EPISODE_CARD_ELEMENTS: PodcastEpisodeCardElements = {
	...CARD_ELEMENTS,
	Title: ({ path, label, onOpen, children }) => (
		<AnchorLink href={path} aria-label={label} onClick={onOpen} className={STRETCHED_CARD_LINK_CLASS}>
			{children}
		</AnchorLink>
	),
	Details: ({ children }) => <span className="text-muted-foreground text-xs">{children}</span>,
	// the play button sits above the stretched link
	PlayButton: ({ podcastEpisode }) => (
		<div className="relative">
			<PodcastEpisodePlayButton podcastEpisode={podcastEpisode} size="default" />
		</div>
	),
	VideoButton: PodcastEpisodeVideoButton,
	// the workspaces' pill sits above the stretched link at the image's top right
	Workspaces: ({ modulePaths }) => (
		<div className="absolute top-2 right-2">
			<InspectionWorkspacesPopover modulePaths={modulePaths} variant="pill" />
		</div>
	),
}

/**
 * Renders the shared podcast episode card with browser links and the player's play button.
 */
export function PodcastEpisodeCard(props: PodcastEpisodeCardProps) {
	return <SharedPodcastEpisodeCard {...props} elements={PODCAST_EPISODE_CARD_ELEMENTS} />
}
