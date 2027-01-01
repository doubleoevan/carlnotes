import { expect, test } from "bun:test"
import { pairedSnapshots } from "./pairedSnapshots"

test("the paired repository makes only its changes and the unchanged caller reachable", async () => {
	// check incremental selection for the pricing changes
	const { before, after, decision } = await pairedSnapshots()
	expect(decision.mode).toBe("incremental")
	expect(decision.paths).toContain("pricing/routes.ts")
	expect(decision.paths).toContain("pricing/pricing.ts")
	expect(decision.paths).toContain("pricing/ledger.ts")
	expect(decision.paths).not.toContain("orders-api/src/emails.ts")
	expect(before.get("pricing/routes.ts")).toBe(after.get("pricing/routes.ts"))
	// leave out the files that no import links to the changed settings. their leads are due through the settings that
	// their judges were shown
	for (const path of ["chat/call.ts", "jobs/start.js"]) {
		expect(decision.paths).not.toContain(path)
		expect(before.get(path)).toBe(after.get(path))
	}
	// confirm that both configuration files changed
	for (const path of ["chat/proxy.yaml", "jobs/worker.yaml"]) {
		expect(decision.paths).toContain(path)
		expect(before.get(path)).not.toBe(after.get(path))
	}
	// require complete coverage
	expect(decision.uncoveredNeighborPaths).toHaveLength(0)
})
