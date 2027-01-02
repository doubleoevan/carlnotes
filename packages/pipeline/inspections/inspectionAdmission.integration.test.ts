import { expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import * as estimates from "@carlnotes/db/inspectionEstimates"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as reservations from "@carlnotes/models/spendReservations"
import { WorkflowNotFoundError } from "@temporalio/client"
import { eq } from "drizzle-orm"
import * as temporal from "../temporalClient"
import { planInspectionRead } from "./inspectionReadEvidence"
import { INSPECTION_READ_RULES } from "./inspectionReadHistory"
import { type InspectionQuotes, previewInspectionRead, previewInspectionReadHere } from "./inspectionReadPreview"
import { isIsolatedInspectionDatabase } from "./inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests, withInspectionFixture } from "./inspectionRecoveryTestFixtures"
import { inspectionPolicyKey } from "./inspectionScopes"
import * as inspectionSnapshot from "./inspectionSnapshot"
import * as installedReader from "./installedRepositoryReader"
import * as repositoryMeasure from "./measureRepository"
import { pinInspectionCommit } from "./pinInspectionCommit"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import type { RepositoryReader } from "./repositoryReader"
import { SHOP_REPOSITORY } from "./repositoryReaderTestFixtures"
import { restartInspection } from "./restartInspection"
import { readTestMap } from "./sourceReadTestFixtures"
import { stopTopicInspection } from "./stopInspection"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"a lost restart reply keeps the hold until Temporal confirms failure",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			// Restart a funded Inspection under its original workflow id.
			const { inspectionId, billedUserId } = checkpointOptions.charge
			const restartInput = {
				inspectionId,
				billedUserId,
				inspectionKind: "performance" as const,
				stage: "finding" as const,
				cost: "0",
				findingBudgetCents: 750,
			}
			await db
				.update(inspections)
				.set({ stage: "finding", findingBudgetCents: 750 })
				.where(eq(inspections.id, inspectionId))
			const availableBudget = spyOn(reservations, "loadUnreservedBudgetCents").mockResolvedValue(4000)
			spyOn(reservations, "reserveWholeUserSpend").mockResolvedValue("reserved")
			const releaseHold = spyOn(reservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
			// Confirm acceptance even when the start response never arrived.
			const lostReply = new Error("lost reply")
			spyOn(temporal, "startWorkflowOnce").mockRejectedValue(lostReply)
			const workflowStatus = spyOn(temporal, "readWorkflowStatus").mockResolvedValue("RUNNING")
			const transportFailure = spyOn(temporal, "isTemporalTransportFailure").mockReturnValue(true)
			expect(await restartInspection(restartInput)).toBe("restarted")
			expect(releaseHold).not.toHaveBeenCalled()
			// Leave missing and unreadable states to the next sweep after a transport error.
			workflowStatus.mockResolvedValue(null)
			await expect(restartInspection(restartInput)).rejects.toThrow()
			workflowStatus.mockRejectedValueOnce(new Error("status unavailable"))
			await expect(restartInspection(restartInput)).rejects.toThrow()
			expect(releaseHold).not.toHaveBeenCalled()
			// Release once when the server definitively rejected the start.
			availableBudget.mockResolvedValue(3000)
			transportFailure.mockReturnValue(false)
			await expect(restartInspection(restartInput)).rejects.toThrow("lost reply")
			expect(releaseHold).toHaveBeenCalledTimes(1)
			// Keep the original signed ceiling for a later successful reservation.
			const [rejectedRestart] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(rejectedRestart?.findingBudgetCents).toBe(750)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"Stop releases an admitted empty run when the workflow vanished before pinning",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			// A successful reservation can precede both the commit and the first checkpoint.
			const { inspectionId } = checkpointOptions.charge
			const inspectionFilter = eq(inspections.id, inspectionId)
			await db
				.update(inspections)
				.set({ stage: "pinning", progressRevision: null, commitSha: null, findingBudgetCents: 750 })
				.where(inspectionFilter)
			spyOn(temporal, "getClient").mockRejectedValue(new WorkflowNotFoundError("missing", inspectionId, undefined))
			const releaseHold = spyOn(reservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
			// This is the only no-report outcome, before any paid or reportable work.
			expect(await stopTopicInspection(checkpointOptions.topicId)).toEqual({ status: "stopped" })
			const [stoppedInspection] = await db.select().from(inspections).where(inspectionFilter)
			expect(stoppedInspection).toMatchObject({ status: "failed", failureReason: "stopped" })
			expect(releaseHold).toHaveBeenCalledTimes(1)
			// reject a delayed dispatcher before any repository or model work starts
			await expect(pinInspectionCommit({ inspectionId })).rejects.toThrow("no Inspection Repository to pin")
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"Stop publishes immediately when Temporal confirms a missing workflow",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			// Simulate a lost workflow with a pinned commit and no unsettled requests.
			const { inspectionId } = checkpointOptions.charge
			await db
				.update(inspections)
				.set({ stage: "finding", findingBudgetCents: 750 })
				.where(eq(inspections.id, inspectionId))
			// Simulate the definitive missing-workflow response separately from a transport outage.
			const missingWorkflow = new WorkflowNotFoundError("missing", inspectionId, undefined)
			spyOn(temporal, "getClient").mockRejectedValue(missingWorkflow)
			const recovery = spyOn(temporal, "startWorkflowOnce").mockResolvedValue(undefined)
			spyOn(reservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
			expect(await stopTopicInspection(checkpointOptions.topicId)).toEqual({ status: "stopped" })
			// Route the recording through the recovery child even though the parent is gone.
			expect(recovery).toHaveBeenCalledWith(
				expect.objectContaining({ args: [{ inspectionId, fromStoredReport: true }] }),
			)
			const [stoppedInspection] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(stoppedInspection?.status).toBe("succeeded")
			expect(stoppedInspection?.reportGaps).toContainEqual({ reason: "stopped" })
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"preview retains unread tree entries and prices only the requested Full read",
	async () => {
		await withInspectionFixture("performance", async ({ topicId, charge, commitSha }) => {
			// Pin a complete baseline that included a file the current snapshot cannot deliver.
			const previousFiles = new Map([
				["main.ts", "export const value=1"],
				["skipped.ts", " ".repeat(200)],
			])
			const readBaseline = {
				selection: inspectionSnapshot.toModulePathsHash(null, "performance"),
				map: readTestMap(previousFiles),
				commitSha,
				alias: "fixture",
				lastFullAt: new Date().toISOString(),
				policyKey: inspectionPolicyKey("performance"),
				rules: `${INSPECTION_READ_RULES}:performance-v2`,
				notes: [],
				architecture: EMPTY_ARCHITECTURE,
				commitCount: null,
			}
			await db
				.update(inspectionRepositories)
				.set({ readBaseline, inspectedCommitSha: commitSha })
				.where(eq(inspectionRepositories.topicId, topicId))
			// Resolve the same pinned tree as the worker without going to GitHub.
			const repositoryReader = baselineReader(previousFiles, commitSha)
			// stub model identity and omit a path the pinned tree still lists
			spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue(repositoryReader)
			spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
			const currentFiles = new Map(previousFiles)
			currentFiles.delete("skipped.ts")
			const readSnapshot = spyOn(inspectionSnapshot, "readInspectionSnapshot").mockResolvedValue(currentFiles)
			// capture the planned work without using historical prices
			const loadInspectionEstimateCentsSpy = spyOn(estimates, "loadInspectionEstimateCents").mockResolvedValue(500)
			const readPreviewInput = { topicId, userId: charge.billedUserId, includeFullInspection: false }
			expect((await previewInspectionReadHere({ ...readPreviewInput, ownerFull: false }))?.quote).toMatchObject({
				mode: "incremental",
				changedBytes: 0,
			})
			// A Full quote must succeed even when an unused incremental lookup would fail.
			readSnapshot.mockResolvedValue(previousFiles)
			loadInspectionEstimateCentsSpy.mockClear()
			loadInspectionEstimateCentsSpy
				.mockResolvedValueOnce(500)
				.mockRejectedValueOnce(new Error("unexpected second estimate"))
			expect((await previewInspectionReadHere({ ...readPreviewInput, ownerFull: true }))?.quote).toMatchObject({
				mode: "full",
				estimateCents: 500,
			})
			expect(loadInspectionEstimateCentsSpy).toHaveBeenCalledTimes(1)
			// verify the one estimate includes every file in the broad Performance subjects
			const fullBytes = [...previousFiles.values()].reduce((sum, fileText) => sum + Buffer.byteLength(fileText), 0)
			expect(loadInspectionEstimateCentsSpy.mock.calls[0]?.[2]).toMatchObject({
				mode: "full",
				bytes: fullBytes,
				scopeBytes: { hotPathIo: fullBytes, memoryAndAllocation: fullBytes },
			})

			// an incremental quote counts only the bytes of the files that the read selects
			const changedText = "export const value=2\nexport const name='é'"
			readSnapshot.mockResolvedValue(new Map([...previousFiles, ["main.ts", changedText]]))
			loadInspectionEstimateCentsSpy.mockReset()
			loadInspectionEstimateCentsSpy.mockResolvedValue(500)
			expect((await previewInspectionReadHere({ ...readPreviewInput, ownerFull: false }))?.quote).toMatchObject({
				mode: "incremental",
			})
			const changedBytes = Buffer.byteLength(changedText)
			expect(loadInspectionEstimateCentsSpy.mock.calls.at(-1)?.[2]).toMatchObject({
				mode: "incremental",
				bytes: changedBytes,
				scopeBytes: { hotPathIo: changedBytes, memoryAndAllocation: changedBytes },
			})
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a person's preview and a large selection are estimated on the inspections worker",
	async () => {
		await withInspectionFixture("performance", async ({ topicId, charge, commitSha }) => {
			// measure a selection of 60 MB from the tree
			const repositoryFiles = new Map([["main.ts", "export const value=1"]])
			spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue(baselineReader(repositoryFiles, commitSha))
			const largeMeasure = { inspectableBytes: 60_000_000 } as repositoryMeasure.RepositoryMeasure
			const measureSelection = spyOn(repositoryMeasure, "measureRepository").mockResolvedValue(largeMeasure)
			const readSnapshot = spyOn(inspectionSnapshot, "readInspectionSnapshot").mockResolvedValue(repositoryFiles)

			// the preview returns the worker's quote. this process reads no file
			spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
			const workerQuotes = { quote: { topicId, mode: "full", estimateCents: 900 } } as InspectionQuotes
			const runOnWorker = spyOn(temporal, "runInspectionReadPreviewWorkflow").mockResolvedValue(workerQuotes)
			const previewInput = {
				topicId,
				userId: charge.billedUserId,
				ownerFull: false,
				includeFullInspection: true,
				isSmallSelection: true,
			}
			expect(await previewInspectionRead(topicId, charge.billedUserId, { ownerFull: false })).toBe(workerQuotes.quote)
			const previewKey = runOnWorker.mock.calls[0]?.[0].previewKey
			expect(previewKey).toMatch(/^[0-9a-f]{64}$/)
			expect(runOnWorker).toHaveBeenCalledWith({ ...previewInput, previewKey, draft: undefined }, 4_000)
			expect(readSnapshot).not.toHaveBeenCalled()

			// a scheduled preview has no request waiting and waits for the whole preview
			await previewInspectionRead(topicId, null, { ownerFull: false })
			const scheduledInput = {
				...previewInput,
				previewKey,
				draft: undefined,
				userId: null,
				includeFullInspection: false,
				isSmallSelection: false,
			}
			expect(runOnWorker).toHaveBeenLastCalledWith(scheduledInput, 300_000)

			// the worker reads the selection itself without measuring the selection or starting another worker preview
			spyOn(estimates, "loadInspectionEstimateCents").mockResolvedValue(500)
			expect(await previewInspectionReadHere({ ...previewInput, previewKey })).toMatchObject({
				quote: { mode: "full", estimateCents: 500 },
			})
			expect(readSnapshot).toHaveBeenCalledTimes(1)
			expect(measureSelection).toHaveBeenCalledTimes(1)
			expect(runOnWorker).toHaveBeenCalledTimes(2)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"only newly eligible paths already present at the baseline receive the policy exemption",
	async () => {
		await withInspectionFixture("security", async ({ topicId, commitSha }) => {
			// start from a pre-policy map with a compatible complete read
			const previousFiles = new Map([["main.ts", "export const value=1"]])
			const readBaseline = {
				selection: inspectionSnapshot.toModulePathsHash(null, "security"),
				map: readTestMap(previousFiles),
				commitSha,
				alias: "fixture",
				lastFullAt: new Date().toISOString(),
				rules: INSPECTION_READ_RULES,
				notes: [],
				architecture: EMPTY_ARCHITECTURE,
				commitCount: null,
			}
			await db
				.update(inspectionRepositories)
				.set({ readBaseline, inspectedCommitSha: commitSha })
				.where(eq(inspectionRepositories.topicId, topicId))
			// add an environment template to the selection at a later commit
			const templatePath = ".env.example"
			const templateText = "flag=true\n".repeat(45)
			const snapshotFiles = new Map(previousFiles).set(templatePath, templateText)
			let templateWasPresent = false
			const reader: RepositoryReader = {
				...baselineReader(previousFiles, commitSha),
				compareCommits: async () => ({ isAncestor: true, commitCount: 1 }),
				listTree: async (_, requestedCommit) => {
					expect(requestedCommit).toBe(commitSha)
					return templateWasPresent ? [{ path: templatePath, size: templateText.length }] : []
				},
			}
			// charge real additions against the ordinary change threshold
			spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
			const readInput = {
				reader,
				repository: SHOP_REPOSITORY,
				inspectionKind: "security",
				snapshotFiles,
				inspectionPayer: "platform",
				ownerFull: false,
				modulePaths: null,
				commitSha: "b".repeat(40),
				topicId,
			} as const
			const newFile = await planInspectionRead(readInput)
			expect(newFile.decision).toMatchObject({ mode: "full", changedBytes: templateText.length, reasons: ["change"] })
			// reuse the old selection if only the policy made this path eligible
			templateWasPresent = true
			const newPolicy = await planInspectionRead(readInput)
			expect(newPolicy.decision).toMatchObject({ mode: "incremental", changedBytes: 0, paths: [templatePath] })
			// avoid a historical lookup for the same commit and count unconfirmed additions on a later one
			const unavailableTree = spyOn(reader, "listTree").mockRejectedValue(new Error("historical tree unavailable"))
			const sameCommit = await planInspectionRead({ ...readInput, commitSha })
			expect(sameCommit.decision).toMatchObject({ mode: "incremental", changedBytes: 0, paths: [templatePath] })
			expect(unavailableTree).not.toHaveBeenCalled()
			const uncertainAddition = await planInspectionRead(readInput)
			expect(uncertainAddition.decision).toMatchObject({ mode: "full", changedBytes: templateText.length })
			expect(unavailableTree).toHaveBeenCalledTimes(1)
		})
	},
)

function baselineReader(baselineFiles: Map<string, string>, commitSha: string): RepositoryReader {
	return {
		readRepository: async () => SHOP_REPOSITORY,
		readCommitSubject: async () => null,
		readReleases: async () => [],
		readFiles: async () => baselineFiles,
		readArchive: async () => {
			throw new Error("Unexpected archive fetch")
		},
		readRepositoryById: async () => SHOP_REPOSITORY,
		readDefaultBranchCommit: async () => commitSha,
		listTree: async () => [...baselineFiles].map(([path, sourceText]) => ({ path, size: sourceText.length })),
	}
}
