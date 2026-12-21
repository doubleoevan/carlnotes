// the finding activity integration tests on a disposable database cover a file that the source reader cannot read,
// a source reader that cannot run, a pass that a deploy interrupts and a replica with a newer source reader takes over,
// and an incremental read that loses its baseline after it pinned its selection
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
import { recordSourceReaderGap } from "@carlnotes/pipeline/inspections/sourceReaderGap"
import {
	readTestMap,
	toTestReadEvidence,
	writeFixtureBinary,
} from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import * as monitoring from "@carlnotes/server/monitoring"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { eq } from "drizzle-orm"
import {
	CHANGED_SNAPSHOT_FILES,
	EARLIER_COMMIT_SHA,
	EARLIER_POLICY_KEY,
	EARLIER_SNAPSHOT_FILES,
	loadInspectionRepositoryBaseline,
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

					// a partial read keeps the Topic's inspected commit
					expect((await loadInspectionRepositoryBaseline(topicId)).inspectedCommitSha).toBe(EARLIER_COMMIT_SHA)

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

for (const [readerFailureName, readerFailureFiles] of [
	["a missing binary", []],
	["a refused request", [["refused.ts", "export const refused = 1"]]],
] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`${readerFailureName} finishes the pass on a degraded read, reports once and keeps the last complete baseline`,
		async () => {
			// run the read on a binary that is not there, or on the fixture binary, which rejects any read of refused.ts
			const temporaryFolder = mkdtempSync(join(tmpdir(), "finding-activity-"))
			const restoreReaderSetting = saveEnvSettings(["SOURCE_READER_PATH"])
			const snapshotFiles = new Map([...SNAPSHOT_FILES, ...readerFailureFiles])
			const reportErrorNameSpy = spyOn(monitoring, "reportErrorName").mockImplementation(() => {})
			try {
				await withSeededInspection(
					{ readMode: "full", snapshotFiles },
					async ({ inspectionId, topicId, finishInspection, sentRequests }) => {
						// store a complete baseline of the earlier commit, then read on a source reader that cannot run
						const earlierReadEvidence = toTestReadEvidence(readTestMap(SNAPSHOT_FILES), EARLIER_COMMIT_SHA)
						await db
							.update(inspectionRepositories)
							.set({
								readBaseline: { ...earlierReadEvidence, policyKey: EARLIER_POLICY_KEY },
								inspectedCommitSha: EARLIER_COMMIT_SHA,
							})
							.where(eq(inspectionRepositories.topicId, topicId))
						Bun.env.SOURCE_READER_PATH = readerFailureFiles.length
							? writeFixtureBinary(temporaryFolder)
							: join(temporaryFolder, "source-reader")
						expect(await finishInspection()).toBe("partial")

						// Carl read the file through the finding tools. the pass is partial because the static checks did not run
						const inspectionRow = await loadInspectionRow(inspectionId)
						expect(inspectionRow.status).toBe("succeeded")
						expect(JSON.stringify(sentRequests.filter((modelRequest) => modelRequest.tools))).toContain("src/work1.ts")
						expect(inspectionRow.reportGaps).toContainEqual({
							reason: "reader",
							items: [...snapshotFiles.keys()].sort(),
						})
						expect(inspectionRow.reportGaps).toContainEqual({ reason: "static" })
						expect(inspectionRow.reportCard).toMatchObject({ isPartial: true })

						// Sentry receives the failure once, even if a later attempt degrades again
						const isSourceReaderReport = ([, , reportContext]: unknown[]): boolean =>
							JSON.stringify(reportContext) === JSON.stringify({ read: "sourceReader" })
						await recordSourceReaderGap({ inspectionId, topicId }, [], new Error("Source reader cannot run"))
						expect(reportErrorNameSpy.mock.calls.filter(isSourceReaderReport)).toHaveLength(1)

						// the read stores no read evidence and keeps the Topic's baseline and its inspected commit
						expect(inspectionRow.readEvidence).toBeNull()
						expect(await loadInspectionRepositoryBaseline(topicId)).toMatchObject({
							inspectedCommitSha: EARLIER_COMMIT_SHA,
							readBaseline: { commitSha: EARLIER_COMMIT_SHA },
						})

						// the next read plans against that baseline: incremental if the change fits the allowance
						restoreReaderSetting()
						const snapshotFilesWithNote = new Map([...SNAPSHOT_FILES, ["src/note.ts", "export const note = 1"]])
						expect((await planNextRead(topicId, snapshotFilesWithNote)).decision).toMatchObject({
							mode: "incremental",
							reasons: [],
						})

						// and full with reason coverage if a neighbor of the change does not fit
						const shelfFileText = 'import { app } from "./work1"\nexport { app }'
						const snapshotFilesWithShelf = new Map([...SNAPSHOT_FILES, ["src/shelf.ts", shelfFileText]])
						expect((await planNextRead(topicId, snapshotFilesWithShelf)).decision).toMatchObject({
							mode: "full",
							reasons: ["coverage"],
						})
					},
				)
			} finally {
				restoreReaderSetting()
				reportErrorNameSpy.mockRestore()
				rmSync(temporaryFolder, { recursive: true, force: true })
			}
		},
	)
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"a degraded first read stores no baseline, and the next read is full with reason first",
	async () => {
		const temporaryFolder = mkdtempSync(join(tmpdir(), "finding-activity-"))
		const restoreReaderSetting = saveEnvSettings(["SOURCE_READER_PATH"])
		const reportErrorNameSpy = spyOn(monitoring, "reportErrorName").mockImplementation(() => {})
		try {
			await withSeededInspection({ readMode: "full" }, async ({ topicId, finishInspection }) => {
				// the Topic has never been inspected, and the source reader's binary is missing
				await db
					.update(inspectionRepositories)
					.set({ readBaseline: null, inspectedCommitSha: null })
					.where(eq(inspectionRepositories.topicId, topicId))
				Bun.env.SOURCE_READER_PATH = join(temporaryFolder, "source-reader")
				expect(await finishInspection()).toBe("partial")

				// the publication stores no baseline and no inspected commit
				expect(await loadInspectionRepositoryBaseline(topicId)).toEqual({
					inspectedCommitSha: null,
					readBaseline: null,
				})

				// so the next read is full with reason first
				restoreReaderSetting()
				expect((await planNextRead(topicId)).decision).toMatchObject({ mode: "full", reasons: ["first"] })
			})
		} finally {
			restoreReaderSetting()
			reportErrorNameSpy.mockRestore()
			rmSync(temporaryFolder, { recursive: true, force: true })
		}
	},
)
