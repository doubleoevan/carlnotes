import { PODCAST_EPISODE_DESCRIPTION_MAX_CHARS, PODCAST_EPISODE_TITLE_MAX_CHARS } from "@carlnotes/contracts/podcast"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"

// A registry version may still refer to the limits directly.
export async function loadPodcastEpisodeOutlineBlocks(): Promise<{
	titleMaxChars: string
	descriptionMaxChars: string
	podcastTitleLimitBlock: string
	podcastDescriptionLimitBlock: string
}> {
	// The two shows have different outlines and the same publishing limits.
	const [title, description] = await Promise.all([
		fetchPromptTemplate("podcast-episode-title-limit"),
		fetchPromptTemplate("podcast-episode-description-limit"),
	])
	const limits = {
		titleMaxChars: String(PODCAST_EPISODE_TITLE_MAX_CHARS),
		descriptionMaxChars: String(PODCAST_EPISODE_DESCRIPTION_MAX_CHARS),
	}
	return {
		...limits,
		podcastTitleLimitBlock: writePrompt(title.template, {}, limits),
		podcastDescriptionLimitBlock: writePrompt(description.template, {}, limits),
	}
}

// Both shows use the same recorded opening for the goodbye.
export async function loadPodcastEpisodeSegmentBlocks(goodbyeOpening: string): Promise<{
	podcastAudienceBlock: string
	podcastSpeechBlock: string
	goodbyeOpening: string
	segmentInstructionsBlock: string
	segmentMaterialBlock: string
	podcastSignOffBlock: string
}> {
	const [podcastAudienceBlock, podcastSpeechBlock, signOff, segmentMaterialBlock, segmentInstructionsBlock] =
		await Promise.all([
			loadPromptFragment("podcast-episode-audience"),
			loadPromptFragment("podcast-episode-speech"),
			fetchPromptTemplate("podcast-episode-sign-off"),
			loadPromptFragment("podcast-segment-material"),
			loadPromptFragment("podcast-segment-instructions"),
		])
	return {
		podcastAudienceBlock,
		podcastSpeechBlock,
		goodbyeOpening,
		segmentMaterialBlock,
		segmentInstructionsBlock,
		podcastSignOffBlock: writePrompt(signOff.template, {}, { goodbyeOpening }),
	}
}
