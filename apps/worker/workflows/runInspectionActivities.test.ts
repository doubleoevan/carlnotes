// the Inspection's activities on a retry: a finding pass that ended with its architecture read and a comparison that
// wrote its counts return at once and pay for nothing twice, and an archive past its limits fails with no retry
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { ARCHIVE_TOO_LARGE_FAILURE_TYPE } from "@carlnotes/contracts/inspectionWork"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as compareModule from "@carlnotes/pipeline/inspections/compareInspectionFindings"
import * as findModule from "@carlnotes/pipeline/inspections/findInspectionFindings"
import { ArchiveTooLargeError } from "@carlnotes/pipeline/inspections/inspectionArchive"
import {
	createMemoryCheckpointStore,
	toFreshInspectionFindingPass,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import * as snapshotModule from "@carlnotes/pipeline/inspections/inspectionSnapshot"
import * as inspectionStages from "@carlnotes/pipeline/inspections/inspectionStages"
import { ApplicationFailure } from "@temporalio/activity"
import {
	compareInspectionFindingsActivity,
	findInspectionFindingsActivity,
	storeInspectionSnapshotActivity,
} from "./runInspectionActivities"

// each test's spies are restored after it
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a pinned Inspection as the activities read it
const PINNED: inspectionStages.PinnedInspectionRow = {
	cost: "0",
	inspectionId: "inspection-1",
	topicId: "topic-1",
	topicOwnerId: "owner-1",
	billedUserId: "owner-1",
	inspectionKind: "performance",
	commitSha: "a".repeat(40),
	modulePaths: null,
	startedAt: new Date("2026-12-01T00:00:00Z"),
	repository: { githubRepositoryId: 1, githubOwner: "acme", githubName: "shop", visibility: "public" },
}

test("a finding pass that ended with its architecture read returns its ending and reads and pays for nothing", async () => {
	// a stored checkpoint whose pass stopped at its Budget, with its architecture read
	const checkpointStore = createMemoryCheckpointStore()
	const pass = { ...toFreshInspectionFindingPass(10), ending: { status: "stoppedAtBudget" as const, riskPlaces: [] } }
	const read = { components: [], edges: [], groups: [], riskPlaces: [] }
	await checkpointStore.write({ pass, architecture: { read, dollars: 0.5, sharedLimitDollars: 2 }, rechecks: null }, 0)
	spyOn(inspectionStages, "loadPinnedInspection").mockResolvedValue(PINNED)
	spyOn(inspectionStages, "toPinnedCheckpointStore").mockReturnValue(checkpointStore)
	const readCommit = spyOn(inspectionStages, "readInspectionCommit")
	const find = spyOn(findModule, "findInspectionFindings")

	// the stored ending, with no snapshot read and no call made
	const context = { releases: [], pages: [], costDollars: 0 }
	const passEnding = await findInspectionFindingsActivity({
		inspectionId: "inspection-1",
		reservedCents: 2000,
		context,
	})
	expect(passEnding).toBe("stoppedAtBudget")
	expect(readCommit).not.toHaveBeenCalled()
	expect(find).not.toHaveBeenCalled()
})

test("a retry of a pass that already ended raises its limit to pay for the check of every finding", async () => {
	// 255 findings behind the minimum of $15, with $90 spent, $5 of them on the architecture read
	const checkpointStore = createMemoryCheckpointStore()
	const findings = Array.from({ length: 255 }, (_, findingIndex) => ({ fingerprint: `finding-${findingIndex}` }))
	const pass = {
		...toFreshInspectionFindingPass(500),
		spentDollars: 84,
		findings: findings as never,
		ending: { status: "finished" as const, riskPlaces: [] },
	}
	const read = { components: [], edges: [], groups: [], riskPlaces: [] }
	await checkpointStore.write({ pass, architecture: { read, dollars: 5, sharedLimitDollars: 15 }, rechecks: null }, 0)
	spyOn(inspectionStages, "loadPinnedInspection").mockResolvedValue({ ...PINNED, cost: "90" })
	spyOn(inspectionStages, "toPinnedCheckpointStore").mockReturnValue(checkpointStore)

	// the first reservation has room for the checks, and the second leaves $20 beside the recording's $15
	const context = { releases: [], pages: [], costDollars: 1 }
	const activityInput = { inspectionId: "inspection-1", context }
	await findInspectionFindingsActivity({ ...activityInput, reservedCents: 60_000 })
	expect((await checkpointStore.read())?.architecture?.sharedLimitDollars).toBe(53.25)
	await findInspectionFindingsActivity({ ...activityInput, reservedCents: 12_000 })
	expect((await checkpointStore.read())?.architecture?.sharedLimitDollars).toBe(20)
})

test("a comparison that wrote its counts returns them and writes nothing again", async () => {
	// counts that an earlier attempt wrote
	const writtenCounts = { newCount: 2, fixedCount: 1, stillOpenCount: 3, reopenedCount: 0 }
	spyOn(compareModule, "readWrittenFindingCounts").mockResolvedValue(writtenCounts)
	const loadPinned = spyOn(inspectionStages, "loadPinnedInspection")
	const compare = spyOn(compareModule, "compareInspectionFindings")

	// those counts, with no checkpoint read and no comparison
	const counts = await compareInspectionFindingsActivity({ inspectionId: "inspection-1", reservedCents: 2000 })
	expect(counts).toEqual(writtenCounts)
	expect(loadPinned).not.toHaveBeenCalled()
	expect(compare).not.toHaveBeenCalled()
})

test("an archive past its limits fails the snapshot with no retry and the archive's failure type", async () => {
	// No grant on the public repository. Stop at the simulated archive limit before network access.
	stubConnectionPool(() => [["owner", null, "public", 1]])
	spyOn(inspectionStages, "loadPinnedInspection").mockResolvedValue(PINNED)
	spyOn(snapshotModule, "storeInspectionSnapshot").mockRejectedValue(new ArchiveTooLargeError("200,000 entries"))

	// one failure that Temporal does not retry, of the type the workflow reads
	const failure = await storeInspectionSnapshotActivity("inspection-1").catch((error: unknown) => error)
	expect(failure).toBeInstanceOf(ApplicationFailure)
	expect(failure).toMatchObject({ type: ARCHIVE_TOO_LARGE_FAILURE_TYPE, nonRetryable: true })
})
