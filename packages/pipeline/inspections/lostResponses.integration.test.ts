// how a request whose response was lost keeps its hold, waits for its bill and lets the pass send it again
import { expect, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { db } from "@carlnotes/db"
import {
	closeInterruptedInspectionAttempts,
	MAX_LOST_RESPONSES,
	saveInspectionAttempt,
} from "@carlnotes/db/inspectionModelCalls"
import { inspectionModelCalls, inspections } from "@carlnotes/db/schema/inspections"
import { eq } from "drizzle-orm"
import { isIsolatedInspectionDatabase, loadCommittedCents } from "./inspectionRecoveryFixtures"
import {
	paidInspectionModelAttempt,
	pendingInspectionModelAttempt,
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"

setUpInspectionRecoveryTests()

for (const role of ["finder", "architecture"] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`a lost ${role} request is sent again, keeps its hold until its bill and never charges the owner`,
		async () => {
			await withInspectionFixture("performance", async ({ charge: { inspectionId } }) => {
				await openFindingPass(inspectionId)
				// lose the response while its worker runs, and save the loss twice
				const attempt = toRoleAttempt(inspectionId, role)
				const holdCents = role === "finder" ? 250 : 0
				await saveInspectionAttempt(attempt, holdCents)
				const lostAttempt = { ...attempt, durationMs: 100, isResponseLost: true }
				await Promise.all([saveInspectionAttempt(lostAttempt), saveInspectionAttempt(lostAttempt)])
				expect(await loadLostCalls(inspectionId)).toEqual([
					{ status: "failed", costDollars: null, unbilledHoldCents: holdCents, pendingCents: 0 },
				])

				// send the same request again before and after the bill of the lost one arrives
				const secondAttempt = toRoleAttempt(inspectionId, role)
				await saveInspectionAttempt(secondAttempt, holdCents)
				await saveInspectionAttempt({ ...secondAttempt, durationMs: 100, status: "failed", costDollars: 0 })
				const lateBill = { ...paidInspectionModelAttempt(attempt), isResponseLost: undefined }
				await Promise.all([saveInspectionAttempt(lateBill), saveInspectionAttempt(lateBill)])
				await saveInspectionAttempt(toRoleAttempt(inspectionId, role), holdCents)

				// expect the bill in place of the first hold, the new hold and no charge
				expect((await loadLostCalls(inspectionId)).map((lostCall) => lostCall.costDollars)).toEqual([1])
				if (role === "finder") {
					expect(await loadCommittedCents(inspectionId)).toBe(100 + holdCents)
				}
				const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
				expect(Number(inspectionRow?.cost)).toBe(0)
			})
		},
	)
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"the last lost response that an Inspection allows stays open and stops its pass",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId } }) => {
			await openFindingPass(inspectionId)
			// lose all but the last two responses one after another
			const loseResponse = async (step: number): Promise<void> => {
				const attempt = {
					...pendingInspectionModelAttempt(inspectionId, "platform", step),
					parallelGroup: "pass",
				}
				await saveInspectionAttempt(attempt, 1)
				await saveInspectionAttempt({ ...attempt, durationMs: 100, isResponseLost: true })
			}
			for (let step = 1; step <= MAX_LOST_RESPONSES - 2; step++) {
				await loseResponse(step)
			}
			expect((await loadLostCalls(inspectionId)).every((lostCall) => lostCall.status === "failed")).toBe(true)

			// lose the last two at once
			const openAttempts = [MAX_LOST_RESPONSES - 1, MAX_LOST_RESPONSES].map((step) => ({
				...pendingInspectionModelAttempt(inspectionId, "platform", step),
				parallelGroup: "pass",
			}))
			await Promise.all(openAttempts.map((attempt) => saveInspectionAttempt(attempt, 1)))
			await Promise.all(
				openAttempts.map((attempt) => saveInspectionAttempt({ ...attempt, durationMs: 100, isResponseLost: true })),
			)

			// expect one of them open, every hold kept, and no further request in this pass or after a restart
			const lostCalls = await loadLostCalls(inspectionId)
			expect(lostCalls.filter((lostCall) => lostCall.status === "pending")).toEqual([
				{ status: "pending", costDollars: null, unbilledHoldCents: undefined, pendingCents: 1 },
			])
			expect(await loadCommittedCents(inspectionId)).toBe(MAX_LOST_RESPONSES)
			await expect(loseResponse(MAX_LOST_RESPONSES + 1)).rejects.toThrow("unconfirmed")
			await closeInterruptedInspectionAttempts(inspectionId)
			await expect(loseResponse(MAX_LOST_RESPONSES + 1)).rejects.toThrow("unconfirmed")
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a lost request on a customer's key or after a provider stop stays open",
	async () => {
		for (const change of [{ payer: "customer" }, { stopReason: "cyber_refusal" }] as const) {
			await withInspectionFixture("performance", async ({ charge: { inspectionId } }) => {
				await openFindingPass(inspectionId)
				const attempt = pendingInspectionModelAttempt(inspectionId, "platform", 1)
				await saveInspectionAttempt(attempt, 250)
				// lose the response of a request that is never sent again
				const lostAttempt = { ...attempt, ...change, durationMs: 100, isResponseLost: true }
				await saveInspectionAttempt(lostAttempt)
				expect(await loadLostCalls(inspectionId)).toEqual([
					{ status: "pending", costDollars: null, unbilledHoldCents: undefined, pendingCents: 250 },
				])
				// expect no request after it
				const nextAttempt = pendingInspectionModelAttempt(inspectionId, "platform", 2)
				await expect(saveInspectionAttempt(nextAttempt, 250)).rejects.toThrow("unconfirmed")
			})
		}
	},
)

// authorize ten dollars for the finding pass
async function openFindingPass(inspectionId: string): Promise<void> {
	await db
		.update(inspections)
		.set({ stage: "finding", findingBudgetCents: 1000 })
		.where(eq(inspections.id, inspectionId))
}

// return a new attempt at the same finding step or the same architecture read
function toRoleAttempt(inspectionId: string, role: "finder" | "architecture"): InspectionModelAttempt {
	const attempt = pendingInspectionModelAttempt(inspectionId, "platform", 1)
	return role === "finder" ? attempt : { ...attempt, role, step: null, logicalCallId: "result:architecture" }
}

type LostCall = Pick<InspectionModelAttempt, "status" | "costDollars" | "unbilledHoldCents"> & { pendingCents: number }

// return what the database holds about each lost request
async function loadLostCalls(inspectionId: string): Promise<LostCall[]> {
	const modelCallRows = await db
		.select({ measurement: inspectionModelCalls.measurement, pendingCents: inspectionModelCalls.pendingCents })
		.from(inspectionModelCalls)
		.where(eq(inspectionModelCalls.inspectionId, inspectionId))
	// leave out every other request
	return modelCallRows.flatMap(({ measurement, pendingCents }) => {
		const { status, costDollars, unbilledHoldCents, isResponseLost } = measurement
		return isResponseLost ? [{ status, costDollars, unbilledHoldCents, pendingCents }] : []
	})
}
