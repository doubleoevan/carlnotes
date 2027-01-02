import { expect, spyOn, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { type InspectionGap, inspectionGapLabels } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import * as store from "@carlnotes/db/store"
import * as reservations from "@carlnotes/models/spendReservations"
import * as analytics from "@carlnotes/server/analytics"
import * as monitoring from "@carlnotes/server/monitoring"
import { eq } from "drizzle-orm"
import { compareInspectionFindings } from "./compareInspectionFindings"
import { failInspection } from "./dispatchInspection"
import { createStoredCheckpointStore, type StoredCheckpointOptions } from "./inspectionCheckpoint"
import { saveInspectionCommitPages } from "./inspectionCommitPages"
import { commitInspectionProgress, recordInspectionGap } from "./inspectionProgress"
import {
	notifyInspectionEnding,
	publishRecoveredInspection,
	recoverInterruptedInspection,
	releaseReportEmail,
} from "./inspectionPublication"
import type { InspectionReadEvidence } from "./inspectionReadHistory"
import { isIsolatedInspectionDatabase, toInspectionCheckpointFixture } from "./inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests, withInspectionFixture } from "./inspectionRecoveryTestFixtures"
import { readReportChapters } from "./inspectionReportChapters"
import * as stages from "./inspectionStages"
import { loadPinnedInspection } from "./pinnedInspection"
import { pinnedPackageChangeRead } from "./pinnedPackageChangeRead"
import * as mail from "./sendInspectionEmail"
import { readTestMap, toTestReadEvidence } from "./sourceReadTestFixtures"

setUpInspectionRecoveryTests()

const recoveryCases = {
	size: false,
	reader: true,
	static: true,
	context: true,
	subject: true,
	architecture: true,
	recheck: true,
	earlierRecheck: true,
	comparison: true,
	baseline: true,
	outage: true,
	provider: true,
	stopped: false,
	error: true,
	budget: false,
	package: true,
	guidance: true,
} satisfies Record<InspectionGap["reason"], boolean>
// the reasons that leave a stored read whole: a check that follows it, and the provider that failed during the checks
const followUpReasons: InspectionGap["reason"][] = [
	"recheck",
	"earlierRecheck",
	"guidance",
	"package",
	"outage",
	"provider",
]

for (const kind of inspectionKinds) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`${kind} keeps accepted work and reports exactly one primary reason across nested failures`,
		async () => {
			// require each new gap to define its alerting and publication behavior.
			expect(Object.keys(recoveryCases).sort()).toEqual(Object.keys(inspectionGapLabels).sort())
			const capture = spyOn(monitoring, "captureInspectionEnding").mockImplementation(() => {})
			const readEvidence = toTestReadEvidence(readTestMap(new Map([["src/work1.ts", "load()"]])), "fixture")
			for (const reason of Object.keys(recoveryCases) as InspectionGap["reason"][]) {
				capture.mockClear()
				await withInspectionFixture(kind, async (options) => {
					const {
						topicId,
						charge: { inspectionId },
					} = options
					const checkpoint = toInspectionCheckpointFixture(kind, 1)
					await commitInspectionProgress({ options, previous: 0, checkpoint, dollars: 0 })
					await db.update(inspections).set({ readEvidence }).where(eq(inspections.id, inspectionId))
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
					expect(inspectionRow?.reportCard).toMatchObject({ isPartial: true, coverageLabel: expect.any(String) })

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

					// keep the read and make it the baseline only if nothing but its checks can be missing.
					expect(inspectionRow?.readReasons).toContain("incomplete")
					await expectStoredRead(options, followUpReasons.includes(reason) ? readEvidence : null)
				})
			}
		},
		60000,
	)
}

// expect the same read on the Inspection and as the Topic's baseline, with its commit, or none on both
async function expectStoredRead(
	{ topicId, commitSha, charge: { inspectionId } }: StoredCheckpointOptions,
	readEvidence: InspectionReadEvidence | null,
): Promise<void> {
	const [storedRead] = await db
		.select({
			readEvidence: inspections.readEvidence,
			readBaseline: inspectionRepositories.readBaseline,
			inspectedCommitSha: inspectionRepositories.inspectedCommitSha,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, topicId))
		.where(eq(inspections.id, inspectionId))
	expect(storedRead).toEqual({
		readEvidence,
		readBaseline: readEvidence,
		inspectedCommitSha: readEvidence && commitSha,
	})
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"an interim report is readable on the same row while it waits for the final cursor",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			const {
				topicId,
				charge: { inspectionId },
			} = options
			const checkpoint = toInspectionCheckpointFixture("performance", 1)
			checkpoint.pass.ending = null
			await commitInspectionProgress({ options, previous: 0, checkpoint, dollars: 1 })
			// Leave the active cursor and email untouched while publishing one accepted issue.
			expect(
				await publishRecoveredInspection({
					inspectionId,
					interim: true,
					withoutComparison: true,
					gaps: [{ reason: "provider" }],
				}),
			).toBe("published")
			const [interim] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(interim?.status).toBe("running")
			expect(interim?.findingsWrittenAt).toBeNull()
			expect(interim?.reportCard).toMatchObject({ score: null, issueCount: 1, isPartial: true })
			// Complete the same cursor with the same fingerprint and avoid a second charge.
			checkpoint.pass.ending = { status: "finished", riskPlaces: [] }
			await commitInspectionProgress({ options, previous: 1, checkpoint, dollars: 0 })
			expect(await publishRecoveredInspection({ inspectionId })).toBe("published")
			const [final] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(final?.status).toBe("succeeded")
			expect(final?.reportCard?.score).toBeNumber()
			expect(Number(final?.cost)).toBe(1)
			// Keep a single stored report across both publications.
			expect(await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, topicId))).toHaveLength(1)
		})
	},
)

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
					expect(Boolean(inspectionRow?.reportCard)).toBe(mode !== "empty")
					if (spending) {
						expect(inspectionRow?.reportCard?.score).toBeNull()
					}
					// Observe only one terminal error for a partial or empty read.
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

test.skipIf(!isIsolatedInspectionDatabase)("a report saves 3,200 new findings", async () => {
	await withInspectionFixture("quality", async (options) => {
		const {
			topicId,
			charge: { inspectionId },
		} = options
		// report one finding in each file, more than one statement can hold
		const checkpoint = toInspectionCheckpointFixture("quality", 1)
		checkpoint.pass.findings = Array.from({ length: 3200 }, (_, i) =>
			toInspectionCheckpointFixture("quality", i).pass.findings.slice(0, 1),
		).flat()
		checkpoint.pass.ending = { status: "finished", riskPlaces: [] }
		await commitInspectionProgress({ options, previous: 0, checkpoint, dollars: 1 })
		// expect every finding on the Topic and in the report card
		expect(await publishRecoveredInspection({ inspectionId })).toBe("published")
		expect(await db.$count(inspectionFindings, eq(inspectionFindings.topicId, topicId))).toBe(3200)
		const [published] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
		expect(published?.reportCard?.issueCount).toBe(3200)
		// Check the 30 chapter limit and count the omitted Inspection Findings.
		const chapters = await readReportChapters(inspectionId)
		expect(chapters).toHaveLength(30)
		expect(chapters?.[0]?.omittedFindingCount).toBe(3170)
	})
})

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
			expect(published?.reportCard).toMatchObject({ isPartial: true, coverageLabel: expect.any(String) })
			// A delayed activity must not replace the published evidence.
			await packages.save([], false, {}, [])
			const [inspectionAfterRecovery] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(inspectionAfterRecovery?.inspectionPackageChanges?.incomplete).toBe(true)
		})
	},
)
