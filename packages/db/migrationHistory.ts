import { readFileSync } from "node:fs"
import { readMigrationFiles } from "drizzle-orm/migrator"

const migrationsFolder = "packages/db/migrations"
const journal = `${migrationsFolder}/meta/_journal.json`
type Entry = { idx: number; tag: string; when: number }
type Journal = { entries: Entry[]; version: string; dialect: string }

function git(...args: string[]): string {
	const result = Bun.spawnSync(["git", ...args])
	if (!result.success) {
		throw Error("Cannot verify the migration base")
	}
	return result.stdout.toString()
}

/** Rejects any mutation of released entries and any addition that Drizzle would silently skip. */
export function releasedPrefix(base: Journal, current: Journal): number {
	if (base.version !== current.version || base.dialect !== current.dialect) {
		throw Error("Migration journal format changed")
	}
	// Compare every released entry including metadata.
	for (const [index, entry] of base.entries.entries()) {
		if (JSON.stringify(entry) !== JSON.stringify(current.entries[index])) {
			throw Error(`Released migration changed at ${index}`)
		}
	}
	// Enforce increasing timestamps on the new suffix.
	let last = base.entries.at(-1)?.when ?? 0
	const releasedTags = new Set(base.entries.map((entry) => entry.tag))
	for (const [offset, entry] of current.entries.slice(base.entries.length).entries()) {
		if (releasedTags.has(entry.tag)) {
			throw Error("Duplicate migration tag")
		}
		releasedTags.add(entry.tag)
		// Keep the suffix contiguous and newer than the last receipt.
		if (entry.idx !== base.entries.length + offset) {
			throw Error("Non-contiguous migration journal")
		}
		if (entry.when <= last) {
			throw Error("Migration timestamp must advance")
		}
		// Advance the applied timestamp.
		last = entry.when
	}
	return base.entries.length
}

/** Checks the local remote-tracking tip, including new files still outside the index. */
export function matchesOriginMainMigrations(shouldCheckSchema = false): boolean {
	const head = git("rev-parse", "HEAD")
	const main = git("rev-parse", "refs/remotes/origin/main")
	const paths = shouldCheckSchema ? [migrationsFolder, "packages/db/schema"] : [migrationsFolder]
	return head === main && git("status", "--porcelain", "--untracked-files=all", "--", ...paths) === ""
}

/** Verifies byte-identical released files before using the head prefix to reproduce the base. */
export function migrationHistory(base?: string): {
	migrations: ReturnType<typeof readMigrationFiles>
	releasedMigrationCount: number
} {
	// Refuse uncommitted migrations before reading the live prefix.
	if (!base) {
		if (!matchesOriginMainMigrations()) {
			throw Error("Use a checkout at origin/main with committed migrations for the dev report")
		}
		return { migrations: readMigrationFiles({ migrationsFolder }), releasedMigrationCount: 0 }
	}
	// Require a resolved base commit.
	if (!/^[0-9a-f]{40}$/.test(base)) {
		throw Error("Expected a commit SHA")
	}
	const before = JSON.parse(git("show", `${base}:${journal}`)) as Journal
	const current = JSON.parse(readFileSync(journal, "utf8")) as Journal
	// Check all released SQL and snapshots, including renames and deletions.
	const changes = git(
		"diff",
		"--no-renames",
		"--name-only",
		"--diff-filter=MDT",
		base,
		"--",
		migrationsFolder,
		`:(exclude)${journal}`,
	)
	if (changes) {
		throw Error(`Released migrations changed: ${changes}`)
	}
	// Check that each SQL file appears exactly once.
	const releasedMigrationCount = releasedPrefix(before, current)
	const files = new Set(current.entries.map((entry) => `${entry.tag}.sql`))
	for (const file of new Bun.Glob("*.sql").scanSync(migrationsFolder)) {
		if (!files.delete(file)) {
			throw Error(`Unregistered migration ${file}`)
		}
	}
	// Confirm the journal accounts for every migration.
	const migrations = readMigrationFiles({ migrationsFolder })
	if (files.size || current.entries.length !== migrations.length) {
		throw Error("Incomplete migration journal")
	}
	return { migrations, releasedMigrationCount }
}
