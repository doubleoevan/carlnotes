import { sql } from "drizzle-orm"
import type { MigrationMeta } from "drizzle-orm/migrator"
import { PgDialect } from "drizzle-orm/pg-core"
import { assertMigrationTarget, databaseIdentity, developmentBranch, developmentDatabase } from "./databaseTarget"
import { migrationHistory } from "./migrationHistory"
import { prepareSkillAssignmentIndex } from "./prepareSkillIndex"
import { withReplayDatabase } from "./replayDatabase"
import {
	changedSchemaObjects,
	ledger,
	modelObjects,
	type SchemaReport,
	schemaReport,
	verifiedMigrationCount,
	withoutObjectsAwaitingDrop,
} from "./schemaReport"

type Database = typeof import("./index").db
const mode = Bun.argv[2]

// Confine all DDL to a child with a fixed loopback proxy and synthetic credentials.
if (mode === "dev" || mode === "replay") {
	const devSnapshot = mode === "dev" ? await readDev() : null
	await withReplayDatabase(async (address) => {
		const env = {
			PATH: Bun.env.PATH,
			HOME: Bun.env.HOME,
			DATABASE_WS_PROXY: address,
			DATABASE_URL: "postgresql://postgres:postgres@postgres:5432/carlnotes_fresh?sslmode=disable",
		}
		const child = Bun.spawn(
			["bun", "--no-env-file", "packages/db/checkSchemaDrift.ts", "isolated", Bun.argv[3] ?? ""],
			{
				env,
				stdin: Buffer.from(JSON.stringify(devSnapshot)),
				stdout: "inherit",
				stderr: "inherit",
			},
		)
		if (await child.exited) {
			throw Error("Schema replay failed")
		}
	})
} else if (mode === "isolated") {
	// Confirm isolation again in the child process.
	const { db, connectionPool } = await import("./index")
	try {
		if ((await assertMigrationTarget(db)) !== "isolated") {
			throw Error("Expected an isolated test server")
		}
		// Compare only after the target guard accepts the connection.
		await compare(db)
	} finally {
		await connectionPool.end()
	}
} else {
	throw Error("Specify replay or dev")
}

async function readDev(): Promise<{ objects: SchemaReport; history: Awaited<ReturnType<typeof ledger>> }> {
	const { db, connectionPool } = await import("./index")
	try {
		return await db.transaction(
			async (tx) => {
				// Read the ledger and definitions from one snapshot.
				const identity = await databaseIdentity(tx)
				if (identity.branch !== developmentBranch || identity.name !== developmentDatabase) {
					throw Error("Wrong dev target")
				}
				return { objects: await schemaReport(tx), history: await ledger(tx) }
			},
			{ isolationLevel: "repeatable read", accessMode: "read only" },
		)
	} finally {
		await connectionPool.end()
	}
}

async function install(database: Database, migrations: MigrationMeta[]): Promise<void> {
	await new PgDialect().migrate(migrations, database._.session, {
		migrationsFolder: "packages/db/migrations",
		migrationsSchema: "drizzle",
		migrationsTable: "__drizzle_migrations",
	})
}

async function compare(fresh: Database): Promise<void> {
	// Select the migration prefix from the dev ledger or the released base.
	const devSnapshot = JSON.parse(await Bun.stdin.text()) as Awaited<ReturnType<typeof readDev>> | null
	const base = Bun.argv[3]
	if (!devSnapshot && !base) {
		throw Error("Missing base SHA")
	}
	const { migrations, releasedMigrationCount } = migrationHistory(devSnapshot ? undefined : base)
	// Separate a clean older installation from a modified schema.
	const expectedMigrationCount = devSnapshot
		? verifiedMigrationCount(devSnapshot.history, migrations)
		: migrations.length
	if (devSnapshot) {
		console.log("Dev migrations behind main:", migrations.length - expectedMigrationCount)
	}
	// Reproduce only migrations the ledger confirms.
	await install(fresh, migrations.slice(0, expectedMigrationCount))
	const replayedMigrationCount = verifiedMigrationCount(await ledger(fresh), migrations)
	if (replayedMigrationCount !== expectedMigrationCount) {
		throw Error("Fresh replay has incomplete migration receipts")
	}
	// Compare definitions after confirming the prefix.
	const expected = await schemaReport(fresh)
	if (devSnapshot) {
		return compareObjects("dev", expected, devSnapshot.objects)
	}
	// Upgrade the verified base on a second server database.
	await withReplayDatabaseConnection(fresh, "carlnotes_upgrade", async (upgrade) => {
		await install(upgrade, migrations.slice(0, releasedMigrationCount))
		// Reproduce the release job's concurrent index build on this disposable upgrade only.
		await prepareSkillAssignmentIndex(upgrade)
		await install(upgrade, migrations)
		if (verifiedMigrationCount(await ledger(upgrade), migrations) !== expectedMigrationCount) {
			throw Error("Incomplete upgrade")
		}
		compareObjects("upgrade", expected, await schemaReport(upgrade))
	})
	// Materialize the TypeScript model independently of migration snapshots.
	await withReplayDatabaseConnection(fresh, "carlnotes_reference", async (model) => {
		const result = Bun.spawnSync(["bun", "--no-env-file", "scripts/drizzleModel.ts"], { stderr: "inherit" })
		if (!result.success) {
			throw Error("Cannot generate the Drizzle model")
		}
		// Install the extension types and the generated definitions.
		const definitions = JSON.parse(result.stdout.toString()) as string[]
		await model.execute(sql`create extension if not exists vector`)
		await model.execute(sql`create extension if not exists pg_trgm`)
		// Apply the model without using migration snapshots.
		for (const statement of definitions) {
			await model.execute(sql.raw(statement))
		}
		compareObjects("model", modelObjects(withoutObjectsAwaitingDrop(expected)), modelObjects(await schemaReport(model)))
	})
}

async function withReplayDatabaseConnection(
	fresh: Database,
	name: string,
	run: (database: Database) => Promise<void>,
): Promise<void> {
	// Isolate the upgrade and model comparisons from the clean install.
	await fresh.execute(sql`create database ${sql.identifier(name)}`)
	const { drizzle } = await import("drizzle-orm/neon-serverless")
	const { schema } = await import("./index")
	const url = new URL(Bun.env.DATABASE_URL ?? "")
	url.pathname = `/${name}`
	// Check the secondary connection before running any statement.
	const database = drizzle({ connection: { connectionString: url.toString() }, schema })
	try {
		if ((await databaseIdentity(database)).name !== name) {
			throw Error("Unexpected isolated database")
		}
		// Run the comparison before closing the pool.
		await run(database)
	} finally {
		await database.$client.end()
	}
}

function compareObjects(label: string, expected: SchemaReport, actual: SchemaReport): void {
	const drift = changedSchemaObjects(expected, actual)
	if (drift.length) {
		// Print changed object names without their definitions.
		for (const name of drift) {
			console.error(label, name, !(name in actual) ? "missing" : !(name in expected) ? "extra" : "changed")
		}
		throw Error(`Schema differences: ${drift.length}`)
	}
	console.log("PASS", label, Object.keys(expected).length, "definitions")
}
