// the film player of an MCP view and the topic widget, kept apart from the other MCP view elements, so the widget's
// page loads none of the tables those elements import
import type { TopicVideoPlayerElements } from "@carlnotes/core/components/TopicVideoPlayer"
import { TOPIC_VIDEO_PLAYER_ELEMENTS } from "@/components/podcast/TopicVideoPlayer"

// the film's frame reports no controls, so the player keeps picture-in-picture and fullscreen hidden
const ignoreSurfaceControls = (): void => {}

/**
 * The film player elements of an MCP view, which plays the film in the host's frame and never asks the browser for
 * picture-in-picture or fullscreen.
 */
export const MCP_VIEW_FILM_PLAYER_ELEMENTS: TopicVideoPlayerElements = {
	...TOPIC_VIDEO_PLAYER_ELEMENTS,
	Surface: (props) => <TOPIC_VIDEO_PLAYER_ELEMENTS.Surface {...props} onSurfaceControls={ignoreSurfaceControls} />,
}
