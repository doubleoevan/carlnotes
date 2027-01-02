// verify protected text before applying migrations and setting the role's statement timeout
import { join } from "node:path"
import { type SQL, sql } from "drizzle-orm"
import { migrate } from "drizzle-orm/neon-serverless/migrator"
import { assertMigrationTarget } from "./databaseTarget"
import { encryptPlaintextColumns } from "./encryptedColumns"
import { connectionPool, db } from "./index"
import { backfillPackagePathExclusions } from "./inspectionPackagePaths"
import { clearOrphanedInspectionContent } from "./inspectionRetention"
import { backfillInspectionServerNames } from "./inspectionServerNames"
import { backfillInspectionTestCredits } from "./inspectionTestCredits"
import { backfillJournalPaths } from "./journalPaths"
import { migratePersonalSourcesPrivacy } from "./personalSourcesMigration"
import { prepareSkillAssignmentIndex } from "./prepareSkillIndex"
import { backfillInlineResourceBytes, refreshUserStorageTotals } from "./userStorage"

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
// Switch only after all badge readers understand Team versions. Isolated tests use the new reader.
if (target === "isolated" || Bun.env.TEAM_NOTE_BADGES_ENABLED === "true") {
	await db.execute(sql`insert into badge_versions(scope) values ('mode:team-note-badges') on conflict do nothing`)
}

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

// Copy historical call owners in committed pages after installing the trigger.
if ((await db.execute(sql`select to_regclass('drizzle.pending_inspection_call_owners') as marker`)).rows[0]?.marker) {
	let afterId: string | null = null
	while (true) {
		// Advance over the primary key without rereading earlier calls.
		const result: { rows: { last_id: string | null }[] } = await db.execute(sql`
			with batch as (
				select id from inspection_model_calls where owner_id is null
				${afterId === null ? sql`` : sql`and id>${afterId}`} order by id limit 1000
			), changed as (
				update inspection_model_calls c set owner_id=i.owner_id from batch b, inspections i
				where c.id=b.id and i.id=c.inspection_id and c.owner_id is null returning c.id
			)
			select max(id) as last_id from batch`)
		// Finish only after every page has committed.
		afterId = result.rows[0]?.last_id ?? null
		if (!afterId) {
			break
		}
	}
	await seedOnce("drizzle.pending_inspection_call_owners", sql`select 1`)
}

// Backfill recipients after the schema locks are released. Triggers cover concurrent writes from both releases.
await seedOnce(
	"drizzle.pending_reply_recipients",
	sql`
	update comments reply set parent_author_user_id = parent.author_user_id
	from comments parent where reply.parent_comment_id = parent.id
	and reply.parent_author_user_id is distinct from parent.author_user_id`,
)
await seedOnce(
	"drizzle.pending_comment_reaction_recipients",
	sql`
	update reactions reaction set comment_author_user_id = target.author_user_id
	from comments target where reaction.comment_id = target.id
	and reaction.comment_author_user_id is distinct from target.author_user_id`,
)

// Backfill inline byte counts first, then queue every owner with stored material exactly once.
if ((await db.execute(sql`select to_regclass('drizzle.pending_user_storage_totals') as marker`)).rows[0]?.marker) {
	await backfillInlineResourceBytes()
	await seedOnce(
		"drizzle.pending_user_storage_totals",
		sql`insert into user_storage_totals(user_id)
 select owner_id from topics union select user_id from chat_attachments
 on conflict (user_id) do nothing`,
	)
}
// Resume interrupted counts even after the one-time seed committed.
await refreshUserStorageTotals()

// run the Personal sources privacy migration, then log the migrations folder
await migratePersonalSourcesPrivacy()
await backfillInspectionServerNames()
await backfillPackagePathExclusions()
await backfillInspectionTestCredits()
await backfillJournalPaths()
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
