// the finding activity integration tests on a disposable database cover a file that the source reader cannot read,
// a pass that a deploy interrupts and a replica with a newer source reader takes over, and an incremental read that
// loses its baseline after it pinned its selection
import { expect, spyOn, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import { readInspectionStep } from "@carlnotes/pipeline/inspections/inspectionCost"
import { readInspectionProgress } from "@carlnotes/pipeline/inspections/inspectionProgress"
import * as readHistory from "@carlnotes/pipeline/inspections/inspectionReadHistory"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { writeFixtureBinary } from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { eq } from "drizzle-orm"
import {
	CHANGED_SNAPSHOT_FILES,
	EARLIER_COMMIT_SHA,
	EARLIER_POLICY_KEY,
	EARLIER_SNAPSHOT_FILES,
	loadInspectionRow,
	planNextRead,
	SNAPSHOT_FILES,
	STUB_TURN_DOLLARS,
	toEarlierCheckpoint,
	withSeededInspection,
} from "./inspectionFindingActivityTestFixtures"

setUpInspectionRecoveryTests()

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
			const finderRequests = sentRequests.filter((modelRequest) => modelRequest.tools)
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

for (const baselineLoss of ["earlierMapVersion", "undecodable"] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`an incremental read that loses its baseline (${baselineLoss}) finishes every subject on its pinned selection`,
		async () => {
			const seedOptions = {
				readMode: "incremental" as const,
				checkpoint: toEarlierCheckpoint(),
				snapshotFiles: CHANGED_SNAPSHOT_FILES,
				earlierFiles: EARLIER_SNAPSHOT_FILES,
				baselineLoss,
				isSelectionPinned: true,
			}
			await withSeededInspection(seedOptions, async ({ inspectionId, topicId, finishInspection, sentRequests }) => {
				// the first attempt pinned the changed file alone
				expect(await readInspectionStep(inspectionId, "read-selection")).toEqual({
					paths: ["src/work1.ts"],
					excerpts: [],
				})
				const unchangedInspectionEvidenceSpy = spyOn(readHistory, "unchangedInspectionEvidence")
				expect(await finishInspection()).toBe("finished")

				// an incremental read combines the other two subjects in one session of two turns on the pinned file. a full
				// read would give each subject its own session and the unchanged file
				const finderRequests = sentRequests.filter((modelRequest) => modelRequest.tools)
				expect(finderRequests).toHaveLength(2)
				expect(JSON.stringify(finderRequests)).toContain("src/work1.ts")
				expect(JSON.stringify(finderRequests)).not.toContain("src/catalog.ts")
				const inspectionProgress = await readInspectionProgress(inspectionId, topicId)
				expect(inspectionProgress?.pass.spentDollars).toBeCloseTo(1 + 2 * STUB_TURN_DOLLARS, 6)
				expect(inspectionProgress?.pass.unfinishedSubjects ?? []).toEqual([])

				// one report grades every subject and says that the earlier read could not be compared
				const inspectionRow = await loadInspectionRow(inspectionId)
				expect(inspectionRow.status).toBe("succeeded")
				expect(inspectionRow.findingCounts?.newCount).toBe(1)
				expect(inspectionRow.reportGaps).toEqual([{ reason: "baseline" }])
				expect(inspectionRow.reportCard).toMatchObject({ isPartial: true, score: expect.any(Number) })

				// the rechecks find no unchanged evidence, so the model rechecks every outstanding finding
				expect(unchangedInspectionEvidenceSpy).toHaveBeenCalledTimes(1)
				expect(await unchangedInspectionEvidenceSpy.mock.results[0]?.value).toBeUndefined()

				// no read evidence is stored. the Topic keeps its baseline and its next read is full
				expect(inspectionRow.readEvidence).toBeNull()
				const [repositoryRow] = await db
					.select({ inspectedCommitSha: inspectionRepositories.inspectedCommitSha })
					.from(inspectionRepositories)
					.where(eq(inspectionRepositories.topicId, topicId))
				expect(repositoryRow?.inspectedCommitSha).toBe(EARLIER_COMMIT_SHA)
				expect((await planNextRead(topicId, CHANGED_SNAPSHOT_FILES)).decision).toMatchObject({
					mode: "full",
					reasons: ["baseline"],
				})
			})
		},
	)
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"an incremental read under way before selections were pinned publishes what it found with no further finding call",
	async () => {
		await withSeededInspection(
			{ readMode: "incremental", checkpoint: toEarlierCheckpoint() },
			async ({ inspectionId, topicId, finishInspection, sentRequests }) => {
				expect(await finishInspection()).toBe("partial")
				expect(sentRequests.filter((modelRequest) => modelRequest.tools)).toEqual([])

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
				expect(sentRequests.filter((modelRequest) => modelRequest.tools)).toEqual([])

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
