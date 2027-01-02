// the lines that web and mobile show if a podcast episode can't load or play, and while it records or its film renders
export const PODCAST_EPISODE_LOAD_FAILED_TEXT = "This podcast episode could not load. Try again."
export const PODCAST_EPISODE_PLAY_FAILED_TEXT = "This podcast episode could not play. Try again."

// a line the unpublished card shows while work is in progress: its emoji, hidden from a screen reader, and its text
export type PodcastEpisodeProgressLine = { emoji: string; text: string }

// the line while a podcast episode records, and the line while a published podcast episode's film renders
export const PODCAST_EPISODE_RECORDING_LINE: PodcastEpisodeProgressLine = {
	emoji: "🤫",
	text: "Carl and Vienna are recording...",
}
export const TOPIC_VIDEO_RENDERING_LINE: PodcastEpisodeProgressLine = {
	emoji: "🎬",
	text: "Carl and Vienna are filming...",
}
