// everything that a person can read from the api: each GET route, each public document and each reading MCP tool.
// a privacy test looks for a finding's text or a private repository's name in all of it

import { spyOn } from "bun:test"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { podcastFeedTokens } from "@carlnotes/db/schema/podcast"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import * as podcastEpisodeSettings from "@carlnotes/server/podcastEpisodeSettings"
import { and, eq, isNotNull } from "drizzle-orm"
import { apiRoute } from "../api"
import { documentsRoute } from "../documents"
import type { ToolCaller } from "../mcp/toolCaller"
import { type RegisteredToolHandler, toRegisteredTools, VISITOR } from "../mcp/toolTestFixtures"
import { signInAs } from "../testSession"
import { loadInspectionId, type TopicHistory } from "./topicHistoryTestFixtures"

// the ids and tokens that the routes and the tools are asked for
export type TestReadIds = {
	topicId: string
	inspectionId: string
	inspectionFindingId: string
	podcastEpisodeId: string
	topicPostId: string
	teamId: string
	// the private podcast address of the Topic's owner, and the person whose profile is read
	podcastFeedToken: string
	profileUserId: string
	offerToken: string
}

// what one read returned
export type TestRead = { readName: string; responseStatus: number; responseText: string }

// a stream never ends, a recap and an opener ask a model, and the others need a sign-in, GitHub or a provider key
const SKIPPED_PATH_PATTERN =
	/\/(events|recap|opener|modules)$|^\/api\/(auth|github-app|inspect-private|inspection-provider)\b/

/**
 * Returns the ids and tokens that the reads of a Topic with its history ask for.
 */
export async function loadTestReadIds({
	topicId,
	ownerId,
	offerToken,
	topicHistory: { owningTeamId, podcastEpisodeId },
}: {
	topicId: string
	ownerId: string
	offerToken: string
	topicHistory: TopicHistory
}): Promise<TestReadIds> {
	// the open finding
	const [openInspectionFindingRow] = await db
		.select({ id: inspectionFindings.id })
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), eq(inspectionFindings.status, "open")))

	// the published Topic Post and the podcast address
	const [topicPostRow] = await db
		.select({ id: topicPosts.id })
		.from(topicPosts)
		.where(and(eq(topicPosts.topicId, topicId), isNotNull(topicPosts.publishedAt)))
	const [podcastFeedTokenRow] = await db
		.select({ token: podcastFeedTokens.token })
		.from(podcastFeedTokens)
		.where(and(eq(podcastFeedTokens.topicId, topicId), eq(podcastFeedTokens.userId, ownerId)))

	// return the ids. if a row is missing, its read finds nothing and the tests of the owner's own reads fail
	return {
		topicId,
		inspectionId: await loadInspectionId(topicId),
		inspectionFindingId: openInspectionFindingRow?.id ?? "missing",
		podcastEpisodeId,
		topicPostId: topicPostRow?.id ?? "missing",
		teamId: owningTeamId,
		podcastFeedToken: podcastFeedTokenRow?.token ?? "missing",
		profileUserId: ownerId,
		offerToken,
	}
}

/**
 * Reads every route, document and reading tool as a signed-in person, or as a visitor if userId is null.
 * The searches look for each of the given texts.
 */
export async function readEveryRouteAndTool({
	userId,
	testReadIds,
	searchTexts,
}: {
	userId: string | null
	testReadIds: TestReadIds
	searchTexts: [string, ...string[]]
}): Promise<TestRead[]> {
	// sign the person in for every read, with podcasts turned on
	signInAs(userId)
	spyOn(podcastEpisodeSettings, "isPodcastEpisodeRecordingConfigured").mockReturnValue(true)

	// read a search once for each text, and any other route or tool once
	const toSearchTexts = (readName: string): string[] => (/search/.test(readName) ? searchTexts : [searchTexts[0]])

	// read every GET route
	const testReads: Promise<TestRead>[] = []
	for (const honoApp of [apiRoute, documentsRoute]) {
		const routePaths = new Set(honoApp.routes.filter(({ method }) => method === "GET").map(({ path }) => path))
		// leave out the streams and the other paths that the tests skip
		for (const routePath of routePaths) {
			if (!SKIPPED_PATH_PATTERN.test(routePath)) {
				testReads.push(
					...toSearchTexts(routePath).map((searchText) => readRoute({ honoApp, routePath, testReadIds, searchText })),
				)
			}
		}
	}

	// read the tools as an app that this person connected
	const toolCaller: ToolCaller = userId
		? { kind: "user", userId, plan: "free", clientName: "test-app", clientId: null }
		: VISITOR

	// call every tool that only reads
	for (const [toolName, { config, handler: toolHandler }] of toRegisteredTools(toolCaller)) {
		if (config.annotations?.readOnlyHint) {
			testReads.push(
				...toSearchTexts(toolName).map((searchText) => readTool({ toolName, toolHandler, testReadIds, searchText })),
			)
		}
	}
	return Promise.all(testReads)
}

/**
 * Returns the names of the reads whose text contains the given text.
 */
export function toReadNamesWithText(testReads: TestRead[], searchedText: string): string[] {
	return [
		...new Set(
			testReads.filter((testRead) => testRead.responseText.includes(searchedText)).map(({ readName }) => readName),
		),
	]
}

// read one GET route with its ids filled in.
// the two queries differ in the number of the first page and in the kind, because the routes differ in both
async function readRoute({
	honoApp,
	routePath,
	testReadIds,
	searchText,
}: {
	honoApp: Pick<typeof apiRoute, "request">
	routePath: string
	testReadIds: TestReadIds
	searchText: string
}): Promise<TestRead> {
	const now = Date.now()
	const sharedQueryFields = {
		q: searchText,
		prefix: searchText,
		ids: testReadIds.inspectionFindingId,
		from: new Date(now - 30 * DAY_MS).toISOString(),
		to: new Date(now + 30 * DAY_MS).toISOString(),
		season: "1",
		section: "topics",
	}
	const requestQueries = [
		{ ...sharedQueryFields, page: "0", kind: "post", id: testReadIds.topicPostId },
		{ ...sharedQueryFields, page: "1", kind: "security", week: toUtcDay(new Date(now)) },
	]

	// take the first query that the route accepts
	const requestPath = toRequestPath(routePath, testReadIds)
	for (const requestQuery of requestQueries) {
		const routeResponse = await honoApp.request(`${requestPath}?${new URLSearchParams(requestQuery)}`)
		if (routeResponse.status !== 400) {
			return { readName: routePath, responseStatus: routeResponse.status, responseText: await routeResponse.text() }
		}
	}

	// a route that refused both queries returned nothing
	return { readName: routePath, responseStatus: 400, responseText: "" }
}

// the path of a route with the id that belongs to each parameter
function toRequestPath(routePath: string, testReadIds: TestReadIds): string {
	const valueByPathParameter: Record<string, string> = {
		":season": "1",
		":episodeNumber": "1",
		":teamId": testReadIds.teamId,
		":userId": testReadIds.profileUserId,
		":topicId": testReadIds.topicId,
		":podcastEpisodeId": testReadIds.podcastEpisodeId,
		":token": testReadIds.offerToken,
		":tokenFile": `${testReadIds.podcastFeedToken}.xml`,
		":dashboardKind": "topicDashboard",
		":subjectId": testReadIds.profileUserId,
		":file": `${testReadIds.topicId}.svg`,
	}
	const idByPathSegment: Record<string, string> = {
		topics: testReadIds.topicId,
		inspections: testReadIds.inspectionId,
		"inspection-findings": testReadIds.inspectionFindingId,
		episodes: testReadIds.podcastEpisodeId,
		"topic-posts": testReadIds.topicPostId,
		topicPosts: testReadIds.topicPostId,
		teams: testReadIds.teamId,
		users: testReadIds.profileUserId,
	}

	// an id is named after the segment before it
	const pathSegments = routePath.split("/")
	const filledPathSegments = pathSegments.map((pathSegment, segmentIndex) => {
		const previousPathSegment = pathSegments[segmentIndex - 1] ?? ""

		// a parameter without a value of its own takes the id, and any other segment stays
		return pathSegment.startsWith(":")
			? (valueByPathParameter[pathSegment] ?? idByPathSegment[previousPathSegment] ?? "missing")
			: pathSegment
	})
	return filledPathSegments.join("/")
}

// read one tool with every argument that a reading tool can take
async function readTool({
	toolName,
	toolHandler,
	testReadIds,
	searchText,
}: {
	toolName: string
	toolHandler: RegisteredToolHandler
	testReadIds: TestReadIds
	searchText: string
}): Promise<TestRead> {
	const toolResult = await toolHandler({
		topic_id: testReadIds.topicId,
		inspection_finding_id: testReadIds.inspectionFindingId,
		topic_post_id: testReadIds.topicPostId,
		team_id: testReadIds.teamId,
		user_id: testReadIds.profileUserId,
		q: searchText,
		query: searchText,
	}).catch(String)
	return { readName: toolName, responseStatus: 200, responseText: JSON.stringify(toolResult) }
}
