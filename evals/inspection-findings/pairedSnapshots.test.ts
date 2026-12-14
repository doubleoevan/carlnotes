import { expect, test } from "bun:test"
import { pairedSnapshots } from "./pairedSnapshots"

test("the paired repository makes only its changes and the unchanged caller reachable", async () => {
	const { before, after, decision } = await pairedSnapshots()
	expect(decision.mode).toBe("incremental")
	expect(decision.paths).toContain("pricing/routes.ts")
	expect(decision.paths).toContain("pricing/pricing.ts")
	expect(decision.paths).toContain("pricing/ledger.ts")
	expect(decision.paths).not.toContain("orders-api/src/emails.ts")
	expect(before.get("pricing/routes.ts")).toBe(after.get("pricing/routes.ts"))
	for (const path of ["chat/call.ts", "jobs/start.js"]) {
		expect(decision.paths).toContain(path)
		expect(before.get(path)).toBe(after.get(path))
	}
	for (const path of ["chat/proxy.yaml", "jobs/worker.yaml"]) {
		expect(decision.paths).toContain(path)
		expect(before.get(path)).not.toBe(after.get(path))
	}
	expect(decision.uncovered).toHaveLength(0)
})
