// a live smoke test: an inspection Topic's owner reads its page, its findings, a finding and its fix prompt, its report
// card, its Binder, its podcast episode, and its MCP tool results, and none of them returns a ciphertext. it reads the
// newest dev inspection Topic that has a published podcast episode and writes nothing.
// bun run smoke:inspection-encryption runs it
import { afterAll, expect, test } from "bun:test"
import { connectionPool, db } from "@carlnotes/db"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, desc, eq, isNotNull } from "drizzle-orm"
import { Hono } from "hono"
import type { AppEnv } from "../currentUser"
import { toRegisteredTools } from "../mcp/toolTestFixtures"
import { podcastEpisodesRoute } from "../podcast/podcastEpisodes"
import { toSignedInApp } from "../testSession"
import { topicMemoriesRoute } from "../topic/topicMemoriesRoute"
import { topicsRoute } from "../topic/topicsRoute"
import { fixPromptRoute } from "./fixPromptRoute"
import { inspectionFindingsRoute } from "./inspectionFindingsRoute"
import { inspectionReportCardRoute } from "./inspectionReportCardRoute"

// the marker that starts every ciphertext the app writes, under a key id or before key ids
const CIPHERTEXT_PATTERN = /enc[12]:/

// the newest inspection Topic with a succeeded Inspection and a published podcast episode, and its owner and plan
const [smokeTopic] = await db
	.select({
		topicId: topics.id,
		ownerId: users.id,
		plan: users.plan,
		podcastEpisodeId: podcastEpisodes.id,
		season: podcastEpisodes.season,
		episodeNumber: podcastEpisodes.episodeNumber,
	})
	.from(topics)
	.innerJoin(users, eq(users.id, topics.ownerId))
	.innerJoin(inspections, and(eq(inspections.topicId, topics.id), eq(inspections.status, "succeeded")))
	.innerJoin(podcastEpisodes, and(eq(podcastEpisodes.topicId, topics.id), eq(podcastEpisodes.status, "published")))
	.where(isNotNull(topics.inspectionKind))
	.orderBy(desc(podcastEpisodes.publishedAt))
	.limit(1)

// a dev database with no such Topic has nothing to read
if (!smokeTopic) {
	throw new Error("no inspection Topic has a succeeded Inspection and a published podcast episode")
}

// one of its findings
const [smokeFinding] = await db
	.select({ findingId: inspectionFindings.id })
	.from(inspectionFindings)
	.where(eq(inspectionFindings.topicId, smokeTopic.topicId))
	.limit(1)
if (!smokeFinding) {
	throw new Error("the inspection Topic has no finding")
}

// the routes the owner reads, signed in as the owner, and the owner as an MCP tool caller
const ownerApp = toSignedInApp(
	new Hono<AppEnv>()
		.route("/", topicsRoute)
		.route("/", inspectionFindingsRoute)
		.route("/", fixPromptRoute)
		.route("/", inspectionReportCardRoute)
		.route("/", topicMemoriesRoute)
		.route("/", podcastEpisodesRoute),
	smokeTopic.ownerId,
)
const registeredTools = toRegisteredTools({
	kind: "user",
	userId: smokeTopic.ownerId,
	plan: smokeTopic.plan,
	clientName: "smoke",
	clientId: null,
})

// the Topic's, the finding's, and the podcast episode's paths
const { topicId, podcastEpisodeId, season, episodeNumber } = smokeTopic
const findingPath = `/topics/${topicId}/inspection-findings/${smokeFinding.findingId}`
const ROUTE_PATHS = [
	`/topics/${topicId}`,
	`/topics/${topicId}/page`,
	`/topics/${topicId}/inspection-findings`,
	findingPath,
	`${findingPath}/fix-prompt`,
	`/topics/${topicId}/inspection-report-card`,
	`/topics/${topicId}/journal`,
	`/topics/${topicId}/episodes?season=${season}`,
	`/topics/${topicId}/episodes/${season}/${episodeNumber}`,
	`/episodes/${podcastEpisodeId}`,
	`/episodes/${podcastEpisodeId}/chapters.json`,
	`/episodes/${podcastEpisodeId}/transcript.html`,
]

// the MCP tools the owner calls, each with its arguments
const TOOL_CALLS: [string, Record<string, unknown>][] = [
	["read_inspection_findings", { topic_id: topicId }],
	["read_inspection_report_card", { topic_id: topicId }],
	["read_fix_prompt", { inspection_finding_id: smokeFinding.findingId }],
	["read_topic_memories", { topic_id: topicId }],
]

// close the database connection after the last check
afterAll(async () => {
	await connectionPool.end()
})

test.each(ROUTE_PATHS)("GET %s returns no ciphertext", async (routePath) => {
	const response = await ownerApp.request(routePath)
	expect(response.status).toBe(200)
	expect(await response.text()).not.toMatch(CIPHERTEXT_PATTERN)
})

test.each(TOOL_CALLS)("%s returns no ciphertext", async (toolName, toolArguments) => {
	const handler = registeredTools.get(toolName)?.handler
	if (!handler) {
		throw new Error(`${toolName} is not registered`)
	}

	// the result succeeds and holds no ciphertext
	const toolResult = await handler(toolArguments)
	expect(toolResult.isError ?? false).toBe(false)
	expect(JSON.stringify(toolResult)).not.toMatch(CIPHERTEXT_PATTERN)
})
