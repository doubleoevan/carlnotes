import { expect, spyOn, test } from "bun:test"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	archiveBranch,
	assertMigrationTarget,
	developmentBranch,
	developmentDatabase,
	isLocalDatabase,
	migrationTarget,
	worktreeConfig,
} from "./databaseTarget"
import { orderTablesForCopy } from "./developmentTables"
import * as history from "./migrationHistory"
import { releasedPrefix } from "./migrationHistory"
import { changedSchemaObjects, modelObjects, verifiedMigrationCount, withoutObjectsAwaitingDrop } from "./schemaReport"

const target = {
	branch: developmentBranch,
	name: developmentDatabase,
	config: "dev",
	local: false,
	directory: process.cwd(),
	isSharedDevCheckout: true,
	canInitializeEmptyDev: false,
}
test("refuse shared migrations from a feature checkout, archived dev and unknown targets", () => {
	// Keep shared dev and the archive out of feature checkouts.
	expect(migrationTarget(target)).toBe("dev")
	expect(() => migrationTarget({ ...target, isSharedDevCheckout: false })).toThrow()
	expect(() => migrationTarget({ ...target, branch: archiveBranch })).toThrow()
	// Reject changes of environment or proxy.
	expect(() => migrationTarget({ ...target, branch: "unknown" })).toThrow()
	expect(() => migrationTarget({ ...target, config: "prd" })).toThrow()
	expect(() => migrationTarget({ ...target, local: true })).toThrow()
})

test("require a worktree's own branch and path", () => {
	// Match the current checkout and the selected feature branch together.
	const branch = "br-test"
	const config = worktreeConfig(process.cwd(), branch)
	expect(migrationTarget({ ...target, config, branch })).toBe("feature")
	expect(() => migrationTarget({ ...target, config, branch: "br-other" })).toThrow()
	expect(() => migrationTarget({ ...target, config, branch, directory: "packages/db" })).toThrow()
})

test("accept only the local database and proxy pair", () => {
	// Require both the local hostname and an isolated proxy.
	const url = new URL("postgresql://postgres:postgres@postgres:5432/carlnotes_smoke")
	expect(isLocalDatabase(url, "127.0.0.1:15487/v1")).toBeTrue()
	expect(isLocalDatabase(url, "elsewhere:15487/v1")).toBeFalse()
	expect(
		isLocalDatabase(
			new URL("postgresql://postgres:postgres@example.neon.tech:5432/carlnotes_smoke"),
			"127.0.0.1:15487/v1",
		),
	).toBeFalse()
})

test("pair the image smoke database only with its own WebSocket proxy", () => {
	// Match the container names that scripts/image-smoke.sh assigns to one run.
	const url = new URL("postgresql://postgres:postgres@carl-smoke-42-postgres:5432/carlnotes?sslmode=disable")
	expect(isLocalDatabase(url, "carl-smoke-42-wsproxy:80/v1")).toBeTrue()
	expect(isLocalDatabase(url, "carl-smoke-43-wsproxy:80/v1")).toBeFalse()
	expect(isLocalDatabase(url, "carl-smoke-42-proxy:80/v1")).toBeFalse()
})

test("isolate Smoke with dev settings and no remote Git history", async () => {
	const restore = saveEnvSettings(["DATABASE_URL", "DATABASE_WS_PROXY", "DOPPLER_CONFIG"])
	const matches = spyOn(history, "matchesOriginMainMigrations").mockImplementation(() => {
		throw Error("missing origin/main")
	})
	try {
		// Match the isolated server identity to the local proxy pair.
		Bun.env.DATABASE_URL = "postgresql://postgres:postgres@postgres:5432/carlnotes_smoke"
		Bun.env.DATABASE_WS_PROXY = "127.0.0.1:15487/v1"
		Bun.env.DOPPLER_CONFIG = "dev"
		const database = {
			execute: async () => ({ rows: [{ branch: null, name: "carlnotes_smoke" }] }),
		} as unknown as Parameters<typeof assertMigrationTarget>[0]
		expect(await assertMigrationTarget(database)).toBe("isolated")
		expect(matches).not.toHaveBeenCalled()
	} finally {
		// Restore the shared test process.
		matches.mockRestore()
		restore()
	}
})

test("allow only an append to the released journal and an exact ledger prefix", () => {
	// Reject edits and removals from the released prefix.
	const first = { idx: 0, tag: "alpha", when: 1 }
	const base = { dialect: "postgresql", version: "7", entries: [first] }
	const next = { ...base, entries: [first, { idx: 1, tag: "beta", when: 2 }] }
	expect(releasedPrefix(base, next)).toBe(1)
	expect(() => releasedPrefix(base, { ...base, entries: [] })).toThrow()
	expect(() => releasedPrefix(base, { ...base, entries: [{ ...first, tag: "other" }] })).toThrow()
	expect(() => releasedPrefix(base, { ...base, entries: [first, first] })).toThrow()
	// Reject a second use of released SQL even with a fresh index and timestamp.
	const duplicate = { ...first, idx: 1, when: 2 }
	expect(() => releasedPrefix(base, { ...base, entries: [first, duplicate] })).toThrow("Duplicate migration tag")
	// Separate lag from edits, holes, duplicates and unknown receipts.
	const migrations = next.entries.map((entry) => ({ folderMillis: entry.when, hash: entry.tag, sql: [], bps: true }))
	const receipt = { created: "1", hash: "alpha" }
	expect(verifiedMigrationCount([receipt], migrations)).toBe(1)
	expect(() => verifiedMigrationCount([{ created: "2", hash: "beta" }], migrations)).toThrow()
	expect(() => verifiedMigrationCount([receipt, receipt], migrations)).toThrow()
	expect(() => verifiedMigrationCount([{ ...receipt, hash: "edited" }], migrations)).toThrow()
})

test("detect added, removed and changed definitions on both sides", () => {
	// Compare the complete catalog and the model-owned subset.
	const fresh = { "column.a": "int", "column.b": "text", "objects.trigger.c": "function" }
	const dev = { "column.a": "text", "column.c": "text" }
	expect(changedSchemaObjects(fresh, dev)).toEqual(["column.a", "column.b", "column.c", "objects.trigger.c"])
	expect(changedSchemaObjects(modelObjects(fresh), modelObjects(dev))).toEqual(["column.a", "column.b", "column.c"])
})

test("the model may leave out only the objects that wait for their drop", () => {
	// an installed database still holds the three columns and the index
	const modelSchemaObjects = { "column.findings.id": "text" }
	const installedSchemaObjects = {
		...modelSchemaObjects,
		"column.resources.engagement": "integer",
		"column.findings.viewer_count": "integer",
		"column.package_skills.next_release_check": "timestamp",
		"indexes.package_skills.skill_release_due": "index",
	}
	expect(changedSchemaObjects(withoutObjectsAwaitingDrop(installedSchemaObjects), modelSchemaObjects)).toEqual([])

	// another missing column is reported, and a finished drop throws an error that names the column
	expect(
		changedSchemaObjects(
			withoutObjectsAwaitingDrop({ ...installedSchemaObjects, "column.topics.tags": "text[]" }),
			modelSchemaObjects,
		),
	).toEqual(["column.topics.tags"])
	expect(() => withoutObjectsAwaitingDrop(modelSchemaObjects)).toThrow("column.resources.engagement")
})

test("order parents before dependents and stop on unexpected cycles", () => {
	// Require a valid insertion order before copying any records.
	const tables = ["child", "parent"].map((name) => ({ name, key: ["id"], fields: [] }))
	const fk = { child: "child", parent: "parent", label: "fk", fields: ["id"], targets: ["id"] }
	expect(orderTablesForCopy(tables, [fk]).map((table) => table.name)).toEqual(["parent", "child"])
	expect(() => orderTablesForCopy(tables, [fk, { ...fk, child: "parent", parent: "child" }])).toThrow()
})
