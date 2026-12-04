import { expect, test } from "bun:test"
import { FULL_PODCAST_EPISODE_FINDINGS, SHORT_PODCAST_EPISODE_FINDINGS } from "@carlnotes/contracts/podcastEpisodes"
import { type TopicFindingRow, toSelectedPodcastEpisodeFindings } from "./podcastEpisodeFindings"

// a Topic's Finding that the given Scan first found, with ids that follow from its name,
// and any score, rating, bookmark, or url Source page flag that the test overrides
function toFindingRow(
	name: string,
	foundScanId: string,
	topicFindingRowOverrides: Partial<
		Pick<TopicFindingRow, "relevanceScore" | "rating" | "isBookmarked" | "isUrlSourcePage">
	> = {},
): TopicFindingRow {
	return {
		findingId: `finding-${name}`,
		resourceId: `resource-${name}`,
		sourceUrl: `https://a.com/${name}`,
		foundScanId,
		relevanceScore: topicFindingRowOverrides.relevanceScore ?? 0,
		rating: topicFindingRowOverrides.rating ?? null,
		isBookmarked: topicFindingRowOverrides.isBookmarked ?? false,
		isUrlSourcePage: topicFindingRowOverrides.isUrlSourcePage ?? false,
	}
}

// the names of a full Podcast Episode's selected Findings, which are their ids without the prefix
function toSelectedFindingNames(topicFindingRows: TopicFindingRow[], narratedFindingNames: string[] = []): string[] {
	// these Resources were all last covered in the same episode
	const lastNarratedAtByResourceId = new Map(narratedFindingNames.map((name) => [`resource-${name}`, 1]))
	const selectedFindings = toSelectedPodcastEpisodeFindings({
		topicFindingRows,
		lastNarratedAtByResourceId,
		scanId: "scan-2",
		maxFindings: FULL_PODCAST_EPISODE_FINDINGS,
	})
	return selectedFindings.map((selectedFinding) => selectedFinding.findingId.replace("finding-", ""))
}

test("toSelectedPodcastEpisodeFindings puts the Scan's Findings first, each group in score order", () => {
	// the rows arrive best first, alternating between an older Scan and this Scan
	const topicFindingRows = [
		toFindingRow("old-best", "scan-1"),
		toFindingRow("new-best", "scan-2"),
		toFindingRow("old-next", "scan-1"),
		toFindingRow("new-next", "scan-2"),
	]
	expect(toSelectedFindingNames(topicFindingRows)).toEqual(["new-best", "new-next", "old-best", "old-next"])
})

test("toSelectedPodcastEpisodeFindings puts a narrated Finding last, even found again, and plans nothing if all were narrated", () => {
	// the Resource was narrated, then filtered out, and this Scan found it again as a new Finding
	const topicFindingRows = [
		toFindingRow("again", "scan-2"),
		toFindingRow("fresh", "scan-2"),
		toFindingRow("old", "scan-1"),
	]
	expect(toSelectedFindingNames(topicFindingRows, ["again", "old"])).toEqual(["fresh", "again", "old"])

	// a Topic whose every Finding was narrated plans nothing
	expect(toSelectedFindingNames(topicFindingRows, ["again", "fresh", "old"])).toEqual([])
})

test("toSelectedPodcastEpisodeFindings stops at fifteen Findings", () => {
	// twenty Findings, the first four from this Scan
	const topicFindingRows = Array.from({ length: 20 }, (_, i) => toFindingRow(String(i), i < 4 ? "scan-2" : "scan-1"))
	const selectedFindingNames = toSelectedFindingNames(topicFindingRows)
	expect(selectedFindingNames).toHaveLength(FULL_PODCAST_EPISODE_FINDINGS)
	expect(selectedFindingNames.slice(0, 5)).toEqual(["0", "1", "2", "3", "4"])
})

test("toSelectedPodcastEpisodeFindings picks the five best of a short Podcast Episode's new Findings", () => {
	// eight new Findings, best first, and an older Finding never narrated
	const newFindingRows = Array.from({ length: 8 }, (_, i) => toFindingRow(String(i), "scan-2"))
	const topicFindingRows = [...newFindingRows, toFindingRow("old", "scan-1")]
	const selectedFindings = toSelectedPodcastEpisodeFindings({
		topicFindingRows,
		lastNarratedAtByResourceId: new Map(),
		scanId: "scan-2",
		maxFindings: SHORT_PODCAST_EPISODE_FINDINGS,
	})
	const selectedFindingIds = selectedFindings.map((selectedFinding) => selectedFinding.findingId)
	expect(selectedFindingIds).toEqual(["finding-0", "finding-1", "finding-2", "finding-3", "finding-4"])
})

test("a thumbs down excludes a Finding and liked and bookmarked Findings from the previous episode sit out even on a thin Scan", () => {
	// a new Finding rated down, two older Findings never narrated, the lower-scored one bookmarked,
	// and three narrated Findings, the best-scored one unrated, one rated up, and one bookmarked
	const topicFindingRows = [
		toFindingRow("disliked", "scan-2", { rating: "down" }),
		toFindingRow("fresh", "scan-2"),
		toFindingRow("older", "scan-1"),
		toFindingRow("older-bookmarked", "scan-1", { isBookmarked: true }),
		toFindingRow("narrated-best", "scan-1"),
		toFindingRow("narrated-liked", "scan-1", { rating: "up" }),
		toFindingRow("narrated-bookmarked", "scan-1", { isBookmarked: true }),
	]
	const narratedFindingNames = ["narrated-best", "narrated-liked", "narrated-bookmarked"]
	expect(toSelectedFindingNames(topicFindingRows, narratedFindingNames)).toEqual([
		"fresh",
		"older",
		"older-bookmarked",
		"narrated-best",
	])
})

for (const [maxFindings, returningFindingCount] of [
	[FULL_PODCAST_EPISODE_FINDINGS, 3],
	[SHORT_PODCAST_EPISODE_FINDINGS, 1],
] as const) {
	test(`up to ${returningFindingCount} liked or bookmarked Findings return in a ${maxFindings}-chapter episode, oldest coverage first`, () => {
		// a more recent episode covered a Resource the Topic no longer holds
		const likedOrBookmarkedFindings = [
			toFindingRow("liked", "old", { rating: "up", relevanceScore: 1 }),
			toFindingRow("both", "old", { rating: "up", isBookmarked: true }),
			toFindingRow("saved", "old", { isBookmarked: true }),
			toFindingRow("oldest", "old", { rating: "up" }),
		]
		const lastNarratedAtByResourceId = new Map([
			["removed-from-feed", 5],
			["resource-liked", 4],
			["resource-both", 3],
			["resource-saved", 2],
			["resource-oldest", 1],
		])

		// a bookmarked Finding with no previous chapter earns a normal place and the returning likes and bookmarks share one limit
		const unnarratedFindings = Array.from({ length: maxFindings }, (_, i) =>
			toFindingRow(String(i), "scan-2", { isBookmarked: true }),
		)
		const selectedFindings = toSelectedPodcastEpisodeFindings({
			topicFindingRows: [...likedOrBookmarkedFindings, ...unnarratedFindings],
			lastNarratedAtByResourceId,
			scanId: "scan-2",
			maxFindings,
		})
		expect(selectedFindings.map(({ findingId }) => findingId)).toEqual([
			...unnarratedFindings.slice(0, maxFindings - returningFindingCount).map(({ findingId }) => findingId),
			...["finding-oldest", "finding-saved", "finding-both"].slice(0, returningFindingCount),
		])
	})
}

test("fifteen previously liked and bookmarked Findings cannot crowd out a full episode of unnarratedFindingNames Findings", () => {
	// all three bonuses stack on each repeat
	const likedOrBookmarkedFindingNames = Array.from({ length: 15 }, (_, index) => `liked-${index}`)
	const unnarratedFindingNames = Array.from({ length: 15 }, (_, index) => `unnarrated-${index}`)
	const topicFindingRows = [
		...likedOrBookmarkedFindingNames.map((name) =>
			toFindingRow(name, "scan-1", { relevanceScore: 1, rating: "up", isBookmarked: true, isUrlSourcePage: true }),
		),
		...unnarratedFindingNames.map((name) => toFindingRow(name, "scan-1", { relevanceScore: 0.4 })),
	]
	expect(toSelectedFindingNames(topicFindingRows, likedOrBookmarkedFindingNames)).toEqual(unnarratedFindingNames)
})

test("a short episode rotates repeats by the last time each Resource was covered", () => {
	// the most recent liked Finding has a new Finding id after its page was rediscovered
	const rediscoveredFinding = toFindingRow("rediscovered", "scan-2", {
		relevanceScore: 1,
		rating: "up",
		isBookmarked: true,
	})
	const topicFindingRows = [
		{ ...rediscoveredFinding, resourceId: "resource-recent" },
		toFindingRow("middle", "scan-1", { relevanceScore: 0.9 }),
		toFindingRow("oldest", "scan-1", { relevanceScore: 0.8 }),
		toFindingRow("fresh", "scan-2"),
		toFindingRow("other", "scan-1"),
		toFindingRow("another", "scan-1"),
	]

	// three unnarrated Findings leave two places for the least recent Resources
	const selectedFindings = toSelectedPodcastEpisodeFindings({
		topicFindingRows,
		lastNarratedAtByResourceId: new Map([
			["resource-oldest", 1],
			["resource-middle", 2],
			["resource-recent", 3],
		]),
		scanId: "scan-2",
		maxFindings: SHORT_PODCAST_EPISODE_FINDINGS,
	})
	expect(selectedFindings.map(({ findingId }) => findingId)).toEqual([
		"finding-fresh",
		"finding-other",
		"finding-another",
		"finding-oldest",
		"finding-middle",
	])
})

test("toSelectedPodcastEpisodeFindings picks by score with bonuses, and a new Finding wins a tie", () => {
	// fifteen new Findings at 0.5, a bookmarked Finding at 0.3 that its bonus ties with the new Findings,
	// and a liked url Source page at 0.2 that its two bonuses raise to 0.6
	const newFindingRows = Array.from({ length: 15 }, (_, i) =>
		toFindingRow(`new-${i}`, "scan-2", { relevanceScore: 0.5 }),
	)
	const topicFindingRows = [
		...newFindingRows,
		toFindingRow("bookmarked-tied", "scan-1", { relevanceScore: 0.3, isBookmarked: true }),
		toFindingRow("liked-source", "scan-1", { relevanceScore: 0.2, rating: "up", isUrlSourcePage: true }),
	]

	// the liked url Source page takes a new Finding's place, and the tied bookmark loses to the new Findings
	const newFindingNames = Array.from({ length: 14 }, (_, i) => `new-${i}`)
	expect(toSelectedFindingNames(topicFindingRows)).toEqual([...newFindingNames, "liked-source"])
})
