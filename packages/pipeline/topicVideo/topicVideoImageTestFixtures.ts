// the paid scene and image that a film poster or chapter draws in tests
import { spyOn } from "bun:test"
import * as topicImageOriginals from "../topicImages/renderTopicImageOriginal"
import * as topicImageScenes from "../topicImages/writeTopicImageScene"

/** Stubs a successful paid scene and draw with the supplied image. */
export function stubTopicVideoImageDraw(original: topicImageOriginals.RenderedTopicImageOriginal): {
	writeScene: ReturnType<typeof spyOn>
	renderOriginal: ReturnType<typeof spyOn>
} {
	// write the scene when the image model needs it
	const writeScene = spyOn(topicImageScenes, "writeTopicImageScene").mockResolvedValue("A harbor at dusk.")
	const renderOriginal = spyOn(topicImageOriginals, "renderTopicImageOriginal").mockImplementation(
		async ({ scene }) => {
			if (typeof scene === "function") {
				await scene()
			}
			return original
		},
	)
	return { writeScene, renderOriginal }
}
