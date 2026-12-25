// the access check of a model provider connection: every role is probed together, and one failed probe rejects the
// change
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { inspectionRoles } from "@carlnotes/contracts/inspectionProviders"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionInventory from "@carlnotes/server/inspectionInventory"
import * as inspectionProviderProbe from "@carlnotes/server/inspectionProviderProbe"
import { changeInspectionConnection } from "./inspectionConnection"

afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a first connection's change
const CONNECT_CHANGE = {
	version: 0,
	action: "connect",
	credential: { provider: "anthropic", apiKey: "test-key" },
	monthlyLimitCents: 1000,
} as const

test("a connect probes every role at once, and a failed probe stores nothing", async () => {
	// the owner pays with their own key and has no connection yet
	const sentQueries = stubConnectionPool(({ text }) =>
		text.includes('from "billing_subscriptions"') ? [["customer"]] : [],
	)
	spyOn(inspectionInventory, "discoverInspectionModels").mockResolvedValue([{ id: "model-1", efforts: ["high"] }])

	// hold every probe until all of them have started
	const allStarted = Promise.withResolvers<void>()
	const probeSpy = spyOn(inspectionProviderProbe, "probeInspectionRole").mockImplementation(async () => {
		if (probeSpy.mock.calls.length === inspectionRoles.length) {
			allStarted.resolve()
		}
		await allStarted.promise
	})

	// every role is probed in order before the connection is written
	await changeInspectionConnection("user-1", CONNECT_CHANGE)
	expect(probeSpy.mock.calls.map(([probe]) => probe.role)).toEqual([...inspectionRoles])
	expect(sentQueries.some(({ text }) => text.startsWith('insert into "inspection_connections"'))).toBe(true)

	// one rejected probe rejects the change before the connection is written
	sentQueries.length = 0
	probeSpy.mockImplementation(async ({ role }) => {
		if (role === "script") {
			throw new Error("rejected")
		}
	})

	// the change is rejected and nothing is written
	await expect(changeInspectionConnection("user-1", CONNECT_CHANGE)).rejects.toThrow("Provider verification failed")
	expect(sentQueries.some(({ text }) => text.startsWith("insert"))).toBe(false)
})
