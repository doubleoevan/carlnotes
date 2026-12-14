import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { FILM_ANCHOR_ID } from "@carlnotes/contracts/podcastEpisodes"
import { TopicVideoPlayer } from "@carlnotes/core/components/TopicVideoPlayer"
import { useEffect, useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { PodcastEpisodeAudio } from "@/components/podcast/PodcastEpisodeAudio"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import {
	toLoadedPodcastEpisode,
	unloadPodcastEpisode,
	useIsPodcastPlayerShown,
	usePodcastEpisodePlayer,
} from "@/stores/podcastEpisodePlayerStore"
import { MCP_VIEW_FILM_PLAYER_ELEMENTS } from "./mcpViewFilmPlayerElements"

/**
 * A MCP view's one podcast player, the site's own, which every play button in the MCP view plays through. If the host's
 * frame blocks the audio, or its play token has expired, the player gives way to a link to the podcast episode's page.
 * A loaded podcast episode with a film plays it in the frame while films play there, and otherwise links to the film
 * player on its page. With isFilmShown false it shows neither. With isVisitorOnly the player never reads the
 * session.
 */
export function McpViewPodcastPlayer({
	isFilmShown = true,
	isVisitorOnly = false,
}: {
	isFilmShown?: boolean
	isVisitorOnly?: boolean
}) {
	// the podcast episode whose audio failed, which the link names
	const [blockedPodcastEpisode, setBlockedPodcastEpisode] = useState<PodcastEpisode | null>(null)
	const isPlayerShown = useIsPodcastPlayerShown()
	const { podcastEpisode: loadedPodcastEpisode } = usePodcastEpisodePlayer()

	// an audio error unloads the podcast episode and keeps it for the link
	useEffect(() => {
		const audioElement = document.querySelector("audio")
		const handleAudioError = (): void => {
			const loadedPodcastEpisode = toLoadedPodcastEpisode()
			if (loadedPodcastEpisode) {
				setBlockedPodcastEpisode(loadedPodcastEpisode)
				unloadPodcastEpisode(loadedPodcastEpisode.id)
			}
		}
		audioElement?.addEventListener("error", handleAudioError)
		return () => audioElement?.removeEventListener("error", handleAudioError)
	}, [])
	return (
		<>
			<PodcastEpisodeAudio isVisitorOnly={isVisitorOnly} />
			{/* the film in the frame, while the MCP view's data includes its files */}
			{isFilmShown && isPlayerShown && loadedPodcastEpisode?.video && (
				<div className="mt-3">
					<TopicVideoPlayer podcastEpisode={loadedPodcastEpisode} isCard elements={MCP_VIEW_FILM_PLAYER_ELEMENTS} />
				</div>
			)}
			{/* the film player on the loaded podcast episode's page, while films play outside the frame */}
			{isFilmShown &&
				isPlayerShown &&
				!loadedPodcastEpisode?.video &&
				loadedPodcastEpisode?.hasVideo &&
				loadedPodcastEpisode.pagePath && (
					<p className="text-muted-foreground mt-3 text-sm">
						<AnchorLink href={`${loadedPodcastEpisode.pagePath}#${FILM_ANCHOR_ID}`} className={STANDALONE_LINK_CLASS}>
							Watch on CarlNotes
						</AnchorLink>
					</p>
				)}
			{/* the space the fixed player bar covers, so it never hides the MCP view's last row */}
			{isPlayerShown && <div className="h-16" aria-hidden="true" />}
			{/* the podcast episode page's link in place of a player that cannot play here */}
			{blockedPodcastEpisode?.pagePath && !isPlayerShown && (
				<p className="text-muted-foreground mt-3 text-sm">
					Playback could not start.{" "}
					<AnchorLink href={blockedPodcastEpisode.pagePath} className={STANDALONE_LINK_CLASS}>
						Listen on CarlNotes
					</AnchorLink>
				</p>
			)}
		</>
	)
}
