import { sql } from "drizzle-orm"

// Build the assignment index before the release starts its migration transaction.
export async function prepareSkillAssignmentIndex(db: typeof import("./index").db) {
	const table = await db.execute<{ exists: boolean }>(
		sql`select to_regclass('public.skill_extractions') is not null as "exists"`,
	)
	if (!table.rows[0]?.exists) {
		return
	}
	// Keep writes open on existing tables while the index is built.
	await db.execute(sql`create index concurrently if not exists "skill_extraction_assignment"
		on "public"."skill_extractions" using btree ("name", "topic_id", "generation")`)
	const check = await db.execute<{ ready: boolean }>(sql`
		select indisvalid and indisready and indnkeyatts = 3 and indpred is null
			and pg_get_indexdef(indexrelid,1,true) = 'name'
			and pg_get_indexdef(indexrelid,2,true) = 'topic_id'
			and pg_get_indexdef(indexrelid,3,true) = 'generation' as ready
		from pg_index
		where indexrelid = to_regclass('public.skill_extraction_assignment')
			and indrelid = to_regclass('public.skill_extractions')`)
	// Stop if a previous build left an invalid or unrelated index with the same name.
	if (!check.rows[0]?.ready) {
		throw Error("Skill assignment index is missing, invalid or has unexpected columns")
	}
}
