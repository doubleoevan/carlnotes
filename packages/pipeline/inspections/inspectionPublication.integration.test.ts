import { expect, spyOn, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { type InspectionGap, inspectionGapLabels } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import * as store from "@carlnotes/db/store"
import * as reservations from "@carlnotes/models/spendReservations"
import * as analytics from "@carlnotes/server/analytics"
import * as monitoring from "@carlnotes/server/monitoring"
import { eq } from "drizzle-orm"
import * as episodes from "../podcast/publishPodcastEpisode"
import { compareInspectionFindings } from "./compareInspectionFindings"
import { failInspection } from "./dispatchInspection"
import { createStoredCheckpointStore, type StoredCheckpointOptions } from "./inspectionCheckpoint"
import { saveInspectionCommitPages } from "./inspectionCommitPages"
import { commitInspectionProgress, recordInspectionGap } from "./inspectionProgress"
import {
	maintainInspectionReports,
	notifyInspectionEnding,
	publishRecoveredInspection,
	recoverInterruptedInspection,
	releaseReportEmail,
} from "./inspectionPublication"
import {
	INSPECTION_FIXTURE_COMMIT_SHA,
	isIsolatedInspectionDatabase,
	toInspectionCheckpointFixture,
} from "./inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests, withInspectionFixture } from "./inspectionRecoveryTestFixtures"
import * as stages from "./inspectionStages"
import { loadPinnedInspection } from "./pinnedInspection"
import { pinnedPackageChangeRead } from "./pinnedPackageChangeRead"
import * as mail from "./sendInspectionEmail"

setUpInspectionRecoveryTests()

const recoveryCases = {
	size: false,
	reader: true,
	static: true,
	context: true,
	subject: true,
	architecture: true,
	recheck: true,
	comparison: true,
	outage: true,
	provider: true,
	stopped: false,
	error: true,
	budget: false,
	package: true,
	guidance: true,
} satisfies Record<InspectionGap["reason"], boolean>

for (const kind of inspectionKinds) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`${kind} keeps accepted work and reports exactly one primary reason across nested failures`,
		async () => {
			// require each new gap to define its alerting and publication behavior.
			expect(Object.keys(recoveryCases).sort()).toEqual(Object.keys(inspectionGapLabels).sort())
			const capture = spyOn(monitoring, "captureInspectionEnding").mockImplementation(() => {})
			for (const reason of Object.keys(recoveryCases) as InspectionGap["reason"][]) {
				capture.mockClear()
				await withInspectionFixture(kind, async (options) => {
					const {
						topicId,
						charge: { inspectionId },
					} = options
					const checkpoint = toInspectionCheckpointFixture(kind, 1)
					await commitInspectionProgress({ options, previous: 0, checkpoint, dollars: 0 })
					await recordInspectionGap(inspectionId, { reason })
					await recordInspectionGap(inspectionId, { reason })
					// race a stale failure against a verified zero-spend report.
					await failInspection({ inspectionId, topicId, failureReason: "error" })
					const publish = (): ReturnType<typeof publishRecoveredInspection> =>
						publishRecoveredInspection({ inspectionId, gaps: [{ reason }], withoutComparison: reason === "comparison" })
					expect(await publish()).toBe("published")
					expect(await publish()).toBe("published")
					// verify the terminal state after both publication attempts.
					const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
					expect(inspectionRow?.status).toBe("succeeded")
					expect(inspectionRow?.reportGaps).toEqual([{ reason }])
					expect(inspectionRow?.reportCard).toBeNull()

					// keep the single fingerprint and suppress alerts for expected limits.
					if (reason === "comparison") {
						expect(inspectionRow?.findingCounts).toBeNull()
					}
					expect(
						await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, topicId)),
					).toHaveLength(1)
					await Promise.all([notifyInspectionEnding(inspectionId), notifyInspectionEnding(inspectionId)])
					expect(capture).toHaveBeenCalledTimes(recoveryCases[reason] ? 1 : 0)
					if (recoveryCases[reason]) {
						expect(capture).toHaveBeenCalledWith({ kind, reason, dollars: 0 })
					}
				})
			}
		},
		60000,
	)
}

for (const payer of ["platform", "customer"] as const) {
	for (const mode of ["empty", "clean", "spent"] as const) {
		test.skipIf(!isIsolatedInspectionDatabase)(
			`${payer} ${mode} with zero issues distinguishes an empty failure from a report`,
			async () => {
				const capture = spyOn(monitoring, "captureInspectionEnding").mockImplementation(() => {})
				await withInspectionFixture("performance", async (options) => {
					const {
						topicId,
						charge: { inspectionId },
					} = options
					await prepareOutcome(options, payer, mode)
					const spending = mode === "spent"
					// reject stale failure once either ledger has spend.
					if (spending) {
						await failInspection({ inspectionId, topicId, failureReason: "error" })
					}
					const publicationResult = await publishRecoveredInspection({
						inspectionId,
						gaps: spending ? [{ reason: "error" }] : [],
					})
					expect(publicationResult).toBe(({ empty: "empty", clean: "published", spent: "published" } as const)[mode])
					// end only the empty read as failed.
					if (mode === "empty") {
						await failInspection({ inspectionId, topicId, failureReason: "error" })
					}
					await notifyInspectionEnding(inspectionId)

					// confirm terminal status, grade availability and exact terminal dollars.
					const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
					expect(inspectionRow?.status).toBe(
						({ empty: "failed", clean: "succeeded", spent: "succeeded" } as const)[mode],
					)
					expect(Boolean(inspectionRow?.reportCard)).toBe(mode === "clean")
					expect(capture).toHaveBeenCalledTimes(mode === "clean" ? 0 : 1)
					if (mode !== "clean") {
						expect(capture).toHaveBeenCalledWith({ reason: "error", kind: "performance", dollars: spending ? 0.92 : 0 })
					}
				})
			},
			15000,
		)
	}
}

async function prepareOutcome(
	options: StoredCheckpointOptions,
	payer: "platform" | "customer",
	mode: "spent" | "clean" | "empty",
): Promise<void> {
	const inspectionId = options.charge.inspectionId
	const spending = mode === "spent"
	await db
		.update(inspections)
		.set({
			inspectionPayer: payer,
			customerModelCents: spending && payer === "customer" ? 92 : 0,
			cost: spending && payer === "platform" ? "0.92" : "0",
		})
		.where(eq(inspections.id, inspectionId))
	if (mode === "clean") {
		// finish a real evaluation with no issues.
		const checkpoint = toInspectionCheckpointFixture("performance", 0)
		checkpoint.pass.findings = []
		checkpoint.pass.ending = { status: "finished", riskPlaces: [] }
		await saveInspectionCommitPages(await loadPinnedInspection(inspectionId), {
			snapshotFiles: new Map([["index.ts", "ok"]]),
			treeEntries: [{ path: "index.ts", size: 2 }],
		})
		await commitInspectionProgress({ options, previous: 0, checkpoint, dollars: 0 })
	}
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"a stopped read publishes once and tracks stop and success as separate outcomes",
	async () => {
		const events = spyOn(analytics, "trackBotEvent").mockImplementation(() => {})
		await withInspectionFixture("quality", async (options) => {
			// publish after a paid step and repeat the finalization.
			const inspectionId = options.charge.inspectionId
			await commitInspectionProgress({
				options,
				previous: 0,
				checkpoint: toInspectionCheckpointFixture("quality", 1),
				dollars: 1,
			})
			for (let attempt = 0; attempt < 2; attempt++) {
				await publishRecoveredInspection({ inspectionId, gaps: [{ reason: "stopped" }], withoutComparison: true })
			}
			expect(events.mock.calls.map(([event]) => event)).toEqual(["inspection_stopped", "inspection_succeeded"])
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a lost commit reply and a crash after two paid steps with no working uploads recover every accepted issue",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// repeat the exact transaction callback after the first commit, as a connection failure would.
			const {
				topicId,
				charge: { inspectionId },
			} = options
			const transact = db.transaction.bind(db)
			const retry = spyOn(db, "transaction").mockImplementationOnce(async (run, config) => {
				await transact(run, config)
				return transact(run, config)
			})
			// queue duplicate fingerprints while object storage stays unavailable.
			const first = toInspectionCheckpointFixture("performance", 1)
			first.pass.findings.push(...toInspectionCheckpointFixture("performance", 2).pass.findings)
			const uploads = spyOn(store, "uploadAttachment").mockRejectedValue(new Error("upload unavailable"))

			// accept two distinct findings and duplicate reports on a single paid turn.
			const writer = createStoredCheckpointStore({ ...options, heartbeat: () => {} })
			await writer.write(first, 1)
			expect(retry).toHaveBeenCalledTimes(1)
			retry.mockRestore()
			const next = toInspectionCheckpointFixture("performance", 3)
			next.pass.step = 2
			next.pass.spentDollars = 2
			await writer.write(next, 1)

			// Lose both the process state and all uploads including the final flush.
			await writer.flush?.()
			expect(uploads).toHaveBeenCalled()
			spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("lost"))
			const resumed = createStoredCheckpointStore({ ...options, progressRevision: 2, heartbeat: () => {} })
			const progress = await resumed.read()
			expect(progress?.pass.step).toBe(2)
			expect(progress?.pass.findings).toHaveLength(3)

			// publish the durable findings without invoking the model or rewriting a paid step.
			expect(
				await publishRecoveredInspection({ inspectionId, gaps: [{ reason: "error" }], withoutComparison: true }),
			).toBe("published")
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(2)
			expect(inspectionRow?.progressRevision).toBe(2)
			expect(await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, topicId))).toHaveLength(3)
		})
	},
	30000,
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a stale reaper cannot end live recording or release the winning workflow's email",
	async () => {
		await withInspectionFixture("quality", async (options) => {
			// publish the report before a stale sweep reaches this row.
			const inspectionId = options.charge.inspectionId
			await commitInspectionProgress({
				options,
				previous: 0,
				checkpoint: toInspectionCheckpointFixture("quality", 1),
				dollars: 1,
			})
			await publishRecoveredInspection({ inspectionId, withoutComparison: true })
			const finish = spyOn(stages, "writeInspectionStage").mockResolvedValue(undefined)
			const send = spyOn(mail, "sendInspectionEmail").mockResolvedValue(1)
			// check that the reaper leaves delivery and recording to the winner.
			expect(await recoverInterruptedInspection(inspectionId, "error", true)).toBe(true)
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(inspectionRow?.emailState).toBe("waiting")
			expect(finish).not.toHaveBeenCalled()
			expect(send).not.toHaveBeenCalled()
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)("an acknowledged delivery is never dispatched again", async () => {
	await withInspectionFixture("quality", async (options) => {
		const inspectionId = options.charge.inspectionId
		await commitInspectionProgress({
			options,
			previous: 0,
			checkpoint: toInspectionCheckpointFixture("quality", 1),
			dollars: 1,
		})
		await publishRecoveredInspection({ inspectionId, withoutComparison: true })
		// replay the activity after a successful email acknowledgement.
		const send = spyOn(mail, "sendInspectionEmail").mockResolvedValue(1)
		await releaseReportEmail(inspectionId)
		await releaseReportEmail(inspectionId)
		expect(send).toHaveBeenCalledTimes(1)
	})
})

for (const status of ["finished", "covered"] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(`a late failure cannot discard a free ${status} read`, async () => {
		await withInspectionFixture("quality", async (options) => {
			// complete work with no findings or model charges.
			const inspectionId = options.charge.inspectionId
			const progress = toInspectionCheckpointFixture("quality", 1)
			progress.pass.findings = []
			progress.pass.spentDollars = 0
			// exercise both a completed pass and evidence from a single file.
			if (status === "finished") {
				progress.pass.ending = { status: "finished", riskPlaces: [] }
			} else {
				progress.pass.coveredPaths = ["src/work1.ts"]
			}
			// fail the row after the durable write and recover its report.
			await commitInspectionProgress({ options, previous: 0, checkpoint: progress, dollars: 0 })
			const release = spyOn(reservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
			await stages.endFailedInspection({ inspectionId, failureReason: "stopped" })
			expect(release).not.toHaveBeenCalled()
			expect(await publishRecoveredInspection({ inspectionId, withoutComparison: true })).toBe("published")
		})
	})
}

test.skipIf(!isIsolatedInspectionDatabase)("a superseded stop cannot leave a gap on the winning revision", async () => {
	await withInspectionFixture("performance", async (options) => {
		// Let the worker advance after the stop loaded the previous cursor.
		const inspectionId = options.charge.inspectionId
		await commitInspectionProgress({
			options,
			previous: 0,
			checkpoint: toInspectionCheckpointFixture("performance", 1),
			dollars: 1,
		})
		const transact = db.transaction.bind(db)
		spyOn(db, "transaction").mockImplementationOnce(async (run, config) => {
			await commitInspectionProgress({
				options,
				previous: 1,
				checkpoint: toInspectionCheckpointFixture("performance", 2),
				dollars: 1,
			})
			return transact(run, config)
		})
		// require the losing writer to leave no stop reason behind.
		await expect(recoverInterruptedInspection(inspectionId, "stopped")).rejects.toThrow("superseded")
		const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
		expect(inspectionRow?.reportGaps).toBeNull()
		expect(inspectionRow?.status).toBe("running")
	})
})

test.skipIf(!isIsolatedInspectionDatabase)(
	"reaper does not steal a recording when a paused workflow already chose report-only mail",
	async () => {
		await withInspectionFixture("quality", async (options) => {
			const inspectionId = options.charge.inspectionId
			await commitInspectionProgress({
				options,
				previous: 0,
				checkpoint: toInspectionCheckpointFixture("quality", 1),
				dollars: 1,
			})
			await publishRecoveredInspection({ inspectionId, withoutComparison: true })
			await db.update(inspections).set({ emailState: "report" }).where(eq(inspections.id, inspectionId))
			// simulate a stale sweep in the middle of sending the waiting report.
			const finish = spyOn(stages, "writeInspectionStage").mockResolvedValue(undefined)
			spyOn(mail, "sendInspectionEmail").mockResolvedValue(1)
			await recoverInterruptedInspection(inspectionId, "error", true)
			expect(finish).not.toHaveBeenCalled()
		})
	},
)

for (const stage of ["done", "recording"] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`unreachable email recipients cannot starve the next batch of published reports during ${stage}`,
		async () => {
			await withInspectionFixture("performance", async ({ charge: { ownerId, inspectionId }, topicId }) => {
				// queue more deliveries than one maintenance page
				const deliveryIds = Array.from({ length: 101 }, () => crypto.randomUUID())
				await db.insert(inspections).values(
					deliveryIds.map((id, index) => ({
						id,
						topicId,
						ownerId,
						inspectionKind: "performance" as const,
						githubOwner: "sample",
						repositoryVisibility: "public" as const,
						commitSha: INSPECTION_FIXTURE_COMMIT_SHA,
						trigger: "manual" as const,
						status: "succeeded" as const,
						stage,
						emailState: "report" as const,
						updatedAt: new Date(Date.now() - 1000 + index),
					})),
				)
				const attempted = new Set<string>()
				spyOn(mail, "sendInspectionEmail").mockImplementation(async (id) => {
					attempted.add(id)
					throw new Error("provider unavailable")
				})
				// check fair delivery across sweeps even if the first hundred all fail
				spyOn(monitoring, "reportError").mockImplementation(() => {})
				await maintainInspectionReports(new AbortController().signal)
				await maintainInspectionReports(new AbortController().signal)
				expect(attempted.size).toBe(101)
				expect(attempted.has(inspectionId)).toBe(false)
			})
		},
		30000,
	)
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"retrying a committed final stage releases its hold without closing the stage again",
	async () => {
		await withInspectionFixture("quality", async ({ charge }) => {
			// put the row immediately after the commit that lost its response
			const { inspectionId, reservedCents, ownerId } = charge
			const release = spyOn(reservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
			await db
				.update(inspections)
				.set({ stage: "done", status: "succeeded", stageDurationsMs: { recording: 32 } })
				.where(eq(inspections.id, inspectionId))
			await stages.writeInspectionStage({ inspectionId, reservedCents, stage: "done", isDurable: true })
			expect(release).toHaveBeenCalledWith(expect.objectContaining({ userId: ownerId }))
			// preserve the recorded duration on a replayed update
			const [inspection] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(inspection?.stageDurationsMs).toEqual({ recording: 32 })
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a recording renewed after selection survives a stale media sweep",
	async () => {
		await withInspectionFixture("quality", async ({ charge: { inspectionId } }) => {
			// Move recording forward between the sweep's read and its conditional update.
			const release = spyOn(reservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
			const staleBefore = new Date(Date.now() - 60000)
			await db
				.update(inspections)
				.set({ status: "succeeded", stage: "rendering", updatedAt: new Date() })
				.where(eq(inspections.id, inspectionId))
			await stages.endFailedInspection({ inspectionId, failureReason: "reaped", staleBefore })
			// Keep the new stage and its reservation together.
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(inspectionRow?.stage).toBe("rendering")
			expect(release).not.toHaveBeenCalled()
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a stale media close resumes after the reservation release fails",
	async () => {
		await withInspectionFixture("quality", async ({ topicId, charge: { inspectionId, ownerId } }) => {
			// Start from a published report whose media deadline passed after email delivery.
			const podcastEpisodeId = crypto.randomUUID()
			await db
				.update(inspections)
				.set({ status: "succeeded", stage: "recording", emailState: "sent", updatedAt: new Date(0) })
				.where(eq(inspections.id, inspectionId))
			await db
				.insert(podcastEpisodes)
				.values({ id: podcastEpisodeId, inspectionId, ownerId, topicId, kind: "inspection" })
			// fail the external release after the stage commits
			const release = spyOn(reservations, "releaseUserSpendReservation")
				.mockRejectedValueOnce(new Error("invalid reservation"))
				.mockResolvedValue(undefined)
			const close = spyOn(episodes, "failPodcastEpisode").mockResolvedValue(undefined)
			spyOn(monitoring, "reportError").mockImplementation(() => {})
			// The first sweep commits the stage, then loses the reservation release.
			await maintainInspectionReports(new AbortController().signal)
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(inspectionRow?.stage).toBe("done")
			expect(close).not.toHaveBeenCalled()
			// Resume cleanup exactly once even though the Inspection no longer looks stale.
			await maintainInspectionReports(new AbortController().signal)
			await maintainInspectionReports(new AbortController().signal)
			expect(release).toHaveBeenCalledTimes(2)
			expect(close).toHaveBeenCalledTimes(1)
			expect(close).toHaveBeenCalledWith({ podcastEpisodeId, reason: "reaped" })
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"publication locks package coverage and rejects a late metadata writer",
	async () => {
		await withInspectionFixture("upgrades", async ({ charge: { inspectionId } }) => {
			// Finish reading metadata between the initial lookup and the publication lock.
			const pinned = await loadPinnedInspection(inspectionId)
			const snapshotFiles = new Map([
				["app.ts", "export const app = 1"],
				["package.json", "{}"],
			])
			const packages = await pinnedPackageChangeRead({ pinned, commit: { treeEntries: [], snapshotFiles } })
			const transact = db.transaction.bind(db)
			spyOn(db, "transaction").mockImplementationOnce(async (run, config) => {
				await packages.save([], true, {}, [])
				return transact(run, config)
			})
			// The later coverage check must keep the score unchanged.
			await compareInspectionFindings({
				inspectionId,
				isDurable: true,
				revision: 0,
				reports: [],
				snapshotFiles,
				treePaths: new Set(snapshotFiles.keys()),
				recheckResults: {},
			})
			const [published] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(published?.reportGaps).toContainEqual({ reason: "package" })
			expect(published?.reportCard).toBeNull()
			// A delayed activity must not replace the published evidence.
			await packages.save([], false, {}, [])
			const [inspectionAfterRecovery] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(inspectionAfterRecovery?.inspectionPackageChanges?.incomplete).toBe(true)
		})
	},
)
