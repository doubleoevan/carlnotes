// the list of Open Source Releases: its pages, the pages that need a note or take a place, and the Findings that stay
import { afterEach, expect, spyOn, test } from "bun:test"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toTableRow,
	toTableUpdates,
} from "@carlnotes/db/connectionPoolStub"
import { resources } from "@carlnotes/db/schema/scans"
import type { ResourceDiscovery } from "../ingest/ingester"
import * as maxTopicFindings from "./maxTopicFindings"
import {
	loadReleasePageList,
	type ReleasePageList,
	toListedPageUrls,
	toNextResources,
	toResourcesToReview,
} from "./releasePageList"

const loadTopicFindingsSpy = spyOn(maxTopicFindings, "loadTopicFindings")

afterEach(() => {
	restoreConnectionPool()
	loadTopicFindingsSpy.mockReset()
})

type StubPage = {
	// the package's key, which is also the last part of the page's address
	packageKey: string
	relevanceScore: number
	packageVersion?: string
	isFromLastScan?: boolean
	hasNewReleaseNotes?: boolean
	// the version that the Topic's Finding at this address is about, and the hash of the context of its note
	topicFinding?: { packageVersion: string; reviewedContextHash?: string }
}

type StubReleasePageList = { releasePageList: ReleasePageList | null; sentQueries: SentQuery[] }

function toPageUrl(packageKey: string): string {
	return `https://example.com/${packageKey}`
}

// load the list of these pages for a Topic of this kind
async function loadStubReleasePageList(
	stubPages: StubPage[],
	{ topicKind = "releases", placeCount = 20, otherLinks: otherLinkUrls = [] as string[] } = {},
): Promise<StubReleasePageList> {
	const findingRows = stubPages.flatMap(({ packageKey, topicFinding }) =>
		topicFinding
			? [
					{
						id: `finding-${packageKey}`,
						relevanceScore: 0.65,
						createdAt: new Date("2026-12-24T08:00:00Z"),
						isExempt: false,
						url: toPageUrl(packageKey),
						resourceId: packageKey,
						reviewedContextHash: topicFinding.reviewedContextHash ?? "context-1",
						reviewedContentHash: null,
						personalSourceScoreBonus: 0 as const,
						title: null,
						packageKey,
						packageVersion: topicFinding.packageVersion,
					},
				]
			: [],
	)
	loadTopicFindingsSpy.mockResolvedValue({ maxTopicFindings: placeCount, findingRows })

	// return the Topic's kind, then the pages that the Source stored
	const sentQueries = stubConnectionPool(({ text, values }) => {
		if (text.includes('from "topics"')) {
			return [[topicKind]]
		}
		if (!text.startsWith("select") || !text.includes('from "resources"')) {
			return []
		}

		// a page with changed notes has no embedding
		return stubPages
			.filter(({ packageKey }) => values.includes(toPageUrl(packageKey)))
			.map(({ packageKey, hasNewReleaseNotes }) => {
				const pageEmbedding = hasNewReleaseNotes ? null : "[1,0]"
				return toTableRow(resources, { id: packageKey, url: toPageUrl(packageKey), embedding: pageEmbedding })
			})
	})

	// a link that someone shared in a comment has no package
	const discoveredResources = [
		...otherLinkUrls.map((url) => ({ url, sourceId: "comment-source", isFromCustomSource: false })),
		...stubPages.map(({ packageKey, relevanceScore, packageVersion = "2.0.0", isFromLastScan }) => ({
			url: toPageUrl(packageKey),
			sourceId: "source-1",
			isFromCustomSource: false,
			packageRelease: { packageKey, packageVersion, relevanceScore, isFromLastScan },
		})),
	] satisfies ResourceDiscovery[]

	// load the list as a Scan does
	const releasePageList = await loadReleasePageList({
		topicId: "topic-1",
		discoveredResources,
		topicContextHash: "context-1",
	})
	return { releasePageList, sentQueries }
}

// load the list for a test that expects a list
async function loadExistingReleasePageList(
	...stubListInput: Parameters<typeof loadStubReleasePageList>
): Promise<ReleasePageList> {
	const { releasePageList } = await loadStubReleasePageList(...stubListInput)

	// end the test if the Topic has no list
	if (!releasePageList) {
		throw new Error("The Topic has no list")
	}
	return releasePageList
}

function toPackageKeys(listedResources: { id: string }[]): string[] {
	return listedResources.map(({ id }) => id)
}

test("only pages that the Source chose are reviewed, and code decides their order", async () => {
	const commentLinkUrl = "https://example.com/shared-in-a-comment"
	const { releasePageList, sentQueries } = await loadStubReleasePageList(
		[
			{ packageKey: "whisk", relevanceScore: 0.68 },
			{ packageKey: "kettle", relevanceScore: 0.71 },
		],
		{ otherLinks: [commentLinkUrl] },
	)
	expect(toPackageKeys(toResourcesToReview(releasePageList as ReleasePageList))).toEqual(["kettle", "whisk"])
	expect(sentQueries.some(({ values }) => values.includes(commentLinkUrl))).toBe(false)
})

test("a Topic of another kind has no list, so every page is reviewed and only the Topic's limit removes Findings", async () => {
	const { releasePageList, sentQueries } = await loadStubReleasePageList(
		[{ packageKey: "kettle", relevanceScore: 0.7 }],
		{
			topicKind: "topic",
		},
	)
	expect(releasePageList).toBeNull()
	expect(sentQueries).toHaveLength(1)

	// the two later steps change nothing without a list
	const waitingResources = [{ id: "first" }, { id: "second" }] as Parameters<
		typeof toNextResources
	>[0]["waitingResources"]
	expect(toNextResources({ releasePageList: null, waitingResources, isPageKeptByUrl: new Map() })).toBe(
		waitingResources,
	)
	expect(toListedPageUrls(null, new Map([["https://example.com/first", true]]))).toBeUndefined()
})

test("a Finding about a version on the list gets its new score, and its note stays", async () => {
	const { releasePageList, sentQueries } = await loadStubReleasePageList([
		{ packageKey: "kettle", relevanceScore: 0.71, topicFinding: { packageVersion: "2.0.0" } },
	])
	expect(toResourcesToReview(releasePageList as ReleasePageList)).toEqual([])
	const findingUpdates = toTableUpdates(sentQueries, "findings")
	const updatedAt = expect.any(String)
	expect(findingUpdates.map(({ values }) => values)).toEqual([
		[0.71, "kettle", "2.0.0", updatedAt, "topic-1", "kettle"],
	])
})

const REVIEW_CASES: [string, Omit<StubPage, "packageKey" | "relevanceScore">, boolean][] = [
	["a version without a Finding", {}, true],
	["the next major version at the same address", { topicFinding: { packageVersion: "1.0.0" } }, true],
	[
		"a note that was written for another context",
		{ topicFinding: { packageVersion: "2.0.0", reviewedContextHash: "context-0" } },
		true,
	],
	[
		"a page whose maker changed the notes",
		{ topicFinding: { packageVersion: "2.0.0" }, hasNewReleaseNotes: true },
		true,
	],
	["another version of the same major version", { topicFinding: { packageVersion: "2.0.1" } }, false],
	[
		"a page of the last Scan",
		{ topicFinding: { packageVersion: "2.0.0" }, isFromLastScan: true, hasNewReleaseNotes: true },
		false,
	],
]

test.each(REVIEW_CASES)("%s", async (_caseName, stubPage, shouldReviewPage) => {
	const releasePageList = await loadExistingReleasePageList([
		{ packageKey: "kettle", relevanceScore: 0.7, ...stubPage },
	])
	expect(toResourcesToReview(releasePageList)).toHaveLength(shouldReviewPage ? 1 : 0)
})

test("the load of the list leaves a Finding about the major version before as it is", async () => {
	const { sentQueries } = await loadStubReleasePageList([
		{ packageKey: "kettle", relevanceScore: 0.7, topicFinding: { packageVersion: "1.0.0" } },
	])
	expect(toTableUpdates(sentQueries, "findings")).toEqual([])
})

test("a Scan that ends before the new note keeps the Finding about the major version before", async () => {
	const releaseList = await loadExistingReleasePageList(
		[
			{ packageKey: "kettle", relevanceScore: 0.72, topicFinding: { packageVersion: "1.0.0" } },
			{ packageKey: "whisk", relevanceScore: 0.71, topicFinding: { packageVersion: "2.0.0" } },
			{ packageKey: "mug", relevanceScore: 0.7, topicFinding: { packageVersion: "1.0.0" } },
		],
		{ placeCount: 2 },
	)

	// the third page has no place, until the review drops the first one
	expect(toListedPageUrls(releaseList, new Map())).toEqual(new Set([toPageUrl("kettle"), toPageUrl("whisk")]))
	const pageReviews = new Map([[toPageUrl("kettle"), false]])
	expect(toListedPageUrls(releaseList, pageReviews)).toEqual(new Set([toPageUrl("whisk"), toPageUrl("mug")]))
})

test("a dropped page gives its place to the next page, and a page whose review failed does too", async () => {
	const releasePageList = await loadExistingReleasePageList(
		["kettle", "whisk", "mug", "spoon", "plate"].map((packageKey, i) => ({
			packageKey,
			relevanceScore: 0.75 - i / 100,
		})),
		{ placeCount: 2 },
	)

	// two of the five pages have a place
	const waitingResources = toResourcesToReview(releasePageList)
	expect(waitingResources).toHaveLength(5)
	expect(toPackageKeys(toNextResources({ releasePageList, waitingResources, isPageKeptByUrl: new Map() }))).toEqual([
		"kettle",
		"whisk",
	])

	// the review drops the first page and fails for the second page
	const isPageKeptByUrl = new Map([[toPageUrl("kettle"), false]])
	expect(
		toPackageKeys(toNextResources({ releasePageList, waitingResources: waitingResources.slice(2), isPageKeptByUrl })),
	).toEqual(["mug", "spoon"])

	// with both places taken no other page is reviewed
	isPageKeptByUrl.set(toPageUrl("mug"), true).set(toPageUrl("spoon"), true)
	expect(toNextResources({ releasePageList, waitingResources: waitingResources.slice(4), isPageKeptByUrl })).toEqual([])
	expect(toListedPageUrls(releasePageList, isPageKeptByUrl)).toEqual(new Set([toPageUrl("mug"), toPageUrl("spoon")]))
})

test("spare pages alone start no review", async () => {
	const releasePageList = await loadExistingReleasePageList(
		[
			{ packageKey: "kettle", relevanceScore: 0.72, topicFinding: { packageVersion: "2.0.0" } },
			{ packageKey: "whisk", relevanceScore: 0.71, topicFinding: { packageVersion: "2.0.0" } },
			{ packageKey: "mug", relevanceScore: 0.7 },
		],
		{ placeCount: 2 },
	)
	expect(toResourcesToReview(releasePageList)).toEqual([])
	expect(toListedPageUrls(releasePageList, new Map())).toEqual(new Set([toPageUrl("kettle"), toPageUrl("whisk")]))
})

test("a Scan whose Source found no page leaves the Findings alone", async () => {
	const releasePageList = await loadExistingReleasePageList([])
	expect(toResourcesToReview(releasePageList)).toEqual([])
	expect(toListedPageUrls(releasePageList, new Map())).toBeUndefined()
})
