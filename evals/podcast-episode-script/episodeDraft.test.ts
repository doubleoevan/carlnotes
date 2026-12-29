import { expect, test } from "bun:test"
import { RejectedScriptError } from "@carlnotes/pipeline/podcast/podcastEpisodeScript"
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
	const plannedOutline = toOutline(ids)
	const turns = [{ speaker: "host" as const, text: "I looked at this change." }]
	const chapters = ids.map((findingId) => ({ findingId, title: "An update", turns }))
	const replies: string[] = []
	const result = await draftEpisode(
		inputs,
		async ({ rejectionReason }) => {
			replies.push(rejectionReason ?? "")
			return {
				scriptDraft: rejectionReason ? plannedOutline : { ...plannedOutline, title: "word ".repeat(100) },
				costDollars: 1,
			}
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

test.each(["copy", "invalid"])(
	"the listener and the eval get the same shorter summary and every attempt is billed • %s",
	async (failureKind) => {
		const inputs = PODCAST_EPISODE_SCRIPT_CASES[0]
		const [firstFinding, secondFinding] = inputs?.podcastEpisodeFindings ?? []
		if (!inputs || !firstFinding || !secondFinding) {
			throw Error("missing pair")
		}
		// force every version of the first chapter to repeat its source
		const plannedOutline = toOutline([firstFinding.findingId, secondFinding.findingId])
		const turns = [{ speaker: "host" as const, text: "Here is the second story." }]
		const copiedChapter = {
			findingId: firstFinding.findingId,
			title: "Copied",
			turns: [{ speaker: "host" as const, text: firstFinding.content.split(". ")[0] ?? firstFinding.content }],
		}
		const cleanChapter = { findingId: secondFinding.findingId, title: "Surviving story", turns }
		const result = await draftEpisode(
			inputs,
			async () => ({ scriptDraft: plannedOutline, costDollars: 1 }),
			async ({ isChapterRewrite }, onRejectedDraftCost) => {
				// include a schema failure in the same cost as an unusable reply
				if (isChapterRewrite && failureKind === "invalid") {
					await onRejectedDraftCost?.(1)
					throw new RejectedScriptError("invalid draft")
				}
				return {
					scriptDraft: {
						coldOpen: turns,
						transition: [],
						chapters: isChapterRewrite ? [copiedChapter] : [copiedChapter, cleanChapter],
						signOff: turns,
						goodbye: turns,
					},
					costDollars: 1,
				}
			},
		)
		// include the outline, three drafts and one targeted rewrite
		expect(result.cost).toBe(5)
		const deliveredEpisode = JSON.parse(String(result.output))
		expect(deliveredEpisode.outline.title).toBe(cleanChapter.title)
		expect(deliveredEpisode.outline.description).toContain(cleanChapter.title)
		expect(deliveredEpisode.podcastEpisodeScript.segments[0].chapters).toEqual([cleanChapter])
	},
)
