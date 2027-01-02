// checks an Inspection that a teammate started and paid for, on a disposable database.
// the owner's next Inspection reads only what changed after it, and each of them pays only for their own
import { expect } from "bun:test"
import { db } from "@carlnotes/db"
import { monthlySpendDollars } from "@carlnotes/db/recordedSpend"
import { inspectionFileNotes } from "@carlnotes/db/schema/inspectionFileNotes"
import { users } from "@carlnotes/db/schema/users"
import { updateInspectionRow } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { toOrderFiles } from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import { seedFixtureUser } from "@carlnotes/pipeline/inspections/transferredInspectionTestFixtures"
import { eq } from "drizzle-orm"
import { loadInspectionCost, REPLY_DOLLARS, testOnDatabase } from "./parallelFileReadTestFixtures"
import { inspectFirstCommit, inspectNextCommit } from "./wholeInspectionTestFixtures"

setUpInspectionRecoveryTests()

// five order files, and the next commit's change of the fourth one
const SNAPSHOT_FILES = toOrderFiles(5)
const NEXT_SNAPSHOT_FILES = new Map(SNAPSHOT_FILES).set(
	"src/orders4.ts",
	`${SNAPSHOT_FILES.get("src/orders4.ts")}\n// a later rule`,
)
const CHANGED_FILE_REQUEST_NAMES = ["fileRead orders4", "judgment orders4", "architecture orders1"]

testOnDatabase("after a teammate's full Inspection the owner's next one reads only a changed file", async (options) => {
	const { inspectionId, billedUserId: ownerId } = options.charge
	const teammateId = await seedFixtureUser()
	try {
		// run the full read on the teammate's bill
		await updateInspectionRow(inspectionId, { billedUserId: teammateId, startedByUserId: teammateId })
		expect(await inspectFirstCommit(options, SNAPSHOT_FILES)).toMatchObject({
			status: "succeeded",
			readMode: "full",
			billedUserId: teammateId,
		})
		const teammateMonthlySpend = await monthlySpendDollars(teammateId)
		expect(teammateMonthlySpend.inspectionDollars).toBeCloseTo(await loadInspectionCost(inspectionId), 5)
		expect((await monthlySpendDollars(ownerId)).inspectionDollars).toBe(0)

		// expect the file notes to stay with the Topic's owner, where the next Inspection looks for them
		const fileNoteRows = await db
			.selectDistinct({ ownerId: inspectionFileNotes.ownerId })
			.from(inspectionFileNotes)
			.where(eq(inspectionFileNotes.githubRepositoryId, 42))
		expect(fileNoteRows).toContainEqual({ ownerId })
		expect(fileNoteRows).not.toContainEqual({ ownerId: teammateId })

		// inspect the next commit as the owner, and expect only the changed file to be read
		const { nextInspection, requestNames } = await inspectNextCommit(options, NEXT_SNAPSHOT_FILES)
		expect(requestNames).toEqual(CHANGED_FILE_REQUEST_NAMES)
		expect(nextInspection).toMatchObject({ status: "succeeded", billedUserId: ownerId, readReasons: [] })

		// expect the owner to pay for these requests alone, and the teammate nothing more
		const paidDollars = CHANGED_FILE_REQUEST_NAMES.length * REPLY_DOLLARS
		expect((await monthlySpendDollars(ownerId)).inspectionDollars).toBeCloseTo(paidDollars, 5)
		expect(await monthlySpendDollars(teammateId)).toEqual(teammateMonthlySpend)
	} finally {
		await db.delete(users).where(eq(users.id, teammateId))
	}
})
