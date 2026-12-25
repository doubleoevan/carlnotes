// the hosts block that every prompt the two hosts speak in splices: who they are, how each one talks, and the speaker
// value that each host's lines have
import { toPodcastEpisodeSpeakersSentence } from "@carlnotes/contracts/podcastEpisodes"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"

/**
 * Returns the hosts prompt written with each host's speaker value.
 */
export async function toPodcastEpisodeHostsBlock(): Promise<string> {
	const [{ template }, showMentionsBlock] = await Promise.all([
		fetchPromptTemplate("podcast-episode-hosts"),
		loadPromptFragment("podcast-show-mentions"),
	])
	return writePrompt(template, {}, { showMentionsBlock, podcastEpisodeSpeakers: toPodcastEpisodeSpeakersSentence() })
}

// Recorded episodes share a glossary. Playback questions already have the chat glossary and their own docs search.
export async function toRecordingHostsBlock(docsBlock = ""): Promise<string> {
	const [hosts, glossary] = await Promise.all([
		toPodcastEpisodeHostsBlock(),
		fetchPromptTemplate("podcast-episode-glossary"),
	])
	return [hosts, writePrompt(glossary.template, { docsBlock })].join("\n\n")
}
