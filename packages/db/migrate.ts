// verify protected text before applying migrations and setting the role's statement timeout
import { join } from "node:path"
import { type SQL, sql } from "drizzle-orm"
import { migrate } from "drizzle-orm/neon-serverless/migrator"
import { assertMigrationTarget } from "./databaseTarget"
import { encryptPlaintextColumns } from "./encryptedColumns"
import { connectionPool, db } from "./index"
import { clearOrphanedInspectionContent } from "./inspectionRetention"
import { migratePersonalSourcesPrivacy } from "./personalSourcesMigration"
import { prepareSkillAssignmentIndex } from "./prepareSkillIndex"

// how long one statement may run before Postgres cancels it
const STATEMENT_TIMEOUT_SECONDS = 30

// resolve the folder against this file, so the job does not depend on the working directory it was started from
const migrationsFolder = join(import.meta.dir, "migrations")

// Reject an unexpected target before the first change to the database.
const target = await assertMigrationTarget(db)

// require authenticated chat room summaries and attachment text before converting older Inspection and podcast columns
const encryptedCount = await encryptPlaintextColumns()
console.log(`${encryptedCount} plaintext values encrypted`)

// Build the Skill index concurrently on existing databases, outside Drizzle's migration transaction.
await prepareSkillAssignmentIndex(db)

// drizzle records what it has applied in its own table, so an already-migrated database is a no-op
await migrate(db, { migrationsFolder })
// Seed Tech Stack model recommendations once and preserve later admin edits and deletions.
await seedOnce(
	"drizzle.pending_tech_stack_recommendations",
	sql`insert into fix_prompt_model_recommendations
 (id,inspection_kind,case_name,fix_effort,position,coding_agent,model_name,effort_name)
 select gen_random_uuid()::text,'upgrades','default',effort::inspection_fix_effort,position,agent,model,level
 from (values
 ('small',1,'Claude Code','Sonnet 5.5','medium'),('small',2,'Codex','GPT-6.3 Astra','medium'),
 ('medium',1,'Claude Code','Sonnet 5.5','medium'),('medium',2,'Codex','GPT-6.3 Astra','medium'),
 ('large',1,'Claude Code','Opus 5.5','high'),('large',2,'Codex','GPT-6.3 Astra','high')
 ) lines(effort,position,agent,model,level) on conflict do nothing`,
)
// Seed Security's Claude Code lines once, after the migration that adds the kind commits, and keep later admin edits
await seedOnce(
	"drizzle.pending_security_recommendations",
	sql`insert into fix_prompt_model_recommendations
 (id,inspection_kind,case_name,fix_effort,position,coding_agent,model_name,effort_name)
 select gen_random_uuid()::text,'security','default',effort::inspection_fix_effort,1,'Claude Code','Opus 5.5',level
 from (values ('small','medium'),('medium','high'),('large','high')) lines(effort,level) on conflict do nothing`,
)

// run the Personal sources privacy migration, then log the migrations folder
await migratePersonalSourcesPrivacy()
console.log(`${await clearOrphanedInspectionContent()} orphaned Inspections cleared`)
console.log(`migrations applied from ${migrationsFolder}`)

// set the role's statement timeout in this database alone, and log a role that may not set it
try {
	const { rows: currentDatabaseRows } = await db.execute<{ databaseName: string }>(
		sql`select current_database() as "databaseName"`,
	)
	const databaseName = currentDatabaseRows[0]?.databaseName ?? ""
	const statementTimeout = `${STATEMENT_TIMEOUT_SECONDS}s`
	await db.execute(
		sql`alter role current_user in database ${sql.identifier(databaseName)} set statement_timeout = ${sql.raw(`'${statementTimeout}'`)}`,
	)
	console.log(`statement_timeout set to ${statementTimeout} for the role in ${databaseName}`)
} catch (error) {
	console.warn("statement_timeout was not set for the role", error)
}

// close the pool so the process exits on its own
await connectionPool.end()

// Compare the live ledger immediately after each shared migration.
if (target === "dev") {
	const report = Bun.spawn(["bun", "packages/db/checkSchemaDrift.ts", "dev"], { stdout: "inherit", stderr: "inherit" })
	if (await report.exited) {
		throw Error("Dev drift check failed")
	}
}

// run a seed once: only while its migration's marker table exists, dropping the marker in the same transaction
async function seedOnce(markerTable: string, insertSeed: SQL): Promise<void> {
	await db.transaction(async (tx) => {
		// seed only while the marker table exists
		const markerTableQueryResult = await tx.execute(sql`select to_regclass(${markerTable}) as marker`)
		if (!markerTableQueryResult.rows[0]?.marker) {
			return
		}

		// insert the seed, then drop the marker table
		await tx.execute(insertSeed)
		await tx.execute(sql.raw(`drop table if exists ${markerTable}`))
	})
}
