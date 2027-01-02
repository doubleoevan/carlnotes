// checks the next Inspections of a Topic that changed its owner, on a disposable database.
// each one reads only the files that changed after the former owner's Inspection, and bills only the next owner
import { expect, spyOn, test } from "bun:test"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import { db } from "@carlnotes/db"
import { copyFileNotes } from "@carlnotes/db/copyFileNotes"
import { monthlySpendDollars } from "@carlnotes/db/recordedSpend"
import { inspectionFileNotes } from "@carlnotes/db/schema/inspectionFileNotes"
import { users } from "@carlnotes/db/schema/users"
import * as reservations from "@carlnotes/models/spendReservations"
import type { StoredCheckpointOptions } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import {
	isIsolatedInspectionDatabase,
	updateInspectionRow,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { stubNpmPagesPackage } from "@carlnotes/pipeline/inspections/packageRegistryTestFixtures"
import {
	type FileRequest,
	readSentJudgment,
	toFileReply,
	toOrderFiles,
	toRejection,
} from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { startInspection } from "@carlnotes/pipeline/inspections/startInspection"
import { transferInspections } from "@carlnotes/pipeline/inspections/transferInspections"
import { seedFixtureUser } from "@carlnotes/pipeline/inspections/transferredInspectionTestFixtures"
import { eq } from "drizzle-orm"
import { REPLY_DOLLARS, toMessageResponse } from "./parallelFileReadTestFixtures"
import { inspectFirstCommit, inspectNextCommit } from "./wholeInspectionTestFixtures"

setUpInspectionRecoveryTests()

// five order files, and a package with one caller for Tech Stack.
// the fifth order file calls the fourth one, which changes in the next commit
const CHANGED_FILE_PATH = "src/orders4.ts"
const CALLER_FILE_PATH = "src/orders5.ts"
const ORDER_FILES = toOrderFiles(5)
const SNAPSHOT_FILES = new Map([
	...ORDER_FILES,
	[CALLER_FILE_PATH, `import { orders4 } from "./orders4"\n${ORDER_FILES.get(CALLER_FILE_PATH)}`],
	["package.json", JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0" } })],
	["src/export.ts", 'import { page } from "pages"\npage()'],
])
const NEXT_SNAPSHOT_FILES = new Map(SNAPSHOT_FILES).set(
	CHANGED_FILE_PATH,
	`${SNAPSHOT_FILES.get(CHANGED_FILE_PATH)}\n// a later rule`,
)

// the names of the requests about the changed file and its caller, and of the request for the architecture
const CHANGED_FILE_REQUEST_NAMES = ["fileRead orders4", "judgment orders4", "judgment orders5"]
const ARCHITECTURE_REQUEST_NAME = "architecture orders1"

// the issue that each kind suspects in every file.
// Performance keeps the usual leads, and Tech Stack reads only the packages
const SUSPECTED_ISSUE_TYPES: Partial<Record<InspectionKind, { findingType: string; subject: string }>> = {
	quality: { findingType: "mixedResponsibilities", subject: "structure" },
	security: { findingType: "missingAuthorization", subject: "accessControl" },
}

for (const inspectionKind of inspectionKinds) {
	testTakenOverInspection({
		testName: `after a takeover, the ${inspectionKind} Inspection reads only a changed file and bills the next owner`,
		inspectionKind,
		runTest: async ({ formerOwnerCheckpointOptions, nextOwnerCheckpointOptions, openIssueCount }) => {
			// read what both owners spent this month before the next Inspection
			const formerOwnerId = formerOwnerCheckpointOptions.charge.billedUserId
			const nextOwnerId = nextOwnerCheckpointOptions.charge.billedUserId
			const formerOwnerMonthlySpend = await monthlySpendDollars(formerOwnerId)
			expect(formerOwnerMonthlySpend.inspectionDollars).toBeGreaterThan(0)
			expect((await monthlySpendDollars(nextOwnerId)).inspectionDollars).toBe(0)

			// refuse every model request. the Inspection still succeeds, because no file changed,
			// and its report lacks only the architecture
			const unchangedFilesRead = await inspectNextCommit(nextOwnerCheckpointOptions, SNAPSHOT_FILES, {
				isReadStoredAsBaseline: false,
				toReply: () => Response.json({ error: { message: "refused" } }, { status: 400 }),
			})
			expect(unchangedFilesRead.requestNames).toEqual([ARCHITECTURE_REQUEST_NAME])
			expect(unchangedFilesRead.nextInspection).toMatchObject({
				status: "succeeded",
				billedUserId: nextOwnerId,
				cost: "0.000000",
				readReasons: ["incomplete"],
				findingCounts: { newCount: 0, fixedCount: 0, stillOpenCount: openIssueCount },
				reportGaps: [{ reason: "architecture" }],
			})

			// expect one changed file to be sent alone, and judged again together with its caller
			const changedFileRead = await inspectNextCommit(nextOwnerCheckpointOptions, NEXT_SNAPSHOT_FILES, {
				toReply: (fileRequest) => toInspectionKindReply(inspectionKind, fileRequest),
			})
			const expectedRequestNames = [
				...(inspectionKind === "upgrades" ? CHANGED_FILE_REQUEST_NAMES.slice(0, 1) : CHANGED_FILE_REQUEST_NAMES),
				ARCHITECTURE_REQUEST_NAME,
			]
			expect(changedFileRead.requestNames).toEqual(expectedRequestNames)
			expect(changedFileRead.nextInspection).toMatchObject({
				status: "succeeded",
				billedUserId: nextOwnerId,
				readReasons: [],
				findingCounts: { newCount: 0, fixedCount: 0, stillOpenCount: openIssueCount },
				reportGaps: null,
			})

			// expect the next owner to pay for these requests, and the former owner's monthly spend to stay the same
			const paidDollars = expectedRequestNames.length * REPLY_DOLLARS
			expect((await monthlySpendDollars(nextOwnerId)).inspectionDollars).toBeCloseTo(paidDollars, 5)
			expect(await monthlySpendDollars(formerOwnerId)).toEqual(formerOwnerMonthlySpend)
			const spendReservationUserIds = spyOn(reservations, "replaceUserSpendReservation").mock.calls.map(
				([{ userId }]) => userId,
			)
			expect(new Set(spendReservationUserIds)).toEqual(new Set([nextOwnerId]))
		},
	})
}

testTakenOverInspection({
	testName: "the next owner can't start an Inspection of the commit that the former owner's Inspection read",
	inspectionKind: "performance",
	runTest: async (takenOverInspection) => {
		// give the next owner a plan that runs Inspections, and keep the repository at the commit that was read
		const { topicId, commitSha, charge } = takenOverInspection.nextOwnerCheckpointOptions
		const nextOwnerId = charge.billedUserId
		await db.update(users).set({ plan: "enterprise" }).where(eq(users.id, nextOwnerId))
		const repositoryReader = { readDefaultBranchCommit: async () => commitSha } as unknown as RepositoryReader
		expect(
			await startInspection({ topicId, trigger: "manual", startedByUserId: nextOwnerId, reader: repositoryReader }),
		).toEqual({
			status: "refused",
			refusal: "unchanged",
		})
	},
})

type TakenOverInspection = {
	// the checkpoint options of the former owner's Inspection, and the same options with the next owner as billed user
	formerOwnerCheckpointOptions: StoredCheckpointOptions
	nextOwnerCheckpointOptions: StoredCheckpointOptions
	openIssueCount: number
}

// run a test on a Topic that changed its owner after the first full read
function testTakenOverInspection({
	testName,
	inspectionKind,
	runTest,
}: {
	testName: string
	inspectionKind: InspectionKind
	runTest: (takenOverInspection: TakenOverInspection) => Promise<void>
}): void {
	const runTestAfterTakeover = async (checkpointOptions: StoredCheckpointOptions): Promise<void> => {
		// run the full read on the former owner's bill
		const firstInspection = await inspectFirstCommit(checkpointOptions, SNAPSHOT_FILES, {
			toReply: (fileRequest) => toInspectionKindReply(inspectionKind, fileRequest),
		})
		expect(firstInspection).toMatchObject({ readMode: "full", reportGaps: null })

		// transfer the Topic to the next owner, run the test, and delete the next owner with the Topic in the end
		const nextOwnerId = await seedFixtureUser()
		try {
			await takeOverTopic(checkpointOptions, nextOwnerId)
			spyOn(reservations, "replaceUserSpendReservation").mockClear()
			await runTest({
				formerOwnerCheckpointOptions: checkpointOptions,
				nextOwnerCheckpointOptions: {
					...checkpointOptions,
					charge: { ...checkpointOptions.charge, billedUserId: nextOwnerId },
				},
				openIssueCount: firstInspection.findingCounts?.newCount ?? 0,
			})
		} finally {
			await db.delete(users).where(eq(users.id, nextOwnerId))
		}
	}

	// keep the package registry offline for the whole test
	test.skipIf(!isIsolatedInspectionDatabase)(
		testName,
		async () => {
			const pagesRegistry = stubNpmPagesPackage()
			await withInspectionFixture(inspectionKind, runTestAfterTakeover).finally(pagesRegistry.restoreFetch)
		},
		30000,
	)
}

// transfer the Topic as an accepted Transfer Offer does, after the report's podcast episode and email
async function takeOverTopic({ topicId, charge }: StoredCheckpointOptions, nextOwnerId: string): Promise<void> {
	await updateInspectionRow(charge.inspectionId, { stage: "done", emailState: "sent" })
	const transferOptions = {
		topicIds: [topicId],
		githubRepositoryId: 42,
		formerOwnerId: charge.billedUserId,
		nextOwnerId,
		githubGrantId: null,
		repositoryVisibility: "public",
	}
	await copyFileNotes(transferOptions)
	const inspectionTransferResult = await db.transaction((transaction) =>
		transferInspections(transaction, transferOptions),
	)
	expect(inspectionTransferResult.status).toBe("transferred")

	// delete the former owner's file notes as the next sweep does, so that only the copies are left
	await db.delete(inspectionFileNotes).where(eq(inspectionFileNotes.ownerId, charge.billedUserId))
}

// reply with one suspected issue of the kind in every file, and reject it in the judgment.
// Performance keeps the usual replies, which find two issues
function toInspectionKindReply(inspectionKind: InspectionKind, fileRequest: FileRequest): Response | undefined {
	const suspectedIssueType = SUSPECTED_ISSUE_TYPES[inspectionKind]
	if (!suspectedIssueType) {
		return undefined
	}

	// give the leads in a batch's file notes the kind and its suspected issue
	if (fileRequest.kind === "fileRead") {
		const fileNotes = JSON.parse(String(toFileReply(fileRequest))) as { leads: object[] }[]
		const inspectionKindFileNotes = fileNotes.map((fileNote) => ({
			...fileNote,
			leads: fileNote.leads.map((fileNoteLead) => ({ ...fileNoteLead, kind: inspectionKind, ...suspectedIssueType })),
		}))
		return toMessageResponse(JSON.stringify(inspectionKindFileNotes))
	}

	// reject every lead of one file
	if (fileRequest.kind === "judgment") {
		const { leads, anchor } = readSentJudgment(fileRequest.body)
		const leadRejections = leads.map(({ id }) => toRejection(id, "The code does what it should", anchor.path))
		return toMessageResponse(JSON.stringify(leadRejections))
	}
	return undefined
}
