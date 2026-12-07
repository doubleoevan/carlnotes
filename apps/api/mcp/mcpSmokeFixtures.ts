// the fixtures of the mcp smoke: one run's ids, the seeded owner and topic, the checks, the sdk client, and the cleanup

import { toNormalizedUsername } from "@carlnotes/contracts/usernames"
import { db } from "@carlnotes/db"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { sources, topics } from "@carlnotes/db/schema/topics"
import { accounts, oauthClients, users } from "@carlnotes/db/schema/users"
import { deleteUserLiteLLMKey } from "@carlnotes/models/litellm"
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { hashPassword } from "better-auth/crypto"
import { eq, inArray } from "drizzle-orm"
import { Hono } from "hono"
import { apiRoute } from "../api"
import type { AppEnv } from "../currentUser"
import { toAcceptedTermsFields } from "../testSession"
import { validateMcpOrigin } from "./origins"
import { mcpRoute } from "./server"
import { toResultText } from "./toolTestFixtures"

// one id per run, and every fixture id derives from it. parallel runs never collide
export const runId = `mcp-smoke-${Date.now()}-${Math.random().toString(36).slice(2)}`
export const ownerId = `${runId}-owner`
export const ownerEmail = `${ownerId}@example.com`
export const ownerPassword = `${runId}-password`
export const topicId = `${runId}-topic`
const resourceUrls = [1, 2, 3].map((index) => `https://example.test/${runId}/${index}`)

// both routes: every topic, and the one bound to the smoke's public topic
export const routePaths = ["/mcp", `/mcp/t/${topicId}`]

// each check prints its own line and counts its failure
export let failureCount = 0

// the standalone transport uses the same Origin guard as the composed production app
const guardedRoute = new Hono<AppEnv>()
	.use("/mcp", validateMcpOrigin)
	.use("/mcp/t/:topicId", validateMcpOrigin)
	.route("/", mcpRoute)

/** Prints a passed check's line, or counts a failed check and prints what it saw. */
export function check(label: string, isTestPassing: boolean, detail?: unknown): void {
	// print the pass, or count the failure and print what it saw
	if (isTestPassing) {
		console.log(`  ok  ${label}`)
		return
	}
	failureCount += 1
	console.error(`FAIL  ${label}`, detail ?? "")
}

/** Reads structured tool content, with JSON text support for older tools. */
export function toResultJson<Shape>(toolResult: unknown): Shape {
	const structuredContent = (toolResult as { structuredContent?: unknown }).structuredContent
	return (structuredContent ?? JSON.parse(toResultText(toolResult))) as Shape
}

// the page read_topic_feed returns
export type FeedPage = { items: { findingId: string; isConsumed?: boolean }[] }

// the page list_topics returns
export type TopicPage = {
	items: { topicId: string; image: unknown; sources: { sourceId: string; label: string }[] }[]
}

/** Seeds a public topic with enough findings to be shown, owned by a user who can sign in. */
export async function seed(): Promise<void> {
	// give the isolated owner room for the public, private, large-feed, and newly created topics
	await db.insert(users).values({
		id: ownerId,
		name: ownerId,
		email: ownerEmail,
		username: ownerId,
		usernameNormalized: ownerId,
		plan: "plus",
		...toAcceptedTermsFields(),
	})
	// the owner's password login
	await db.insert(accounts).values({
		userId: ownerId,
		accountId: ownerId,
		providerId: "credential",
		password: await hashPassword(ownerPassword),
	})

	// insert the public topic with the web search every topic has
	await db
		.insert(topics)
		.values({ id: topicId, ownerId, name: `${runId} topic`, prompt: "smoke", visibility: "public" })
	await db.insert(sources).values({ topicId, kind: "search" })

	// insert three resources and a finding for each
	await db
		.insert(resources)
		.values(resourceUrls.map((url, index) => ({ url, kind: "read" as const, title: `Finding ${index + 1}` })))
	await insertShownFindings({ findingTopicId: topicId, scanOwnerId: ownerId })
}

/**
 * Inserts a succeeded scan and a finding for each of the run's resources, the minimum a public topic needs to be shown.
 * The resources are the ones seed inserts.
 */
export async function insertShownFindings({
	findingTopicId,
	scanOwnerId,
}: {
	findingTopicId: string
	scanOwnerId: string
}): Promise<void> {
	// the scan the findings were found in
	const [scan] = await db
		.insert(scans)
		.values({ topicId: findingTopicId, ownerId: scanOwnerId, status: "succeeded" })
		.returning({ id: scans.id })
	if (!scan) {
		throw new Error("could not seed a scan")
	}

	// the run's resources, in the order of their urls
	const resourceRows = await db
		.select({ id: resources.id, url: resources.url })
		.from(resources)
		.where(inArray(resources.url, resourceUrls))
	resourceRows.sort((first, second) => resourceUrls.indexOf(first.url) - resourceUrls.indexOf(second.url))

	// a finding for each resource, each less relevant than the one before
	await db.insert(findings).values(
		resourceRows.map((resourceRow, index) => ({
			topicId: findingTopicId,
			resourceId: resourceRow.id,
			scanId: scan.id,
			foundScanId: scan.id,
			relevanceScore: 0.9 - index * 0.1,
			relevanceExplanation: `Why finding ${index + 1} matters to ${runId}.`,
		})),
	)
}

/**
 * Deletes the LiteLLM key that the created topic's first scan may have created for the user, then every fixture.
 * The user delete cascades through the topic.
 */
export async function cleanUp(registeredClientId: string): Promise<void> {
	try {
		await deleteUserLiteLLMKey(ownerId)
	} finally {
		// remove database fixtures even when the model service cannot delete its key
		await db.delete(users).where(eq(users.id, ownerId))
		await db.delete(resources).where(inArray(resources.url, resourceUrls))
		if (registeredClientId) {
			await db.delete(oauthClients).where(eq(oauthClients.clientId, registeredClientId))
		}
	}
}

/** Inserts an account named by its id, with the id as its name and username. */
export async function insertSmokeUser(userId: string): Promise<void> {
	await db.insert(users).values({
		id: userId,
		name: userId,
		email: `${userId}@example.com`,
		username: userId,
		usernameNormalized: toNormalizedUsername(userId),
	})
}

/** Returns an sdk client for one route. Its transport fetches from the hono app in-process. */
export function toClient(
	path: string,
	accessToken?: string,
): { client: Client; transport: StreamableHTTPClientTransport } {
	const transport = new StreamableHTTPClientTransport(new URL(`http://carlnotes.test${path}`), {
		fetch: async (url, init) => guardedRoute.request(url, init),
		requestInit: accessToken ? { headers: { authorization: `Bearer ${accessToken}` } } : undefined,
	})
	return { client: new Client({ name: "mcp-smoke", version: "1.0.0" }), transport }
}

/** Sends a request through the guarded transport without requiring successful SDK initialization. */
export async function mcpRequest(path: string, init: RequestInit): Promise<Response> {
	return guardedRoute.request(`http://carlnotes.test${path}`, init)
}

/** Sends one request through the api tree, which has the session middleware and the forced consent. */
export async function apiRequest(path: string, init?: RequestInit): Promise<Response> {
	return apiRoute.request(`http://carlnotes.test${path}`, init)
}

/** Runs checks on a connected client for a route, as the account or a visitor, and always closes it. */
export async function withClient(
	routePath: string,
	accessToken: string | undefined,
	checkClient: (client: Client) => Promise<void>,
): Promise<void> {
	const { client, transport } = toClient(routePath, accessToken)
	try {
		await client.connect(transport)
		await checkClient(client)
	} finally {
		// release the sdk transport after each route
		await client.close()
	}
}
