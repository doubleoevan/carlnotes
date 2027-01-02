import { afterAll, beforeAll, expect, test } from "bun:test"
import { skillTeamLanguages } from "@carlnotes/contracts/enums"
import { eq, sql } from "drizzle-orm"
import { db } from "./index"
import { topics } from "./schema/topics"
import { users } from "./schema/users"
import { migrationsDirectory } from "./schemaTestFixtures"

const isIsolatedDatabase =
	Bun.env.INSPECTION_TEST_DATABASE === "isolated" &&
	Bun.env.DATABASE_WS_PROXY?.startsWith("127.0.0.1:") &&
	Bun.env.NODE_ENV !== "production"

// the name and the language of each Skills Team. Javascript Skills has no language
const SKILLS_TEAM_NAMES_AND_LANGUAGES = [
	["TypeScript Skills", "typescript"],
	["Vue Skills", "vue"],
	["Svelte Skills", "svelte"],
	["Python Skills", "python"],
	["GO Skills", "go"],
	["Rust Skills", "rust"],
	["Java Skills", "java"],
	["Kotlin Skills", "kotlin"],
	["C# Skills", "csharp"],
	["PHP Skills", "php"],
	["Ruby Skills", "ruby"],
	["Swift Skills", "swift"],
] as const

// the owner of every Topic in the tests that use the real table
const ownerId = `topic-kinds-${crypto.randomUUID()}`
const skillPackage = { registry: "npm", name: "zod" } as const

beforeAll(async () => {
	if (isIsolatedDatabase) {
		const ownerEmail = `${ownerId}@example.com`
		await db
			.insert(users)
			.values({ id: ownerId, name: ownerId, email: ownerEmail, username: ownerId, usernameNormalized: ownerId })
	}
})

afterAll(async () => {
	if (isIsolatedDatabase) {
		await db.delete(users).where(eq(users.id, ownerId))
	}
})

test.skipIf(!isIsolatedDatabase)("the migration stores each Topic's kind and each Skills Team's language", async () => {
	// run the migration's two UPDATE statements on temporary tables with rows from before the migration
	const migrationSql = await Bun.file(`${migrationsDirectory}/0252_topic_kinds.sql`).text()
	const fillStatements = migrationSql
		.split("--> statement-breakpoint")
		.filter((migrationStatement) => /^UPDATE/m.test(migrationStatement))
	expect(fillStatements).toHaveLength(2)
	await db.transaction(async (transaction) => {
		// one Topic of each kind
		await transaction.execute(sql`create temporary table topics(
			id text, inspection_kind text, package_skill jsonb, topic_kind topic_kind not null default 'topic'
		) on commit drop`)
		await transaction.execute(sql`insert into topics values
			('ordinary', null, null), ('inspection', 'security', null), ('skill', null, '{"registry":"npm","name":"zod"}')`)

		// create the twelve Skills Teams with a language, Javascript Skills and a Team of people
		await transaction.execute(sql`create temporary table teams(
			name text, skill_language skill_language unique
		) on commit drop`)
		for (const insertedTeamName of [
			...SKILLS_TEAM_NAMES_AND_LANGUAGES.map(([teamName]) => teamName),
			"Javascript Skills",
			"Rust Readers",
		]) {
			await transaction.execute(sql`insert into teams values (${insertedTeamName})`)
		}
		for (const fillStatement of fillStatements) {
			await transaction.execute(sql.raw(fillStatement))
		}

		// expect the kind of each Topic and the one Team of each language
		const savedTopics = await transaction.execute(sql`select id, topic_kind from topics order by id`)
		expect(savedTopics.rows).toEqual([
			{ id: "inspection", topic_kind: "inspection" },
			{ id: "ordinary", topic_kind: "topic" },
			{ id: "skill", topic_kind: "skill" },
		])
		const savedTeams = await transaction.execute<{ name: string; skill_language: string }>(
			sql`select name, skill_language::text from teams where skill_language is not null`,
		)
		const languageByTeamName = Object.fromEntries(
			savedTeams.rows.map((savedTeam) => [savedTeam.name, savedTeam.skill_language]),
		)
		expect(languageByTeamName).toEqual(Object.fromEntries(SKILLS_TEAM_NAMES_AND_LANGUAGES))
		expect(SKILLS_TEAM_NAMES_AND_LANGUAGES.map(([, skillLanguage]) => skillLanguage)).toEqual([...skillTeamLanguages])
	})
})

test.skipIf(!isIsolatedDatabase)("the database sets the kind of a Topic that the previous release writes", async () => {
	// one row of each kind
	await insertTopicWithoutKind({ topicName: "ordinary", inspectionKind: null, packageSkill: null })
	await insertTopicWithoutKind({ topicName: "inspection", inspectionKind: "performance", packageSkill: null })
	await insertTopicWithoutKind({ topicName: "skill", inspectionKind: null, packageSkill: JSON.stringify(skillPackage) })
	expect(await loadTopicKind("ordinary")).toBe("topic")
	expect(await loadTopicKind("inspection")).toBe("inspection")
	expect(await loadTopicKind("skill")).toBe("skill")

	// the kind follows the package that the previous release sets or clears. a new name changes no kind
	await db.execute(
		sql`update topics set package_skill = ${JSON.stringify(skillPackage)} where id = ${`${ownerId}-ordinary`}`,
	)
	expect(await loadTopicKind("ordinary")).toBe("skill")
	await db.execute(sql`update topics set package_skill = null where id = ${`${ownerId}-ordinary`}`)
	expect(await loadTopicKind("ordinary")).toBe("topic")
	await db.execute(sql`update topics set name = 'renamed' where id = ${`${ownerId}-inspection`}`)
	expect(await loadTopicKind("inspection")).toBe("inspection")
})

test.skipIf(!isIsolatedDatabase)("the database refuses two kinds at once and a second Releases Topic", async () => {
	// expect an error for a Topic with an inspection kind and a package, and for a kind without its own column
	const refusedTopic = { ownerId, name: "refused" }
	const detailsOfTwoKinds = { inspectionKind: "performance", packageSkill: skillPackage } as const
	expect(await readTopicInsertErrorText({ ...refusedTopic, ...detailsOfTwoKinds })).toMatch(
		/topics_(?:inspection_kind|skill_package)_matches/,
	)
	expect(await readTopicInsertErrorText({ ...refusedTopic, topicKind: "skill" })).toContain(
		"topics_skill_package_matches",
	)
	expect(await readTopicInsertErrorText({ ...refusedTopic, topicKind: "inspection" })).toContain(
		"topics_inspection_kind_matches",
	)
	expect(
		await readTopicInsertErrorText({ ...refusedTopic, topicKind: "releases", packageSkill: skillPackage }),
	).toContain("topics_skill_package_matches")

	// expect an error for a second Releases Topic, and the same kind after the previous release clears both columns
	const id = `${ownerId}-releases`
	await db.insert(topics).values({ ...refusedTopic, id, topicKind: "releases" })
	expect(await readTopicInsertErrorText({ ...refusedTopic, topicKind: "releases" })).toContain(
		"topics_one_releases_topic",
	)
	await db.execute(sql`update topics set inspection_kind = null, package_skill = null where id = ${id}`)
	expect(await loadTopicKind("releases")).toBe("releases")
})

// inserts a Topic as the previous release does, without a kind
async function insertTopicWithoutKind({
	topicName,
	inspectionKind,
	packageSkill,
}: {
	topicName: string
	inspectionKind: string | null
	packageSkill: string | null
}): Promise<void> {
	await db.execute(sql`insert into topics(id, owner_id, name, inspection_kind, package_skill)
		values (${`${ownerId}-${topicName}`}, ${ownerId}, ${topicName}, ${inspectionKind}, ${packageSkill})`)
}

// reads the stored kind of one of the owner's Topics
async function loadTopicKind(topicName: string): Promise<string | undefined> {
	const [topicRow] = await db
		.select({ topicKind: topics.topicKind })
		.from(topics)
		.where(eq(topics.id, `${ownerId}-${topicName}`))
	return topicRow?.topicKind
}

// returns the text of the error that inserting a Topic throws, with the name of the violated constraint
async function readTopicInsertErrorText(topic: typeof topics.$inferInsert): Promise<string> {
	try {
		await db.insert(topics).values(topic)
	} catch (error) {
		return String(error instanceof Error ? error.cause : error)
	}
	throw new Error("The database accepted the Topic")
}
