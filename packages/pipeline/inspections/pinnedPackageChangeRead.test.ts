import { expect, test } from "bun:test"
import { selectPackageMetadata } from "./pinnedPackageChangeRead"

test("workspace metadata respects the total read limit and marks omitted locks", () => {
	// Each lock fits alone. Together they exceed the aggregate limit.
	const workspaces = Array.from({ length: 24 }, (_, index) => "apps/" + index)
	const manifests = new Map(workspaces.map((workspace) => [workspace + "/package.json", "{}"]))
	const entries = workspaces.map((workspace) => ({ path: workspace + "/package-lock.json", size: 1_900_000 }))
	entries.push({ path: "package.json", size: 120_000 }, { path: ".nvmrc", size: 3 })
	const { paths, omitted } = selectPackageMetadata(entries, manifests, true)
	expect(omitted).toBe(true)
	expect(paths[0]).toBe("package.json")
	expect(paths.at(-1)).toBe(".nvmrc")
	expect(paths).toHaveLength(22)
	expect(selectPackageMetadata(entries.slice(0, 1), manifests, false).omitted).toBe(false)
})
