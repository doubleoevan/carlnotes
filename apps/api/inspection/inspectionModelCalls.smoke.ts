import { expect, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { evaluationVersion, inspectionRoles } from "@carlnotes/contracts/inspectionProviders"
import { db } from "@carlnotes/db"
import {
	inspectionGrant,
	loadInspectionBillingPin,
	pauseInspectionProvider,
	reserveInspectionModels,
} from "@carlnotes/db/inspectionExecution"
import { pauseUnsettledInspection, saveInspectionAttempt } from "@carlnotes/db/inspectionModelCalls"
import { billingSubscriptions } from "@carlnotes/db/schema/billing"
import {
	inspectionConnectionEvents,
	inspectionConnections,
	inspectionExecutionModels,
	inspectionModelCalls,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { users } from "@carlnotes/db/schema/users"
import { eq } from "drizzle-orm"
import { toAcceptedTermsFields } from "../testSession"

// Exercise local billing projections with an inert encrypted canary. This test makes no provider requests.
async function verifyCustomerHolds(ownerId: string, receipt: InspectionModelAttempt): Promise<void> {
	const modelId = crypto.randomUUID()
	await db.insert(billingSubscriptions).values({
		userId: ownerId,
		plan: "enterprise",
		status: "active",
		providerCustomerId: ownerId,
		providerSubscriptionId: ownerId,
		inspectionPayer: "customer",
	})
	await expect(inspectionGrant(receipt.inspectionId)).rejects.toThrow("payer unavailable")
	await db.insert(inspectionConnections).values({
		ownerId,
		version: 1,
		provider: "anthropic",
		monthlyLimitCents: 1000,
		credential: { provider: "anthropic", apiKey: "unusable-test-canary" },
		inventory: [{ id: modelId, efforts: ["high", "xhigh"] }],
		selectedModel: modelId,
		checkedAt: new Date(),
		stale: false,
	})
	await expect(loadInspectionBillingPin(ownerId, db)).rejects.toThrow("provider unavailable")
	// Only an exact approved identity authorizes a reservation.
	await db.insert(inspectionExecutionModels).values({
		inspectionKind: "performance",
		provider: "anthropic",
		modelId,
		context: "anthropic",
		version: evaluationVersion,
		roles: [...inspectionRoles],
		efforts: ["high", "xhigh"],
		passed: true,
		rates: receipt.rates,
		verifiedAt: new Date(),
	})
	try {
		const pin = await loadInspectionBillingPin(ownerId, db)
		const ids = [crypto.randomUUID(), crypto.randomUUID()]
		for (const id of ids) {
			await db.insert(inspections).values({
				...pin,
				id,
				ownerId,
				inspectionKind: "performance",
				trigger: "manual",
				repositoryVisibility: "public",
				githubOwner: "example",
			})
		}
		const reservations = await Promise.all(ids.map((id) => reserveInspectionModels(id, ownerId, 800, 500)))
		expect(reservations.toSorted()).toEqual([0, 800])
		const inspectionId = ids[reservations.indexOf(800)]
		if (!inspectionId) {
			throw new Error("Missing hold")
		}
		const pending: InspectionModelAttempt = {
			...receipt,
			inspectionId,
			id: crypto.randomUUID(),
			payer: "customer",
			status: "pending",
			receipt: null,
			durationMs: null,
			costDollars: null,
			tokens: null,
		}
		await saveInspectionAttempt(pending, 500)
		await expect(saveInspectionAttempt({ ...pending, id: crypto.randomUUID() }, 500)).rejects.toThrow("limit reached")
		// A concurrent error cannot replace the reason, duplicate the notice or charge the platform.
		await pauseInspectionProvider(inspectionId, "credit")
		const [paused] = await db
			.select({ reason: inspections.providerPause })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
		expect(paused?.reason).toBe("limit")
		expect(
			await db
				.select({ id: inspectionConnectionEvents.id })
				.from(inspectionConnectionEvents)
				.where(eq(inspectionConnectionEvents.ownerId, ownerId)),
		).toHaveLength(0)
		await expect(inspectionGrant(inspectionId)).rejects.toThrow("unavailable")
		const final = { ...receipt, id: pending.id, inspectionId, payer: "customer" as const }
		await Promise.all([saveInspectionAttempt(final), saveInspectionAttempt(final)])
		// A delayed timeout report cannot overwrite the provider receipt.
		await saveInspectionAttempt({ ...pending, durationMs: 60000, status: "failed" })
		await pauseUnsettledInspection(inspectionId)
		const [settled] = await db.select().from(inspectionModelCalls).where(eq(inspectionModelCalls.id, pending.id))
		expect(settled?.measurement.status).toBe("succeeded")
		expect(settled?.pendingCents).toBe(0)
		const [run] = await db
			.select({ cost: inspections.cost, cents: inspections.customerModelCents })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
		expect(Number(run?.cost)).toBe(0)
		expect(run?.cents).toBe(Math.ceil(100 * (receipt.costDollars ?? 0)))
		await db
			.update(inspectionConnections)
			.set({ credentialVersion: 2, stale: false })
			.where(eq(inspectionConnections.ownerId, ownerId))
		await db
			.update(inspections)
			.set({ providerPause: null, providerPausedAt: null })
			.where(eq(inspections.id, inspectionId))
		await expect(inspectionGrant(inspectionId)).rejects.toThrow("provider unavailable")
	} finally {
		await db.delete(inspectionExecutionModels).where(eq(inspectionExecutionModels.modelId, modelId))
	}
}

// Sanitized receipt from the first turn of the instrumented public CarlNotes read.
test("two deliveries of one receipt count once, while a billed retry counts separately", async () => {
	const ownerId = crypto.randomUUID()
	const inspectionId = crypto.randomUUID()
	await db.insert(users).values({
		id: ownerId,
		name: ownerId,
		email: `${ownerId}@example.com`,
		username: ownerId,
		usernameNormalized: ownerId,
		...toAcceptedTermsFields(),
	})
	try {
		await db.insert(inspections).values({
			id: inspectionId,
			ownerId,
			inspectionKind: "performance",
			trigger: "manual",
			repositoryVisibility: "public",
			githubOwner: "example",
		})
		const row: InspectionModelAttempt = {
			...{
				id: "b75fe0a5-f852-4822-ab91-f9d638e1e2cf",
				logicalCallId: "8e15d03d-b994-41b0-b84e-42fe61b05fe4",
				attempt: 1,
				role: "finder",
				step: 1,
				subject: null,
				alias: "health-inspection-performance-full",
				effort: "high",
				payer: "platform",
				startedAt: 1796685508901,
				durationMs: 1430,
				status: "succeeded",
				receipt: "receipt-a",
				requestedLifetime: "5m",
				effectiveLifetime: "5m",
				rates: {
					inputCostPerToken: 0.000008,
					cacheReadInputTokenCost: 2e-7,
					cacheCreationInputTokenCost: 0.00001,
					outputCostPerToken: 0.00004,
				},
				tokens: { input: 4, output: 47, cacheRead: 0, cacheWrite: 3270, fiveMinuteWrites: 3270, hourWrites: 0 },
				costDollars: 0.034612,
				tools: [{ name: "listFolder", resultBytes: 1431 }],
			},
			inspectionId,
			id: crypto.randomUUID(),
		}
		const retry = { ...row, id: crypto.randomUUID(), attempt: 2 }
		const billed = { ...row, id: crypto.randomUUID(), attempt: 3, receipt: "receipt-b" }

		// Simulate a callback retry racing with finalization after a lost acknowledgement.
		for (const call of [row, retry, billed]) {
			await saveInspectionAttempt({
				...call,
				status: "pending",
				receipt: null,
				durationMs: null,
				costDollars: null,
				tokens: null,
				tools: [],
			})
		}
		await Promise.all([row, row, retry, billed].map(saveInspectionAttempt))
		const rows = await db.select().from(inspectionModelCalls).where(eq(inspectionModelCalls.inspectionId, inspectionId))
		expect(rows).toHaveLength(3)
		expect(rows.filter((r) => r.measurement.status === "duplicate")).toHaveLength(1)
		expect(rows.reduce((sum, r) => sum + (r.measurement.costDollars ?? 0), 0)).toBeCloseTo(0.069224, 8)
		await verifyCustomerHolds(ownerId, row)
	} finally {
		await db.delete(users).where(eq(users.id, ownerId))
	}
})
