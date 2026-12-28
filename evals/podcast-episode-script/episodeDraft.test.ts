import { expect, test } from "bun:test"
import { toOutline } from "@carlnotes/pipeline/podcast/podcastEpisodeScriptFixtures"
import { PODCAST_EPISODE_SCRIPT_CASES } from "./podcastEpisodeScriptCases"
import { draftEpisode } from "./podcastEpisodeScriptProviders"

test("request the same corrections as the episode writer and grade the delivered chapters", async () => {
	const inputs = PODCAST_EPISODE_SCRIPT_CASES[0]
	if (!inputs) {
		throw Error("Missing thin case")
	}
	// use a fixed two-chapter reply with a malformed first draft of each part
	const ids = inputs.podcastEpisodeFindings.map((f) => f.findingId)
	const planned = toOutline(ids)
	const turns = [{ speaker: "host" as const, text: "I looked at this change." }]
	const chapters = ids.map((findingId) => ({ findingId, title: "An update", turns }))
	const replies: string[] = []
	const result = await draftEpisode(
		inputs,
		async ({ rejectionReason }) => {
			replies.push(rejectionReason ?? "")
			return { scriptDraft: rejectionReason ? planned : { ...planned, title: "word ".repeat(100) }, costDollars: 1 }
		},
		async ({ rejectionReason }) => {
			// require a rejection before the missing chapter is restored
			replies.push(rejectionReason ?? "")
			return {
				scriptDraft: {
					coldOpen: turns,
					transition: [],
					chapters: rejectionReason ? chapters : [],
					signOff: turns,
					goodbye: turns,
				},
				costDollars: 1,
			}
		},
	)
	// verify both request sequences and every paid draft
	expect(replies.map(Boolean)).toEqual([false, true, false, true])
	expect(result.cost).toBe(4)
	expect(result.metadata?.firstDraftAccepted).toBe(false)
	expect(JSON.parse(String(result.output)).podcastEpisodeScript.segments[0].chapters).toEqual(chapters)
})
