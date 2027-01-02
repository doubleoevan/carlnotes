import { expect, test } from "bun:test"
import { sql } from "drizzle-orm"
import { db } from "./index"
import { migrationsDirectory } from "./schemaTestFixtures"

const isIsolatedDatabase =
	Bun.env.INSPECTION_TEST_DATABASE === "isolated" &&
	Bun.env.DATABASE_WS_PROXY?.startsWith("127.0.0.1:") &&
	Bun.env.NODE_ENV !== "production"

test.skipIf(!isIsolatedDatabase)(
	"only new Inspection Topics default to Opus and saved models and baselines stay intact",
	async () => {
		// run the actual upgrade against temporary tables with the previous default
		const migrationSql = await Bun.file(`${migrationsDirectory}/0245_pin_inspection_reader_and_default_opus.sql`).text()
		expect(migrationSql).not.toMatch(/\b(?:update|delete|insert|truncate|drop)\b/i)
		await db.transaction(async (transaction) => {
			await transaction.execute(sql`create temporary table topic_repositories(
				topic_id text primary key, inspection_kind text, inspection_payer text,
				inspection_model text not null default 'anthropicPremium', read_baseline text default 'saved'
			) on commit drop`)
			// cover every saved reader, kind and payer, including an implicit Fable choice
			await transaction.execute(sql`create temporary table inspections(topic_id text) on commit drop`)
			await transaction.execute(sql`insert into inspections values ('existing')`)
			await transaction.execute(sql`insert into topic_repositories values
				('existing','performance','platform',default), ('quality','quality','platform','anthropicPremium'),
				('tech','upgrades','platform','anthropicPremium'), ('security','security','platform','anthropicStandard'),
				('astra','quality','platform','openaiPremium'), ('sol','upgrades','platform','openaiStandard'),
				('customer','performance','customer','anthropicPremium')`)
			// compare whole rows before and after the migration
			const savedTopics = sql`select * from topic_repositories order by topic_id`
			const originalTopics = await transaction.execute(savedTopics)
			for (const statement of migrationSql.split("--> statement-breakpoint")) {
				await transaction.execute(sql.raw(statement))
			}
			expect((await transaction.execute(savedTopics)).rows).toEqual(originalTopics.rows)
			expect((await transaction.execute(sql`select platform_model from inspections`)).rows).toEqual([
				{ platform_model: null },
			])

			// keep a later explicit choice and apply the new default only when omitted
			const newTopics = await transaction.execute(sql`insert into topic_repositories values
				('new','performance','platform',default), ('chosen','quality','platform','anthropicPremium')
				returning topic_id, inspection_model`)
			expect(newTopics.rows).toEqual([
				{ topic_id: "new", inspection_model: "anthropicStandard" },
				{ topic_id: "chosen", inspection_model: "anthropicPremium" },
			])
		})
	},
)

test.skipIf(!isIsolatedDatabase)("every default Codex recommendation of Astra names GPT-6.3 Astra", async () => {
	const codexRecommendations =
		await db.execute(sql`select inspection_kind, fix_effort, model_name, effort_name from fix_prompt_model_recommendations
		where coding_agent = 'Codex' and model_name like '%Astra' order by inspection_kind, fix_effort`)
	expect(codexRecommendations.rows.map((recommendationRow) => Object.values(recommendationRow))).toEqual([
		["performance", "large", "GPT-6.3 Astra", "high"],
		["upgrades", "small", "GPT-6.3 Astra", "medium"],
		["upgrades", "medium", "GPT-6.3 Astra", "medium"],
		["upgrades", "large", "GPT-6.3 Astra", "high"],
	])
})

test.skipIf(!isIsolatedDatabase)(
	"the migration replaces an earlier Astra with GPT-6.3 Astra and changes nothing else",
	async () => {
		const migrationSql = await Bun.file(`${migrationsDirectory}/0254_recommend_gpt_6_3_astra.sql`).text()
		await db.transaction(async (transaction) => {
			// create the two default rows, a row that an admin saved with an effort and a note, and three unchanged rows
			await transaction.execute(sql`create temporary table fix_prompt_model_recommendations(
			id text primary key, coding_agent text, model_name text, effort_name text, note text, position integer,
			updated_by_user_id text, updated_at timestamptz default '2026-01-01'
		) on commit drop`)
			await transaction.execute(sql`insert into fix_prompt_model_recommendations values
			('performance','Codex','GPT-6.2 Astra','high',null,1,null), ('upgrades','Codex','GPT-6 Astra','medium',null,2,null),
			('saved','Codex','GPT-6.2 Astra','xhigh','ours',4,'admin-1'), ('sol','Codex','GPT-6.2 Sol','medium',null,1,null),
			('custom','Codex','GPT-6 Luna','high',null,2,'admin-1'), ('other','Cursor','GPT-6.2 Astra','high',null,3,'admin-1')`)
			const recommendationRowsQuery = sql`select id, coding_agent, model_name, effort_name, note, position, updated_by_user_id,
			updated_at > '2026-01-02' as is_updated from fix_prompt_model_recommendations order by id`
			const rowsBeforeMigration = (await transaction.execute(recommendationRowsQuery)).rows
			for (const migrationStatement of migrationSql.split("--> statement-breakpoint")) {
				await transaction.execute(sql.raw(migrationStatement))
			}

			// expect a new model and a new time in only the three changed rows
			const changedRowIds = new Set(["performance", "upgrades", "saved"])
			expect((await transaction.execute(recommendationRowsQuery)).rows).toEqual(
				rowsBeforeMigration.map((recommendationRow) =>
					changedRowIds.has(String(recommendationRow.id))
						? { ...recommendationRow, model_name: "GPT-6.3 Astra", is_updated: true }
						: recommendationRow,
				),
			)
		})
	},
)
