// the finding activity integration tests on a disposable database cover a file that the source reader cannot read
// and a pass that a deploy interrupts and a replica with a newer source reader takes over
import { expect, spyOn, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { db } from "@carlnotes/db"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import * as store from "@carlnotes/db/store"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as reservations from "@carlnotes/models/spendReservations"
import { hasReadFile, toReadFileTurn } from "@carlnotes/pipeline/inspections/findInspectionFindingsTestFixtures"
import {
	createStoredCheckpointStore,
	type InspectionCheckpoint,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { saveInspectionCommitPages } from "@carlnotes/pipeline/inspections/inspectionCommitPages"
import { stubInspectModel, toStubTextTurn } from "@carlnotes/pipeline/inspections/inspectionModelTestStub"
import { readInspectionProgress } from "@carlnotes/pipeline/inspections/inspectionProgress"
import { publishRecoveredInspection } from "@carlnotes/pipeline/inspections/inspectionPublication"
import { planInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadEvidence"
import { INSPECTION_READ_RULES } from "@carlnotes/pipeline/inspections/inspectionReadHistory"
import {
	isIsolatedInspectionDatabase,
	toInspectionCheckpointFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { toModulePathsHash } from "@carlnotes/pipeline/inspections/inspectionSnapshot"
import * as installedReader from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { loadPinnedInspection } from "@carlnotes/pipeline/inspections/pinnedInspection"
import { EMPTY_ARCHITECTURE } from "@carlnotes/pipeline/inspections/readInspectionArchitecture"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { readTestMap, writeFixtureBinary } from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { MockActivityEnvironment } from "@temporalio/testing"
import { eq } from "drizzle-orm"
import { findInspectionFindingsActivity } from "./inspectionFindingActivity"
import { recheckInspectionFindingsActivity } from "./workflows/runInspectionActivities"

setUpInspectionRecoveryTests()

// one file with work for several subjects and the policy key that the earlier replica wrote
const WORK_TEXT = [
	"function load() {",
	"  return db.query('select * from books')",
	"}",
	"export const app = new Hono().get('/books', () => load())",
].join("\n")
const SNAPSHOT_FILES = new Map([["src/work1.ts", WORK_TEXT]])
const EARLIER_POLICY_KEY = "1.6"
// the replies to the architecture read and to the guidance. the guidance schema asks for a confirmation
const GUIDANCE_REPLY = JSON.stringify({ confirmed: true, guidance: "Use pagination." })
const ARCHITECTURE_REPLY = JSON.stringify({
	components: [{ name: "api", role: "Serves books.", filePaths: ["src/work1.ts"] }],
	edges: [],
	groups: [{ name: "Requests", componentNames: ["api"] }],
	riskPlaces: [],
})
// what each stubbed turn costs at the stubbed prices: 100 input, 50 cached and 10 output tokens
const STUB_TURN_DOLLARS = 100 * 0.000008 + 50 * 0.0000002 + 10 * 0.00004
const EARLIER_COMMIT_SHA = "a".repeat(40)

type SeededInspection = {
	inspectionId: string
	topicId: string
	// runs the finding activity, the rechecks and the publication in order and returns the pass's ending
	finishInspection: () => Promise<string>
	// every request that the stubbed model was sent
	sentRequests: Record<string, unknown>[]
}

/**
 * Seeds a Performance Inspection that an earlier reader version started and stubs every outside service.
 */
async function withSeededInspection(
	{
		readMode,
		checkpoint,
		snapshotFiles = SNAPSHOT_FILES,
	}: { readMode: "full" | "incremental"; checkpoint?: InspectionCheckpoint; snapshotFiles?: Map<string, string> },
	run: (seededInspection: SeededInspection) => Promise<void>,
): Promise<void> {
	await withInspectionFixture("performance", async (storedCheckpointOptions) => {
		// keep storage, reservations, GitHub and the model offline
		const { topicId, charge } = storedCheckpointOptions
		const { inspectionId } = charge
		const treeEntries = [...snapshotFiles].map(([filePath, fileText]) => ({ path: filePath, size: fileText.length }))
		spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
		spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("checkpoint lost"))
		spyOn(reservations, "replaceUserSpendReservation").mockResolvedValue(undefined)
		spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
		spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue({
			compareCommits: async () => ({ isAncestor: true, commitCount: 1 }),
			listTree: async () => treeEntries,
		} as unknown as RepositoryReader)

		// record each request and reply in the shape that the request's schema asks for
		const sentRequests: Record<string, unknown>[] = []
		stubInspectModel(async (modelRequest) => {
			sentRequests.push(modelRequest)
			// a session reads its file and then finishes
			if (modelRequest.tools && !hasReadFile(modelRequest)) {
				return toReadFileTurn("src/work1.ts")
			}
			if (modelRequest.tools) {
				return toStubTextTurn('{"riskPlaces": []}')
			}
			return toStubTextTurn(JSON.stringify(modelRequest).includes('"confirmed"') ? GUIDANCE_REPLY : ARCHITECTURE_REPLY)
		})

		// store the Topic's read baseline on the earlier repository map and the earlier commit
		const readBaseline = {
			selection: toModulePathsHash(null, "performance"),
			map: { ...readTestMap(SNAPSHOT_FILES), version: 1 },
			commitSha: EARLIER_COMMIT_SHA,
			alias: "fixture",
			lastFullAt: new Date().toISOString(),
			policyKey: EARLIER_POLICY_KEY,
			rules: `${INSPECTION_READ_RULES}:performance-v2`,
			notes: [],
			architecture: EMPTY_ARCHITECTURE,
			commitCount: null,
		}
		await db
			.update(inspectionRepositories)
			.set({ readBaseline, inspectedCommitSha: EARLIER_COMMIT_SHA })
			.where(eq(inspectionRepositories.topicId, topicId))
		// pin the read that the owner confirmed and store the read's selection
		await db
			.update(inspections)
			.set({ stage: "finding", readMode, readAlias: "fixture", readEstimateCents: 2000, findingBudgetCents: 3000 })
			.where(eq(inspections.id, inspectionId))
		await saveInspectionCommitPages(await loadPinnedInspection(inspectionId), { snapshotFiles, treeEntries })

		// the checkpoint that the earlier replica charged
		if (checkpoint) {
			await createStoredCheckpointStore(storedCheckpointOptions).write(checkpoint, checkpoint.pass.spentDollars)
		}

		// finish the Inspection through the activities that the workflow schedules again
		const finishInspection = async (): Promise<string> => {
			const activityInput = { inspectionId, reservedCents: 6000, isDurable: true }
			const inspectionContext = { releases: [], pages: [], costDollars: 0 }
			const passEnding = await inspectionAttempt.run(
				{ durable: true, metrics: {}, rates: {}, deadline: Infinity },
				async () => {
					const activityEnvironment = new MockActivityEnvironment()
					const activityPassEnding = await activityEnvironment.run<[], string, () => Promise<string>>(async () => {
						const findInspectionFindingsResult = await findInspectionFindingsActivity({
							...activityInput,
							context: inspectionContext,
						})
						return typeof findInspectionFindingsResult === "string"
							? findInspectionFindingsResult
							: findInspectionFindingsResult.ending
					})
					await new MockActivityEnvironment().run(recheckInspectionFindingsActivity, activityInput)
					return activityPassEnding
				},
			)
			expect(await publishRecoveredInspection({ inspectionId })).toBe("published")
			return passEnding
		}
		await run({ inspectionId, topicId, finishInspection, sentRequests })
	})
}

// a pass that finished its first subject with one verified finding for a dollar
function toEarlierCheckpoint(): InspectionCheckpoint {
	const earlierCheckpoint = toInspectionCheckpointFixture("performance", 1)
	earlierCheckpoint.pass.subjectIndex = 1
	earlierCheckpoint.pass.usage.policyKey = EARLIER_POLICY_KEY
	earlierCheckpoint.pass.usage.policyVersion = 1
	return earlierCheckpoint
}

async function loadInspectionRow(inspectionId: string): Promise<typeof inspections.$inferSelect> {
	const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
	if (!inspectionRow) {
		throw new Error("Missing Inspection")
	}
	return inspectionRow
}

// the read that the Topic's next Inspection would make at a later commit
async function planNextRead(topicId: string): ReturnType<typeof planInspectionRead> {
	return planInspectionRead({
		topicId,
		inspectionKind: "performance",
		inspectionPayer: "platform",
		commitSha: "c".repeat(40),
		modulePaths: null,
		repository: { githubOwner: "sample", githubName: "fixture" },
		reader: await installedReader.inspectionRepositoryReader(topicId),
		snapshotFiles: SNAPSHOT_FILES,
		ownerFull: false,
	})
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"a full read continues from its checkpoint and charges each step once",
	async () => {
		await withSeededInspection({ readMode: "full", checkpoint: toEarlierCheckpoint() }, async (seededInspection) => {
			const { inspectionId, topicId, finishInspection, sentRequests } = seededInspection
			expect(await finishInspection()).toBe("finished")

			// the finished subject is not read again. the cost is the stored dollar and the new steps
			const inspectionProgress = await readInspectionProgress(inspectionId, topicId)
			const inspectionRow = await loadInspectionRow(inspectionId)
			// two subjects take two turns each. every turn is charged once
			const finderRequests = sentRequests.filter((request) => request.tools)
			expect(JSON.stringify(finderRequests)).not.toContain("Inspect only Database queries")
			expect(inspectionProgress?.pass.activeSubjects).toEqual(["databaseQueries", "hotPathIo", "memoryAndAllocation"])
			expect(finderRequests).toHaveLength(4)
			expect(inspectionProgress?.pass.spentDollars).toBeCloseTo(1 + 4 * STUB_TURN_DOLLARS, 6)
			const architectureAndGuidanceDollars =
				(inspectionProgress?.architecture?.dollars ?? 0) + (inspectionProgress?.guidanceDollars ?? 0)
			expect(Number(inspectionRow.cost)).toBeCloseTo(
				(inspectionProgress?.pass.spentDollars ?? 0) + architectureAndGuidanceDollars,
				4,
			)

			// the report is whole. the evidence keeps the policy key that the pass started under
			expect(inspectionRow.status).toBe("succeeded")
			expect(inspectionRow.reportGaps ?? []).toEqual([])
			expect(inspectionRow.reportCard).not.toBeNull()
			expect(inspectionRow.readEvidence).toMatchObject({ policyKey: EARLIER_POLICY_KEY, map: { version: 2 } })
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"an incremental read publishes what it found with no further finding call",
	async () => {
		await withSeededInspection(
			{ readMode: "incremental", checkpoint: toEarlierCheckpoint() },
			async ({ inspectionId, topicId, finishInspection, sentRequests }) => {
				expect(await finishInspection()).toBe("partial")
				expect(sentRequests.filter((request) => request.tools)).toEqual([])

				// one partial report holds the finding and names each subject left unread
				const inspectionRow = await loadInspectionRow(inspectionId)
				const inspectionProgress = await readInspectionProgress(inspectionId, topicId)
				const [, ...unfinishedSubjects] = inspectionProgress?.pass.activeSubjects ?? []
				expect(inspectionRow.status).toBe("succeeded")
				expect(inspectionRow.findingCounts?.newCount).toBe(1)
				expect(inspectionRow.reportGaps).toContainEqual({ reason: "subject", items: unfinishedSubjects })
				expect(unfinishedSubjects.length).toBeGreaterThan(0)

				// the finding pass costs what the earlier replica charged
				const architectureAndGuidanceDollars =
					(inspectionProgress?.architecture?.dollars ?? 0) + (inspectionProgress?.guidanceDollars ?? 0)
				expect(inspectionProgress?.pass.spentDollars).toBe(1)
				expect(Number(inspectionRow.cost)).toBeCloseTo(1 + architectureAndGuidanceDollars, 4)

				// Publish this grade without changing the earlier baseline.
				expect(inspectionRow.reportCard).toMatchObject({
					isPartial: true,
					score: null,
					issueCount: 1,
					coverageLabel: "0 of 3 areas finished",
				})
				expect(inspectionRow.readEvidence).toBeNull()
				const [repositoryRow] = await db
					.select()
					.from(inspectionRepositories)
					.where(eq(inspectionRepositories.topicId, topicId))
				expect(repositoryRow?.inspectedCommitSha).toBe(EARLIER_COMMIT_SHA)
				expect((await planNextRead(topicId)).decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
			},
		)
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"an incremental read with no paid step names every subject and pays for no finding step",
	async () => {
		await withSeededInspection(
			{ readMode: "incremental" },
			async ({ inspectionId, topicId, finishInspection, sentRequests }) => {
				expect(await finishInspection()).toBe("partial")
				expect(sentRequests.filter((request) => request.tools)).toEqual([])

				// every applicable subject is named. only the architecture read was charged
				const inspectionRow = await loadInspectionRow(inspectionId)
				const inspectionProgress = await readInspectionProgress(inspectionId, topicId)
				expect(inspectionRow.status).toBe("succeeded")
				expect(inspectionRow.findingCounts?.newCount).toBe(0)
				expect(inspectionProgress?.pass.activeSubjects).toEqual(["databaseQueries", "hotPathIo", "memoryAndAllocation"])
				expect(inspectionRow.reportGaps).toContainEqual({
					reason: "subject",
					items: inspectionProgress?.pass.activeSubjects,
				})

				// no finding step was paid for
				expect(inspectionProgress?.pass.spentDollars).toBe(0)
				expect(Number(inspectionRow.cost)).toBeCloseTo(inspectionProgress?.architecture?.dollars ?? 0, 5)
			},
		)
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a read whose model changed under it still throws before any step",
	async () => {
		await withSeededInspection({ readMode: "incremental" }, async ({ finishInspection, sentRequests }) => {
			spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("another model")
			await expect(finishInspection()).rejects.toThrow("Inspection estimate changed")
			expect(sentRequests).toEqual([])
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a file that stops the source reader ends in a partial report that names it",
	async () => {
		// run the read on the fixture binary, which crashes whenever it reads crash.ts
		const temporaryFolder = mkdtempSync(join(tmpdir(), "finding-activity-"))
		const restoreReaderSetting = saveEnvSettings(["SOURCE_READER_PATH"])
		const snapshotFiles = new Map([...SNAPSHOT_FILES, ["crash.ts", "export const a = 1"]])
		try {
			await withSeededInspection(
				{ readMode: "full", snapshotFiles },
				async ({ inspectionId, topicId, finishInspection }) => {
					Bun.env.SOURCE_READER_PATH = writeFixtureBinary(temporaryFolder)
					expect(await finishInspection()).toBe("finished")

					// Publish a partial grade for the areas that could read the remaining file.
					const inspectionRow = await loadInspectionRow(inspectionId)
					const inspectionProgress = await readInspectionProgress(inspectionId, topicId)
					expect(inspectionRow.status).toBe("succeeded")
					expect(inspectionRow.reportGaps).toContainEqual({ reason: "reader", items: ["crash.ts"] })
					expect(inspectionRow.reportCard).toMatchObject({ isPartial: true, score: expect.any(Number) })

					// no subject is left open
					expect(inspectionProgress?.pass.activeSubjects).toEqual([
						"databaseQueries",
						"hotPathIo",
						"memoryAndAllocation",
					])
					expect(inspectionProgress?.pass.unfinishedSubjects ?? []).toEqual([])
				},
			)
		} finally {
			restoreReaderSetting()
			rmSync(temporaryFolder, { recursive: true, force: true })
		}
	},
)
