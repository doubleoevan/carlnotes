// the chat and query-plan checks need Topic Findings and vectors that survive other suites' cleanup.
// with --migrate-only the script seeds nothing. the isolated Inspection suites create their own rows
import { fileURLToPath } from "node:url"
import { connectionPool } from "@carlnotes/db"
import { saveTopicVectors } from "@carlnotes/pipeline/meanVectors"
import { seedTestData as seedPodcastEpisode } from "@carlnotes/pipeline/podcast/podcastEpisodeSmokeFixtures"
import { $ } from "bun"

// Reject a development or production connection before applying migrations or writing fixtures.
const database = new URL(Bun.env.DATABASE_URL ?? "")
if (
	database.hostname !== "postgres" ||
	database.pathname !== "/carlnotes_smoke" ||
	!/^127\.0\.0\.1:\d+\/v1$/.test(Bun.env.DATABASE_WS_PROXY ?? "")
) {
	throw new Error("Expected a workflow's local PostgreSQL service and loopback proxy")
}

// The migrator closes its pool, so run it separately before seeding the three Topics used in ranking.
const migrationScript = fileURLToPath(new URL("../packages/db/migrate.ts", import.meta.url))
await $`bun ${migrationScript}`
const topicCount = Bun.argv.includes("--migrate-only") ? 0 : 3
try {
	for (let index = 0; index < topicCount; index++) {
		// Each fixture already has a podcast episode vector and embedded resources.
		const { topicId } = await seedPodcastEpisode()
		if (!(await saveTopicVectors(topicId))) {
			throw new Error("The smoke Topic has no vector for related searches")
		}
	}
} finally {
	await connectionPool.end()
}
