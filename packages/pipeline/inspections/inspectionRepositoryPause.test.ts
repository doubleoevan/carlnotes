// an Inspection Repository's pause: what a read finds, one notice for a pause, none while it stays paused, and one more for a
// pause set again, an unavailable pause that makes the Topic private and deletes the snapshots while an archived one
// changes neither, and Check again. the database is a stubbed pool over one Inspection Repository's pause
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { inspectionPauseReasons } from "@carlnotes/contracts/inspections"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import * as topicFeaturedOrders from "@carlnotes/db/topicFeaturedOrders"
import * as inspectionNoticeEmail from "@carlnotes/emails/inspectionNoticeEmail"
import * as topicIndexing from "../topicIndexing"
import {
	checkInspectionRepositoryPause,
	pauseInspectionRepository,
	readRepositoryOrPauseReason,
	toMeasurePauseReason,
} from "./inspectionRepositoryPause"
import { checkedRepositoryVisibility } from "./installedRepositoryReader"
import { type RepositoryMetadata, RepositoryReadError, type RepositoryReader } from "./repositoryReader"
import { SHOP_REPOSITORY } from "./repositoryReaderTestFixtures"

test("GitHub visibility changes cannot expose a private origin or supply private files to a public Topic", () => {
	// GitHub's current visibility cannot loosen a Topic's original restriction.
	expect(checkedRepositoryVisibility("private", SHOP_REPOSITORY).visibility).toBe("private")
	expect(checkedRepositoryVisibility("internal", SHOP_REPOSITORY).visibility).toBe("internal")
	expect(() => checkedRepositoryVisibility("public", { ...SHOP_REPOSITORY, visibility: "private" })).toThrow(
		RepositoryReadError,
	)
	expect(checkedRepositoryVisibility("public", SHOP_REPOSITORY)).toEqual(SHOP_REPOSITORY)
})

// a repository of 3,000,000 inspectable bytes
const SHOP_TREE = [
	{ path: "package.json", size: 0 },
	{ path: "src/index.ts", size: 3_000_000 },
]

// the Inspection Repository's stored pause, the Topic's visibility, and the queries the stubbed pool was sent
let storedPauseReason: string | null
let topicVisibility: string
let sentQueries: SentQuery[]

// the spies each test reads
let noticeSpy: ReturnType<typeof spyOn<typeof inspectionNoticeEmail, "sendInspectionNoticeEmail">>
let deleteSnapshotsSpy: ReturnType<typeof spyOn<typeof store, "deleteStoredObjects">>
let refreshSpy: ReturnType<typeof spyOn<typeof topicIndexing, "refreshChangedTopic">>

// a reader that returns the repository or the failure given
function toFakeReader(repository: RepositoryMetadata | RepositoryReadError): RepositoryReader {
	// the reads a pause read asks
	const fakeReader = {
		readRepositoryById: async () => {
			if (repository instanceof RepositoryReadError) {
				throw repository
			}
			return repository
		},
		readDefaultBranchCommit: async () => "abc1234",
		listTree: async () => SHOP_TREE,
		readFiles: async () => new Map(),
	}
	return fakeReader as unknown as RepositoryReader
}

// a pause write, which sets the pause on a row not already paused for its reason and returns the row
function toPauseRows({ text, values }: SentQuery): unknown[][] {
	const pauseReason = values.find((value) => (inspectionPauseReasons as readonly unknown[]).includes(value))
	if (storedPauseReason === pauseReason) {
		return []
	}
	storedPauseReason = pauseReason as string

	// the measured size the write stores, or the one the row held
	const writtenBytes = values.find((value) => /^\d+$/.test(String(value)))
	const inspectableBytes = text.includes('"inspectable_bytes" =') ? Number(writtenBytes) : 3_000_000
	return [[42, "acme", "shop", null, inspectableBytes]]
}

// A clear must still match the checked pause, while other updates set a pause.
function toPauseUpdateRows(sentQuery: SentQuery): unknown[][] {
	if (!sentQuery.text.includes('returning "topic_id"')) {
		return toPauseRows(sentQuery)
	}
	// require the stored pause to match
	if (!sentQuery.values.includes(storedPauseReason)) {
		return []
	}
	// clear the matching pause
	storedPauseReason = null
	return [["topic-1"]]
}

// an Inspection Repository that is not paused, a public Topic, and a notice that is accepted
beforeEach(() => {
	storedPauseReason = null
	topicVisibility = "public"
	sentQueries = stubConnectionPool((sentQuery) => {
		const { text } = sentQuery
		// the pause and the clear
		if (text.startsWith('update "topic_repositories"')) {
			return toPauseUpdateRows(sentQuery)
		}

		// the Check again's read of the Inspection Repository
		if (text.startsWith('select "github_repository_id", coalesce(') && text.includes('"pause_reason"')) {
			return [[42, null, storedPauseReason, "2026-12-01 00:00:00+00"]]
		}
		if (text.startsWith('select "pause_reason"')) {
			return [[storedPauseReason, "2026-12-01 00:00:00+00"]]
		}

		// the Topic as it was
		if (text.startsWith('select "name", "visibility", "owner_id", "team_id" from "topics"')) {
			return [["acme/shop performance", topicVisibility, "owner-1", null]]
		}

		// the Topic's private write, and its owner's address
		if (text.startsWith('update "topics"')) {
			topicVisibility = "private"
			return []
		}
		return text.includes('inner join "users"') ? [["acme/shop performance", "owner@carlnotes.test"]] : []
	})

	// the notice, the snapshots, and what a private Topic refreshes
	noticeSpy = spyOn(inspectionNoticeEmail, "sendInspectionNoticeEmail").mockResolvedValue({ outcome: "accepted" })
	spyOn(store, "listStoredObjectKeys").mockResolvedValue(["inspections/snapshots/42/abc1234/hash.tar.gz"])
	spyOn(store, "recordPendingObjectDeletions").mockResolvedValue(undefined)
	deleteSnapshotsSpy = spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	refreshSpy = spyOn(topicIndexing, "refreshChangedTopic").mockResolvedValue(undefined)
	spyOn(topicFeaturedOrders, "releaseTopicFeaturedOrders").mockResolvedValue({
		isHomeOrderReleased: false,
		releasedProfileUserIds: [],
	})
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("a private repository and a deleted one both read as unavailable, and an archived one as archived", async () => {
	// a deleted repository reads as not found, and a private one as not public
	const notFound = new RepositoryReadError("notFound", "not found")
	expect(await readRepositoryOrPauseReason(toFakeReader(notFound), 42)).toEqual({ pauseReason: "unavailable" })
	const privateRepository = { ...SHOP_REPOSITORY, visibility: "private" }
	expect(await readRepositoryOrPauseReason(toFakeReader(privateRepository), 42)).toEqual({ pauseReason: "unavailable" })

	// an archived repository, and a public one that holds no pause reason
	const archivedRepository = { ...SHOP_REPOSITORY, isArchived: true }
	expect(await readRepositoryOrPauseReason(toFakeReader(archivedRepository), 42)).toEqual({ pauseReason: "archived" })
	expect(await readRepositoryOrPauseReason(toFakeReader(SHOP_REPOSITORY), 42)).toEqual(SHOP_REPOSITORY)
})

test("a read that fails for another reason throws an error and finds no pause", async () => {
	const failed = new RepositoryReadError("failed", "GitHub is down")
	expect(readRepositoryOrPauseReason(toFakeReader(failed), 42)).rejects.toThrow("GitHub is down")
})

test("a measure over the size limit or a tree over 1 GB is oversized", () => {
	expect(toMeasurePauseReason({ inspectableBytes: 50_000_000, treeBytes: 60_000_000 })).toBeNull()
	expect(toMeasurePauseReason({ inspectableBytes: 50_000_001, treeBytes: 60_000_000 })).toBe("oversized")
	expect(toMeasurePauseReason({ inspectableBytes: 400_000, treeBytes: 1_200_000_000 })).toBe("oversized")
	expect(toMeasurePauseReason({ inspectableBytes: 36_000_000, treeBytes: 300_000_000 })).toBeNull()
})

test("an archived pause sends one notice and keeps the Topic's visibility and the snapshots", async () => {
	expect(await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "archived" })).toBe(true)

	// one notice to the owner alone, naming the repository and linking the Topic's page
	expect(noticeSpy).toHaveBeenCalledTimes(1)
	expect(noticeSpy.mock.calls[0]?.[0]).toMatchObject({
		to: "owner@carlnotes.test",
		githubOwner: "acme",
		githubName: "shop",
		notice: { noticeKind: "archived" },
	})
	expect(noticeSpy.mock.calls[0]?.[0].topicUrl).toEndWith("/topics/topic-1/acme-shop-performance")

	// the Topic stays public and the snapshots stay
	expect(topicVisibility).toBe("public")
	expect(deleteSnapshotsSpy).not.toHaveBeenCalled()
})

test("an unavailable pause makes the public Topic private and deletes the repository's snapshots", async () => {
	expect(await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "unavailable" })).toBe(true)
	expect(topicVisibility).toBe("private")
	expect(refreshSpy.mock.calls[0]?.[0]).toMatchObject({
		savedTopic: { id: "topic-1", visibility: "private" },
		previousTopic: { visibility: "public" },
	})
	expect(deleteSnapshotsSpy).toHaveBeenCalledWith(["inspections/snapshots/42/abc1234/hash.tar.gz"])
	expect(noticeSpy.mock.calls[0]?.[0].notice).toEqual({ noticeKind: "unavailable" })
})

test("an oversized pause stores the measured size and its notice says whether modules are picked", async () => {
	await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "oversized", inspectableBytes: 51_000_000 })
	expect(noticeSpy.mock.calls[0]?.[0].notice).toEqual({
		noticeKind: "oversized",
		hasModulePaths: false,
		inspectableBytes: 51_000_000,
	})
	expect(topicVisibility).toBe("public")
})

test("a pause sends one notice, none while it stays paused, and one more once it is set again", async () => {
	// the first pause, then two reads that find it still paused
	await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "archived" })
	expect(await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "archived" })).toBe(false)
	expect(await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "archived" })).toBe(false)
	expect(noticeSpy).toHaveBeenCalledTimes(1)

	// Check again clears it, and a later read pauses it again under a key of its own
	await checkInspectionRepositoryPause({ topicId: "topic-1", reader: toFakeReader(SHOP_REPOSITORY) })
	await Bun.sleep(2)
	await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "archived" })
	expect(noticeSpy).toHaveBeenCalledTimes(2)
	const [firstDeliveryId, secondDeliveryId] = noticeSpy.mock.calls.map(([sendOptions]) => sendOptions.deliveryId)
	expect(secondDeliveryId).not.toBe(firstDeliveryId)
})

test("Check again clears an unavailable pause once the repository is public, and leaves the Topic private", async () => {
	await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "unavailable" })
	expect(await checkInspectionRepositoryPause({ topicId: "topic-1", reader: toFakeReader(SHOP_REPOSITORY) })).toBeNull()
	expect(storedPauseReason).toBeNull()
	expect(topicVisibility).toBe("private")
})

test("a failed purge still sends the privacy notice", async () => {
	refreshSpy.mockRejectedValueOnce(new Error("purge failed"))
	await expect(pauseInspectionRepository({ topicId: "topic-1", pauseReason: "unavailable" })).rejects.toThrow(
		"purge failed",
	)
	expect(noticeSpy).toHaveBeenCalledTimes(1)
})

test("a stale unavailable read cannot make a recovered repository private", async () => {
	// pause the repository and prepare a reader
	await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "archived" })
	const reader = toFakeReader(SHOP_REPOSITORY)
	reader.readRepositoryById = async () => {
		// clear the pause during the read
		storedPauseReason = null
		throw new RepositoryReadError("notFound", "gone")
	}
	// verify the stale result leaves visibility intact
	expect(await checkInspectionRepositoryPause({ topicId: "topic-1", reader })).toBeNull()
	expect(topicVisibility).toBe("public")
	expect(deleteSnapshotsSpy).not.toHaveBeenCalled()
})

test("Check again cannot clear a newer unavailable pause", async () => {
	// start with a paused repository
	await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "archived" })
	const reader = toFakeReader(SHOP_REPOSITORY)
	reader.readRepositoryById = async () => {
		// change the reason while the reader is running
		storedPauseReason = "unavailable"
		return SHOP_REPOSITORY
	}
	// check which pause survives
	expect(await checkInspectionRepositoryPause({ topicId: "topic-1", reader })).toBe("unavailable")
	expect(storedPauseReason).toBe("unavailable")
})

test("Check again leaves an archived pause while the repository is still archived, and sends no notice", async () => {
	await pauseInspectionRepository({ topicId: "topic-1", pauseReason: "archived" })
	const archivedReader = toFakeReader({ ...SHOP_REPOSITORY, isArchived: true })
	expect(await checkInspectionRepositoryPause({ topicId: "topic-1", reader: archivedReader })).toBe("archived")
	expect(storedPauseReason).toBe("archived")
	expect(noticeSpy).toHaveBeenCalledTimes(1)
})

test("Check again reads nothing for an Inspection Repository that is not paused", async () => {
	const readCountBefore = sentQueries.length
	const reader = toFakeReader(SHOP_REPOSITORY)
	const read = spyOn(reader, "readRepositoryById")
	expect(await checkInspectionRepositoryPause({ topicId: "topic-1", reader })).toBeNull()
	expect(read).not.toHaveBeenCalled()
	expect(sentQueries.slice(readCountBefore).some(({ text }) => text.startsWith("update"))).toBe(false)
})
