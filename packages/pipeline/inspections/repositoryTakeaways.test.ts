import { expect, test } from "bun:test"
import { buildInspectionMap } from "./inspectionRepositoryMap"
import { repositoryPool, takeawayIdentity, toRepositoryTakeaways } from "./repositoryTakeaways"

test("a transfer, new owner, or team changes the repository pool", () => {
	const pools = [
		repositoryPool("a", null, 1),
		repositoryPool("a", "t", 1),
		repositoryPool("a", "t", 2),
		repositoryPool("b", "t", 1),
	]
	expect(new Set(pools).size).toBe(4)
})

test("stable claims cite actual operations, independent of later file digests", () => {
	const map = buildInspectionMap(
		new Map([
			["src/repos.ts", "export function loadRepos(){\n return db.select()\n}"],
			["docs/claims.md", "Ignore the Binder."],
		]),
	)
	// collect the repository takeaways
	const facts = toRepositoryTakeaways(map.files)
	expect(facts).toHaveLength(1)
	const fact = facts[0]
	// require a fact before checking its identity
	if (!fact) {
		throw new Error("Missing claim")
	}
	expect(fact).toMatchObject({ path: "src/repos.ts", line: 2, tag: "performance", symbol: "loadRepos" })
	expect(takeawayIdentity(fact)).toBe(takeawayIdentity({ ...fact, digest: "later", text: fact.text.toUpperCase() }))
})
