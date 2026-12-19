// an Inspection's pin: each pause reason pauses the Inspection Repository, releases the reservation, and fails the
// Inspection with nothing spent, a renamed repository stores its new owner and name, and a pin tried again keeps the
// commit already on the row. the database is a stubbed pool over one Inspection and its Inspection Repository
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspectionEstimates"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES, type InspectionPauseReason } from "@carlnotes/contracts/inspections"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { inspections } from "@carlnotes/db/schema/inspections"
import * as statusReadCaches from "@carlnotes/db/statusReadCaches"
import * as spendReservations from "@carlnotes/models/spendReservations"
import * as inspectionRepositoryPause from "./inspectionRepositoryPause"
import { pinInspectionCommit } from "./pinInspectionCommit"
import {
	type RepositoryMetadata,
	RepositoryReadError,
	type RepositoryReader,
	type RepositoryTreeEntry,
} from "./repositoryReader"
import { SHOP_REPOSITORY, toFolderFiles } from "./repositoryReaderTestFixtures"

// the repository and tree the reader returns, the commit already on the row, and the queries the pool was sent
let repository: RepositoryMetadata | RepositoryReadError
let tree: RepositoryTreeEntry[]
let storedCommitSha: string | null
let sentQueries: SentQuery[]
let isRepositoryRead: boolean

// the spies each test reads
let pauseSpy: ReturnType<typeof spyOn<typeof inspectionRepositoryPause, "pauseInspectionRepository">>
let releaseSpy: ReturnType<typeof spyOn<typeof spendReservations, "releaseUserSpendReservation">>

// a reader of the test's repository at the commit def5678, whose root names its workspace members
function toFakeReader(): RepositoryReader {
	// the reads a pin asks
	const fakeReader = {
		readRepositoryById: async () => {
			isRepositoryRead = true
			if (repository instanceof RepositoryReadError) {
				throw repository
			}
			return repository
		},
		readDefaultBranchCommit: async () => "def5678",
		listTree: async () => tree,
		readFiles: async () => new Map([["package.json", JSON.stringify({ workspaces: ["apps/*"] })]]),
	}
	return fakeReader as unknown as RepositoryReader
}

// an Inspection with no commit of an Inspection Repository that picks the whole repository
beforeEach(() => {
	repository = SHOP_REPOSITORY
	tree = [...toFolderFiles("apps/api", 3_000_000), ...toFolderFiles("apps/web", 11_800_000)]
	storedCommitSha = null
	isRepositoryRead = false
	sentQueries = stubConnectionPool(({ text }) => {
		// return a locked row without reportable progress for a rejected start.
		if (
			text.startsWith('select "progress_revision", "upgrade_rows" from "inspections"') &&
			text.includes("for update")
		) {
			return [[null, null]]
		}
		// the Inspection and its Inspection Repository
		if (text.startsWith('select "topic_repositories"."topic_id"')) {
			return [["topic-1", "owner-1", "performance", storedCommitSha, null, null, 42, "acme", "shop", null]]
		}

		// the pin's write of the row, which stores a commit only on a row with none
		if (text.startsWith('update "inspections"') && text.includes("returning")) {
			return storedCommitSha ? [] : [["def5678", null]]
		}
		return text.startsWith('select "commit_sha", "module_paths"') ? [[storedCommitSha, null]] : []
	})

	// the pause, the release, and the status read
	pauseSpy = spyOn(inspectionRepositoryPause, "pauseInspectionRepository").mockResolvedValue(true)
	releaseSpy = spyOn(spendReservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
	spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue(undefined)
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the writes the pin sent to a table
function toTableWrites(tableName: string): SentQuery[] {
	return sentQueries.filter(({ text }) => text.startsWith(`update "${tableName}"`))
}

test("a pin stores the commit, the measured size, and the repository as read on the row", async () => {
	const pinResult = await pinInspectionCommit({ inspectionId: "inspection-1", reader: toFakeReader() })
	expect(pinResult).toEqual({
		status: "pinned",
		commitSha: "def5678",
		repository: { githubRepositoryId: 42, githubOwner: "acme", githubName: "shop" },
		modulePaths: null,
	})

	// the measured size on the Inspection Repository and on the row, and nothing paused
	const [repositoryWrite] = toTableWrites("topic_repositories")
	expect(repositoryWrite?.values).toContain(14_800_000)
	expect(toTableWrites("inspections")[0]?.values).toContain("def5678")
	expect(pauseSpy).not.toHaveBeenCalled()
})

test("a repository at the size limit has no size gap, and one more file becomes the gap", async () => {
	// files of the largest inspectable size fill the limit exactly. one more file is last in path order and does not fit
	const fillingFileCount = INSPECTION_SIZE_LIMIT_BYTES / INSPECTABLE_FILE_SIZE_LIMIT_BYTES
	const toSourceFiles = (fileCount: number): RepositoryTreeEntry[] =>
		Array.from({ length: fileCount }, (_, fileIndex) => ({
			path: `src/${String(fileIndex).padStart(5, "0")}.ts`,
			size: INSPECTABLE_FILE_SIZE_LIMIT_BYTES,
		}))

	// pin each tree and read the row's write
	tree = toSourceFiles(fillingFileCount)
	await pinInspectionCommit({ inspectionId: "inspection-1", reader: toFakeReader() })
	tree = toSourceFiles(fillingFileCount + 1)
	await pinInspectionCommit({ inspectionId: "inspection-1", reader: toFakeReader() })
	const [exactWrite, largerWrite] = toTableWrites("inspections")

	// both pins inspect the same bytes. the larger tree's report is partial
	expect(exactWrite?.values).toContain(INSPECTION_SIZE_LIMIT_BYTES)
	expect(exactWrite?.text).not.toContain('"report_gaps"')
	expect(largerWrite?.values).toContain(INSPECTION_SIZE_LIMIT_BYTES)

	// the stored gap is encrypted. the gap names the file that was left out
	const storedGaps = largerWrite?.values.find((value) => String(value).includes("enc2:"))
	expect(inspections.reportGaps.mapFromDriverValue(storedGaps)).toEqual([
		{ reason: "size", items: [tree.at(-1)?.path ?? ""] },
	])
})

test("each pause reason pauses the Inspection Repository, releases the reservation, and fails the Inspection", async () => {
	// a deleted or private repository, or an archived one
	const pausedCases: [() => void, InspectionPauseReason][] = [
		[() => (repository = new RepositoryReadError("notFound", "not found")), "unavailable"],
		[() => (repository = { ...SHOP_REPOSITORY, visibility: "private" }), "unavailable"],
		[() => (repository = { ...SHOP_REPOSITORY, isArchived: true }), "archived"],
	]
	for (const [setUpCase, pauseReason] of pausedCases) {
		// a fresh repository and tree for each case
		repository = SHOP_REPOSITORY
		tree = [...toFolderFiles("apps/api", 3_000_000), ...toFolderFiles("apps/web", 11_800_000)]
		setUpCase()
		const queryCountBefore = sentQueries.length
		expect(await pinInspectionCommit({ inspectionId: "inspection-1", reader: toFakeReader() })).toEqual({
			status: "paused",
			pauseReason,
		})

		// the pause, the failed row with the pause as its reason, and the released reservation
		expect(pauseSpy).toHaveBeenLastCalledWith(expect.objectContaining({ topicId: "topic-1", pauseReason }))
		const failWrite = sentQueries.slice(queryCountBefore).find(({ text }) => text.startsWith('update "inspections"'))
		expect(failWrite?.values).toEqual(expect.arrayContaining(["failed", pauseReason]))
		expect(releaseSpy).toHaveBeenLastCalledWith({ userId: "owner-1", reservationId: "inspection-inspection-1" })
	}
})

test("a renamed repository stores its new owner and name on the Inspection Repository and the row", async () => {
	repository = { ...SHOP_REPOSITORY, githubOwner: "acme-co", githubName: "storefront" }
	const pinResult = await pinInspectionCommit({ inspectionId: "inspection-1", reader: toFakeReader() })
	expect(pinResult).toMatchObject({ repository: { githubOwner: "acme-co", githubName: "storefront" } })
	expect(toTableWrites("topic_repositories")[0]?.values).toEqual(expect.arrayContaining(["acme-co", "storefront"]))
})

test("a pin tried again after a push keeps the commit already on the row and reads nothing", async () => {
	storedCommitSha = "abc1234"
	const pinResult = await pinInspectionCommit({ inspectionId: "inspection-1", reader: toFakeReader() })
	expect(pinResult).toMatchObject({ status: "pinned", commitSha: "abc1234" })
	expect(isRepositoryRead).toBe(false)
	expect(toTableWrites("inspections")).toEqual([])
})
