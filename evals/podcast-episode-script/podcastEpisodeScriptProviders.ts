// the podcast episode script eval's promptfoo provider, which runs the script writer under test
import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { FULL_PODCAST_EPISODE_MINUTES } from "@carlnotes/contracts/podcastEpisodes"
import {
	generatePodcastEpisodeOutline,
	generatePodcastEpisodeSegment,
	writeCheckedScriptDraft,
} from "@carlnotes/pipeline/podcast/generatePodcastEpisodeScript"
import {
	type PodcastEpisodeOutline,
	toCheckedPodcastEpisodeOutline,
} from "@carlnotes/pipeline/podcast/podcastEpisodeOutline"
import {
	createPodcastEpisodeSegmentCheck,
	type PodcastEpisodeFinding,
	RejectedScriptError,
	toPodcastEpisodeScript,
} from "@carlnotes/pipeline/podcast/podcastEpisodeScript"
import type { ApiProvider, CallApiContextParams, ProviderResponse } from "promptfoo"

// the variables that a case gives the writer. the Topic's name and prompt, and the Findings
export type PodcastEpisodeScriptVariables = {
	topicName: string
	topicMemoryPrompt?: string
	topicPrompt: string
	podcastEpisodeFindings: PodcastEpisodeFinding[]
}

// the JSON output that the writer returns for a case. the outline and the whole script
export type WrittenPodcastEpisode = { outline: PodcastEpisodeOutline; podcastEpisodeScript: PodcastEpisodeScript }

// the writer under test. its output is a WrittenPodcastEpisode, and its metadata has each segment as its call wrote it
export const podcastEpisodeScriptWriter: ApiProvider = {
	id: () => "podcast-episode-script-writer",
	callApi: writeCasePodcastEpisode,
}

// keep recording, billing and database reads outside this fixture
async function writeCasePodcastEpisode(
	_renderedPrompt: string,
	context?: CallApiContextParams,
): Promise<ProviderResponse> {
	return draftEpisode(context?.vars as PodcastEpisodeScriptVariables)
}

export async function draftEpisode(
	variables: PodcastEpisodeScriptVariables,
	writeOutline = generatePodcastEpisodeOutline,
	writeSegment = generatePodcastEpisodeSegment,
): Promise<ProviderResponse> {
	const maxMinutes = FULL_PODCAST_EPISODE_MINUTES
	const inputs = { ...variables, maxMinutes }
	const findingIds = variables.podcastEpisodeFindings.map((f) => f.findingId)
	const drafts: unknown[] = []
	let costDollars = 0
	try {
		// apply the same rejection feedback and final repair as the production outline
		const outline = await writeCheckedScriptDraft(async ({ rejectionReason, isLastScriptDraft }) => {
			const { scriptDraft, costDollars: cost } = await writeOutline({ ...inputs, rejectionReason })
			costDollars += cost
			drafts.push({ rejectionReason, scriptDraft })
			return toCheckedPodcastEpisodeOutline({ outline: scriptDraft, findingIds, maxMinutes, isLastScriptDraft })
		})

		// keep raw drafts beside the listener's chapters for first-attempt and repeated closing checks
		const segments = []
		const rawSegments: Awaited<ReturnType<typeof writeSegment>>["scriptDraft"][] = []
		for (const segmentIndex of outline.segments.keys()) {
			const checkSegmentDraft = createPodcastEpisodeSegmentCheck()
			const checkedSegment = await writeCheckedScriptDraft(async ({ rejectionReason, isLastScriptDraft }) => {
				const { scriptDraft, costDollars: segmentCostDollars } = await writeSegment({
					...inputs,
					outline,
					segmentIndex,
					rejectionReason,
				})
				costDollars += segmentCostDollars
				drafts.push({ rejectionReason, scriptDraft })
				rawSegments[segmentIndex] = scriptDraft
				return checkSegmentDraft({
					segment: scriptDraft,
					podcastEpisodeFindings: variables.podcastEpisodeFindings,
					outline,
					segmentIndex,
					isLastScriptDraft,
					segmentSharedComments: { usernames: [], hasClosingSharedComments: false },
				})
			})
			segments.push(checkedSegment)
		}
		// assemble only the checked segments
		const writtenEpisode: WrittenPodcastEpisode = { outline, podcastEpisodeScript: toPodcastEpisodeScript(segments) }
		const firstDraftAccepted = drafts.length === 1 + segments.length
		return {
			output: JSON.stringify(writtenEpisode),
			metadata: { segments, rawSegments, drafts, firstDraftAccepted },
			cost: costDollars,
		}
	} catch (error) {
		if (!(error instanceof RejectedScriptError)) {
			throw error
		}
		return { error: error.message, metadata: { drafts, firstDraftAccepted: false }, cost: costDollars }
	}
}
