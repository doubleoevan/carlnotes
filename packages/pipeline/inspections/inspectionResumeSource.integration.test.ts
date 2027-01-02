// a new Inspection after an interrupted one: it pins the interrupted one's commit, goes on from its saved findings at no
// cost of its own, and sends its first request. every other ending leaves the newest commit pinned
import { expect, spyOn, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { repeatableInspectionCallRoles } from "@carlnotes/contracts/inspectionModelCalls"
import { DAY_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { saveInspectionAttempt } from "@carlnotes/db/inspectionModelCalls"
import { monthlySpendDollars } from "@carlnotes/db/recordedSpend"
import { inspectionModelCalls, type inspections } from "@carlnotes/db/schema/inspections"
import { users } from "@carlnotes/db/schema/users"
import * as store from "@carlnotes/db/store"
import { eq } from "drizzle-orm"
import { createStoredCheckpointStore, type StoredCheckpointOptions } from "./inspectionCheckpoint"
import { toArchitectureAndCheckLimitCents } from "./inspectionCost"
import {
	INSPECTION_FIXTURE_COMMIT_SHA,
	isIsolatedInspectionDatabase,
	loadCommittedCents,
	loadInspectionRow,
	toInspectionCheckpointFixture,
	updateInspectionRow,
} from "./inspectionRecoveryFixtures"
import {
	NEWEST_COMMIT_SHA,
	pendingInspectionModelAttempt,
	pinOnMovedBranch,
	setUpInspectionRecoveryTests,
	startFullInspection,
	startOnMovedBranch,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"
import { findInterruptedInspection } from "./inspectionResumeSource"
import { inspectionPolicyKey } from "./inspectionScopes"
import { emptyInspectionTurnUsage } from "./inspectionSubjectUsage"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { changeTopicOwner, seedFixtureUser } from "./transferredInspectionTestFixtures"

setUpInspectionRecoveryTests()

// the result of a check that the interrupted Inspection made
const CHECK_RESULTS = { "stored-finding": { mechanismStatus: "present" as const, isCut: false } }

test.skipIf(!isIsolatedInspectionDatabase)(
	"a new Inspection finishes an interrupted one on its commit and pays only for its own requests",
	async () => {
		await withInterruptedInspection(async (options) => {
			// pin while the branch has a newer commit than the interrupted Inspection read
			const secondInspectionOptions = await startOnMovedBranch(options)
			expect(await pinOnMovedBranch(secondInspectionOptions)).toBe(INSPECTION_FIXTURE_COMMIT_SHA)
			const secondInspection = await loadInspectionRow(secondInspectionOptions.charge.inspectionId)
			expect(secondInspection.readReasons).toEqual(["owner"])

			// go on from the saved findings and checks, with nothing charged to the new Inspection and its own limit of $20
			await updateInspectionRow(secondInspectionOptions.charge.inspectionId, { findingBudgetCents: 2000 })
			const checkpoints = createStoredCheckpointStore(secondInspectionOptions)
			const checkpoint = await checkpoints.read()
			if (!checkpoint) {
				throw new Error("Missing saved findings")
			}
			expect(checkpoint).toMatchObject({
				pass: { step: 30, spentDollars: 0, subjectStartSpentDollars: 0, budgetDollars: 20 },
				architecture: { dollars: 0, sharedLimitDollars: 0 },
				rechecks: { spentDollars: 0, results: CHECK_RESULTS },
				guidanceDollars: 0,
			})

			// keep the findings, and a record of the $30 that they cost
			expect(checkpoint.pass.usage.inheritedDollars).toBe(30)
			expect(checkpoint.pass.findings.map((finding) => finding.filePath)).toContain("src/work30.ts")
			expect(await loadInspectionRow(secondInspectionOptions.charge.inspectionId)).toMatchObject({
				resumedFrom: options.charge.inspectionId,
				inheritedCents: 3000,
				cost: "0.000000",
			})

			// leave the whole reservation above the recording's $15 to the checks, although $30 were spent before
			const checkLimitOptions = { inspectionKind: "performance" as const, reservedCents: 3000, checkpoint }
			expect(toArchitectureAndCheckLimitCents(checkLimitOptions)).toBe(1500)

			// expect the same limit and counter after a restart of the worker, right after the takeover and after a $4 charge
			for (const spentDollars of [0, 4]) {
				if (spentDollars) {
					await checkpoints.write({ ...checkpoint, pass: { ...checkpoint.pass, step: 31, spentDollars } }, spentDollars)
				}
				// read the position as the next worker does
				const { progressRevision } = await loadInspectionRow(secondInspectionOptions.charge.inspectionId)
				const nextWorkerOptions = { ...secondInspectionOptions, progressRevision: progressRevision ?? 0 }
				const restoredCheckpoint = await createStoredCheckpointStore(nextWorkerOptions).read()
				expect(restoredCheckpoint?.pass).toMatchObject({ spentDollars, budgetDollars: 20 })
			}

			// let the new Inspection fail too. the third one inherits what both spent
			await checkpoints.flush?.()
			await updateInspectionRow(secondInspectionOptions.charge.inspectionId, {
				status: "failed",
				failureReason: "error",
			})
			const thirdInspectionOptions = await startOnMovedBranch(options)
			expect(await pinOnMovedBranch(thirdInspectionOptions)).toBe(INSPECTION_FIXTURE_COMMIT_SHA)
			expect((await createStoredCheckpointStore(thirdInspectionOptions).read())?.pass.step).toBe(31)
			expect(await loadInspectionRow(thirdInspectionOptions.charge.inspectionId)).toMatchObject({
				resumedFrom: secondInspectionOptions.charge.inspectionId,
				inheritedCents: 3400,
				cost: "0.000000",
			})
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a teammate finishes the owner's interrupted Inspection and pays only for the rest",
	async () => {
		await withInterruptedInspection(async (options) => {
			const teammateId = await seedFixtureUser()
			try {
				// start as the teammate, and go on from the owner's saved findings
				const ownerMonthlySpend = await monthlySpendDollars(options.charge.billedUserId)
				const teammateCharge = { ...options.charge, billedUserId: teammateId }
				const teammateInspectionOptions = await startOnMovedBranch({ ...options, charge: teammateCharge })
				expect(await pinOnMovedBranch(teammateInspectionOptions)).toBe(INSPECTION_FIXTURE_COMMIT_SHA)

				// expect the 30 saved steps, and nothing spent yet
				const checkpoints = createStoredCheckpointStore(teammateInspectionOptions)
				const checkpoint = await checkpoints.read()
				expect(checkpoint?.pass).toMatchObject({ step: 30, spentDollars: 0 })

				// pay $4 for the next step, and expect it in the teammate's month alone
				if (checkpoint) {
					await checkpoints.write({ ...checkpoint, pass: { ...checkpoint.pass, step: 31, spentDollars: 4 } }, 4)
				}
				expect((await monthlySpendDollars(teammateId)).inspectionDollars).toBe(4)
				expect(await monthlySpendDollars(options.charge.billedUserId)).toEqual(ownerMonthlySpend)
			} finally {
				// delete the teammate, who exists only for this test
				await db.delete(users).where(eq(users.id, teammateId))
			}
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"every other ending of the Inspection before it leaves the newest commit pinned",
	async () => {
		// each ending by a choice, a limit or a change since, by age, with a stored read, or with another gap beside the
		// missed checks
		const otherInspectionEndings: Partial<typeof inspections.$inferInsert>[] = [
			{ stopRequestedAt: new Date() },
			{ status: "failed", failureReason: "stopped" },
			{ isPassStoppedAtBudget: true },
			{ reportGaps: [{ reason: "error" }, { reason: "budget" }] },
			{ pinnedInspectionModel: "anthropicPremium" },
			{ inspectionPayer: "customer" },
			{ modulePaths: ["apps/api"] },
			{ readMode: "incremental" },
			{ startedAt: new Date(Date.now() - 8 * DAY_MS) },
			{ reportGaps: [{ reason: "recheck" }], readEvidence: { map: "of the finished read" } },
			{ reportGaps: [{ reason: "recheck" }, { reason: "subject" }] },
			{ reportGaps: null },
		]
		for (const inspectionEnding of otherInspectionEndings) {
			await withInterruptedInspection(async (options) => {
				await updateInspectionRow(options.charge.inspectionId, inspectionEnding)
				expect(await pinOnMovedBranch(await startOnMovedBranch(options))).toBe(NEWEST_COMMIT_SHA)
			})
		}

		// an Inspection from before a takeover of the Topic
		await withInterruptedInspection(async (options) => {
			await changeTopicOwner({ topicId: options.topicId, ownerId: options.charge.billedUserId })
			expect(await pinOnMovedBranch(await startOnMovedBranch(options))).toBe(NEWEST_COMMIT_SHA)
		})

		// a gap of a provider outage is an interruption too, as are missed checks alone and a run that published no report
		for (const interruption of [
			{ reportGaps: [{ reason: "recheck" as const }, { reason: "outage" as const }] },
			{ reportGaps: [{ reason: "recheck" as const }] },
			{ status: "failed" as const, failureReason: "error" as const, reportGaps: null },
		]) {
			await withInterruptedInspection(async (options) => {
				await updateInspectionRow(options.charge.inspectionId, interruption)
				expect(await pinOnMovedBranch(await startOnMovedBranch(options))).toBe(INSPECTION_FIXTURE_COMMIT_SHA)
			})
		}
	},
	30000,
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a release that changes only a scanner goes on with an interrupted read, and one with other file rules starts over",
	async () => {
		// save the read under a policy key with one older version. the scanners' versions stand after the first three
		const policyVersions = inspectionPolicyKey("quality").split(".")
		for (const [versionIndex, version] of policyVersions.entries()) {
			const policyKey = policyVersions.with(versionIndex, String(Number(version) - 1)).join(".")
			const findingUsage = { ...emptyInspectionTurnUsage(), policyKey }
			const isScannerVersion = versionIndex > 2
			const expectedCommitSha = isScannerVersion ? INSPECTION_FIXTURE_COMMIT_SHA : NEWEST_COMMIT_SHA

			// pin the next read, and look for the saved findings at the commit that it pinned
			await withInterruptedInspection(async (options) => {
				await updateInspectionRow(options.charge.inspectionId, { findingUsage })
				const secondInspectionOptions = { ...(await startOnMovedBranch(options)), commitSha: expectedCommitSha }
				expect(await pinOnMovedBranch(secondInspectionOptions)).toBe(expectedCommitSha)
				const checkpoint = await createStoredCheckpointStore(secondInspectionOptions).read()
				expect(checkpoint?.pass.step).toBe(isScannerVersion ? 30 : undefined)
			}, "quality")
		}
	},
	30000,
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a start that failed before its first saved step never hides the saved findings",
	async () => {
		await withInterruptedInspection(async (options) => {
			// refuse one start before its workflow, fail one before its pin and one after it, and stop a fourth before its
			// first request
			for (const failedStart of [
				{ commitSha: null, progressRevision: null, failureReason: "reservationRejected" as const },
				{ commitSha: null, failureReason: "error" as const },
				{ commitSha: NEWEST_COMMIT_SHA, failureReason: "error" as const },
				{ commitSha: NEWEST_COMMIT_SHA, failureReason: "stopped" as const, stopRequestedAt: new Date() },
			]) {
				const failedInspectionOptions = await startOnMovedBranch(options)
				await updateInspectionRow(failedInspectionOptions.charge.inspectionId, { ...failedStart, status: "failed" })
			}
			const secondInspectionOptions = await startOnMovedBranch(options)
			expect(await pinOnMovedBranch(secondInspectionOptions)).toBe(INSPECTION_FIXTURE_COMMIT_SHA)
			expect((await createStoredCheckpointStore(secondInspectionOptions).read())?.pass.step).toBe(30)

			// once the new Inspection finished, nothing is left to go on with
			await updateInspectionRow(secondInspectionOptions.charge.inspectionId, { status: "succeeded" })
			expect(await pinOnMovedBranch(await startOnMovedBranch(options))).toBe(NEWEST_COMMIT_SHA)
		})

		// a read that finished without a saved step counts as the Inspection before
		await withInterruptedInspection(async (options) => {
			const finishedInspectionOptions = await startOnMovedBranch(options)
			await updateInspectionRow(finishedInspectionOptions.charge.inspectionId, {
				commitSha: NEWEST_COMMIT_SHA,
				status: "succeeded",
				findingEndedAt: new Date(),
			})
			expect(await pinOnMovedBranch(await startOnMovedBranch(options))).toBe(NEWEST_COMMIT_SHA)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"no request that the interrupted Inspection left open blocks the new one",
	async () => {
		await withInterruptedInspection(async (options) => {
			// leave a request of every role open, those after the report included
			const rolesAfterReport = ["fieldNotes", "findingRanks", "outline", "chapter"] as const
			await openRequests(options, [...repeatableInspectionCallRoles, ...rolesAfterReport])
			const secondInspectionOptions = await startOnMovedBranch(options)
			expect(await pinOnMovedBranch(secondInspectionOptions)).toBe(INSPECTION_FIXTURE_COMMIT_SHA)
			await createStoredCheckpointStore(secondInspectionOptions).read()

			// send the first request of the new Inspection
			const { inspectionId } = secondInspectionOptions.charge
			await updateInspectionRow(secondInspectionOptions.charge.inspectionId, {
				stage: "finding",
				findingBudgetCents: 10_000,
				finderCommittedCents: "0",
			})
			await saveInspectionAttempt(
				{ ...pendingInspectionModelAttempt(inspectionId, "platform", 40), role: "analysis" },
				250,
			)
			expect(await loadCommittedCents(inspectionId)).toBe(250)

			// the interrupted Inspection keeps the holds of its closed requests for a bill that arrives late
			const earlierModelCalls = await loadModelCalls(options)
			const closedModelCalls = earlierModelCalls.filter(({ measurement }) => measurement.status === "failed")
			expect(closedModelCalls.map(({ measurement }) => measurement.role).toSorted()).toEqual(
				repeatableInspectionCallRoles.toSorted(),
			)
			expect(
				closedModelCalls.every(
					(modelCall) => modelCall.pendingCents === 0 && modelCall.measurement.unbilledHoldCents === 250,
				),
			).toBe(true)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a request that can't be closed leaves the newest commit pinned, and blocks the next read of an unchanged branch",
	async () => {
		// a request on the owner's key, and the last lost response that an Inspection allows
		for (const measurementChange of [{ payer: "customer" as const }, { isResponseLost: true }]) {
			await withInterruptedInspection(async (options) => {
				await openRequests(options, ["finder"], measurementChange)
				const secondInspectionOptions = await startOnMovedBranch(options)
				expect(await pinOnMovedBranch(secondInspectionOptions)).toBe(NEWEST_COMMIT_SHA)
				expect(
					await createStoredCheckpointStore({ ...secondInspectionOptions, commitSha: NEWEST_COMMIT_SHA }).read(),
				).toBeNull()

				// go on at the same commit, where its bill has to be known first
				await updateInspectionRow(secondInspectionOptions.charge.inspectionId, { status: "failed" })
				const sameCommitInspectionOptions = await startFullInspection(options)
				expect((await createStoredCheckpointStore(sameCommitInspectionOptions).read())?.pass.step).toBe(30)
				const nextAttempt = pendingInspectionModelAttempt(
					sameCommitInspectionOptions.charge.inspectionId,
					"platform",
					40,
				)
				await expect(saveInspectionAttempt(nextAttempt)).rejects.toThrow("unconfirmed")
			})
		}
	},
)

test.skipIf(!isIsolatedInspectionDatabase)("only a manual full read continues an interrupted one", async () => {
	await withInterruptedInspection(async (options) => {
		const secondInspectionOptions = await startOnMovedBranch(options)
		const repositoryFields = { githubOwner: "sample", repositoryVisibility: "public" as const, modulePaths: null }
		const findPreviousInspection = (): Promise<{ id: string } | null> =>
			findInterruptedInspection({ inspectionId: secondInspectionOptions.charge.inspectionId, ...repositoryFields })
		expect((await findPreviousInspection())?.id).toBe(options.charge.inspectionId)

		// a full read after a finished one, whose provider failed during the checks, takes the newest commit
		await updateInspectionRow(options.charge.inspectionId, {
			reportGaps: [{ reason: "outage" }, { reason: "recheck" }],
			readEvidence: { map: "of the finished read" },
		})
		expect(await findPreviousInspection()).toBeNull()
		await updateInspectionRow(options.charge.inspectionId, { readEvidence: null })
		expect((await findPreviousInspection())?.id).toBe(options.charge.inspectionId)

		// a schedule's Inspection and a small read take it too
		await updateInspectionRow(secondInspectionOptions.charge.inspectionId, { trigger: "scheduled" })
		expect(await findPreviousInspection()).toBeNull()
		await updateInspectionRow(secondInspectionOptions.charge.inspectionId, {
			trigger: "manual",
			readMode: "incremental",
		})
		expect(await findPreviousInspection()).toBeNull()
	})
})

// run with an Inspection whose report has the gap of an error after 30 saved steps
async function withInterruptedInspection(
	run: (options: StoredCheckpointOptions) => Promise<void>,
	inspectionKind: InspectionKind = "performance",
): Promise<void> {
	await withInspectionFixture(inspectionKind, async (options) => {
		spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
		// save the findings with an architecture read, a check and guidance that were all paid for
		const checkpoints = createStoredCheckpointStore({ ...options, heartbeat: () => {} })
		const { pass } = toInspectionCheckpointFixture(inspectionKind, 30)
		const interruptedCheckpoint = {
			pass: { ...pass, subjectStartSpentDollars: 12 },
			architecture: { read: EMPTY_ARCHITECTURE, dollars: 2, sharedLimitDollars: 20 },
			rechecks: { limitDollars: 18, spentDollars: 3, results: CHECK_RESULTS },
			guidanceDollars: 1,
		}
		await checkpoints.write(interruptedCheckpoint, 30)
		await checkpoints.flush?.()
		await updateInspectionRow(options.charge.inspectionId, {
			status: "succeeded",
			stage: "done",
			readMode: "full",
			readReasons: ["owner", "incomplete"],
			reportGaps: [{ reason: "error" }],
		})
		await run(options)
	})
}

// store an open request of each role
async function openRequests(
	{ charge: { inspectionId } }: StoredCheckpointOptions,
	roles: (typeof inspectionModelCalls.$inferInsert)["measurement"]["role"][],
	measurementChange: Partial<(typeof inspectionModelCalls.$inferInsert)["measurement"]> = {},
): Promise<void> {
	await db.insert(inspectionModelCalls).values(
		roles.map((role, roleIndex) => {
			const measurement = {
				...pendingInspectionModelAttempt(inspectionId, "platform", roleIndex),
				role,
				...measurementChange,
			}
			return { id: measurement.id, inspectionId, startedAt: new Date(), measurement, pendingCents: 250 }
		}),
	)
}

async function loadModelCalls({
	charge: { inspectionId },
}: StoredCheckpointOptions): Promise<(typeof inspectionModelCalls.$inferSelect)[]> {
	return db.select().from(inspectionModelCalls).where(eq(inspectionModelCalls.inspectionId, inspectionId))
}
