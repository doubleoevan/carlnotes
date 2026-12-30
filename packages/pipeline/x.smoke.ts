// a live smoke test the owner runs by hand for X
// so both halves stay proven. run it with: bun run smoke:x. it needs X_API_BEARER_TOKEN set

import { db } from "@carlnotes/db"
import { sources, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { shutdownTelemetry, startTelemetry } from "@carlnotes/models/telemetry"
import { eq } from "drizzle-orm"
import type { Source } from "./ingest/ingester"
import { MAX_TWEETS_PER_SOURCE, readHandle, xIngester } from "./ingest/x"

// Match the test Topic to the technology news account it follows.
const TOPIC_CONTEXT = "Technology news, startups and AI tools for developers."

// Use a daily newsroom so a week between product announcements does not empty the live search.
const X_HANDLE = "TechCrunch"

// a real account that has never posted, which a model can invent its way onto
const DORMANT_HANDLE = "notarealacct99"

// one id per run, so the seeded owner's email and username cannot collide with an earlier run's
const runId = Date.now()

// Create the owner first so a failure while seeding the Topic still runs cleanup.
async function seedTestOwner(): Promise<string> {
	const [user] = await db
		.insert(users)
		.values({
			name: "x-smoke",
			email: `x-smoke+${runId}@example.test`,
			username: `x-smoke-${runId}`,
			usernameNormalized: `xsmoke${runId}`,
		})
		.returning({ id: users.id })
	// Keep the exact owner ID for cleanup.
	if (!user) {
		throw new Error("failed to seed user")
	}
	return user.id
}

// Follow a real news account on a temporary Topic.
async function seedTestSource(ownerId: string): Promise<Source> {
	const [topic] = await db
		.insert(topics)
		.values({ ownerId, name: "Technology news X smoke", prompt: TOPIC_CONTEXT })
		.returning({ id: topics.id })
	if (!topic) {
		throw new Error("failed to seed topic")
	}

	// an x source naming the account it follows
	const [source] = await db
		.insert(sources)
		.values({ topicId: topic.id, kind: "x", config: { handle: X_HANDLE } })
		.returning()
	if (!source) {
		throw new Error("failed to seed source")
	}

	return source
}

// run the X ingester and the handle check for source suggestion, then print a report
async function check(source: Source): Promise<boolean> {
	// run the ingester. it reads the configured handle's recent tweets as "read" Resources
	const { resources, costDollars, fallbackMode } = await xIngester(source)

	// confirm the lookup that source suggestion leans on tells a real posting account from one that nobody holds
	const isRealHandleKept = await isConfirmed(X_HANDLE)
	const isMissingHandleDropped = !(await isConfirmed("zzznosuchacct"))
	const isDormantHandleDropped = !(await isConfirmed(DORMANT_HANDLE))

	// summarize what came back: the urls, the kinds, and the snippets the tweets included
	const tweetUrlPattern = /^https:\/\/x\.com\/[^/]+\/status\/\d+$/
	const resourcesAreTweetUrls = resources.every((resource) => tweetUrlPattern.test(resource.url))
	const resourcesAreReadKind = resources.every((resource) => resource.kind === "read")
	const resourcesWithSnippet = resources.filter((resource) => (resource.snippet ?? "").trim().length > 0)

	// print the smoke test report
	console.log("\n=== x smoke report ===")
	console.log(`handle          : @${X_HANDLE}`)
	console.log(`resources       : ${resources.length} (limit ${MAX_TWEETS_PER_SOURCE})`)
	console.log(`with snippet    : ${resourcesWithSnippet.length}`)
	console.log(`cost (reads $)  : ${costDollars}`)
	console.log(`fallback mode   : ${fallbackMode ?? "none"}`)

	// print a sample resource when the read returned anything
	if (resources[0]) {
		console.log(`sample url      : ${resources[0].url}`)
		console.log(`sample title    : ${resources[0].title}`)
		console.log(`sample snippet  : ${resources[0].snippet?.slice(0, 120)}`)
	}

	// the smoke test assertions
	const results: [string, boolean][] = [
		["read the handle's tweets", resources.length > 0],
		["every resource is a tweet url", resourcesAreTweetUrls],
		["every resource is a read kind", resourcesAreReadKind],
		["held the per-source read limit", resources.length <= MAX_TWEETS_PER_SOURCE],
		["cost is positive", costDollars > 0],
		["no fallback mode", fallbackMode === undefined],
		["a real posting handle is confirmed", isRealHandleKept],
		["a handle nobody holds is dropped", isMissingHandleDropped],
		["a handle that never posted is dropped", isDormantHandleDropped],
	]

	// print each check and return the overall result
	let allPass = true
	for (const [label, pass] of results) {
		console.log(`${pass ? "PASS" : "FAIL"}  ${label}`)
		allPass = allPass && pass
	}
	return allPass
}

// whether the lookup confirms this handle, which is what decides a suggestion's fate
async function isConfirmed(handle: string): Promise<boolean> {
	// a rejection is printed instead of ignored, so a rate limit does not read as a missing account
	try {
		await readHandle(handle)
		return true
	} catch (error) {
		console.log(`  ${handle} was not confirmed: ${String(error)}`)
		return false
	}
}

// seed the test data and run the checks, then always delete the fake owner. the delete cascades to the topic and source
async function smokeTest(): Promise<number> {
	const ownerId = await seedTestOwner()
	// Remove the owner and its dependent rows even if setup or the live provider fails.
	try {
		const source = await seedTestSource(ownerId)
		const isPassed = await check(source)
		// Report the result before deleting the temporary data.
		console.log(`\n=== smoke ${isPassed ? "PASSED" : "FAILED"} ===`)
		return isPassed ? 0 : 1
	} finally {
		await db.delete(users).where(eq(users.id, ownerId))
	}
}

// run the smoke test, computing the exit code instead of exiting early so telemetry can flush first
startTelemetry()
let exitCode: number
try {
	exitCode = await smokeTest()
} catch (error) {
	console.error(error)
	exitCode = 1
}

// flush telemetry, then report the outcome as the exit code
await shutdownTelemetry()
process.exitCode = exitCode
