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

test.skipIf(!isIsolatedDatabase)("the default Codex recommendation stays on GPT-6.2 Astra", async () => {
	const codexRecommendations =
		await db.execute(sql`select model_name,effort_name,position from fix_prompt_model_recommendations
		where inspection_kind='performance' and case_name='default' and fix_effort='large' and coding_agent='Codex'`)
	expect(codexRecommendations.rows).toEqual([{ model_name: "GPT-6.2 Astra", effort_name: "high", position: 1 }])
})
