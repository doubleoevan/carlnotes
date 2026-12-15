// the route a request's transaction is named by, a request passing through untouched if nothing traces it,
// the Server-Timing header outside production, and the request log line's counts and missed keys

import { afterEach, expect, spyOn, test } from "bun:test"
import { countCacheRead, countRequestStatement } from "@carlnotes/db/queryTracing"
import * as monitoring from "@carlnotes/server/monitoring"
import { safeLogAttributes } from "@carlnotes/server/monitoringOperations"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { Hono } from "hono"
import { toRequestLogLine, toRequestRoute, traceRequest } from "./requestTracing"

// put the test environment back after a test that pretends to be production
const restoreEnvSettings = saveEnvSettings(["NODE_ENV"])
afterEach(() => {
	restoreEnvSettings()
})

// an app routed like the api: a sub-app under a prefix, a parameterized route, the api's JSON 404,
// and the ui's catch-all, which renders a topic page and has no route for anything else
function createRoutedApp(requestRoutes: string[]): Hono {
	const faviconsRoute = new Hono().get("/favicons/:id", (context) => context.text("icon"))
	const topicsRoute = new Hono().get("/api/topics/:id", (context) => context.json({}))

	// the first middleware records each request's route once the rest of the chain has responded
	return (
		new Hono()
			.use(async (context, next) => {
				await next()
				requestRoutes.push(toRequestRoute(context))
			})
			// the routes, in the api's order
			.route("/api", faviconsRoute)
			.route("/", topicsRoute)
			.all("/api/*", (context) => context.json({ error: "not found" }, 404))
			.on(["GET", "HEAD"], "*", (context) => context.text("page", context.req.path.startsWith("/topics/") ? 200 : 404))
	)
}

// an api route by its pattern, a page by its route shape, and every page the ui has no route for by one name
test("a request is named by the route that responded", async () => {
	const requestRoutes: string[] = []
	const app = createRoutedApp(requestRoutes)

	// a nested api route, a parameterized one, an unknown api path, a page, and a bot's probe
	const paths = [
		"/api/favicons/abc",
		"/api/topics/abc?sort=new",
		"/api/nope",
		"/topics/5f3c/agents-weekly?ref=x",
		"/wp-admin/setup.php",
	]
	for (const path of paths) {
		await app.request(path)
	}
	expect(requestRoutes).toEqual(["/api/favicons/:id", "/api/topics/:id", "/api/*", "/topics/:id/:slug", "(not found)"])
})

// without Sentry nothing is traced, so the response is the handler's own
test("an untraced request runs as it is", async () => {
	const app = new Hono()
		.use(traceRequest)
		.get("/api/topics/:id", (context) => context.json({ topicId: context.req.param("id") }, 201))
	const response = await app.request("/api/topics/abc")
	expect(response.status).toBe(201)
	expect(await response.json()).toEqual({ topicId: "abc" })
})

// a podcast feed token's routes are named by their patterns, so a trace never includes the token
test("a podcast feed token never reaches a request's name", async () => {
	// an app that keeps the route that each request is named by
	const requestRoutes: string[] = []
	const app = new Hono()
		.use(async (context, next) => {
			await next()
			requestRoutes.push(toRequestRoute(context))
		})
		.get("/podcast-feeds/:tokenFile", (context) => context.text("feed"))
		.get("/api/podcast-feeds/:token/episodes/:id/:file", (context) => context.text("audio"))

	// the feed itself, then one of its podcast episode's files
	await app.request("/podcast-feeds/a-secret-token.xml")
	await app.request("/api/podcast-feeds/a-secret-token/episodes/episode-1/audio.mp3")
	expect(requestRoutes).toEqual(["/podcast-feeds/:tokenFile", "/api/podcast-feeds/:token/episodes/:id/:file"])
})

// outside production every request's response names its duration and its counts in the Server-Timing header
test("the Server-Timing header reports the request's counts outside production", async () => {
	// a handler that sends one statement and misses the cache once
	const app = new Hono().use(traceRequest).get("/api/topics/:id", (context) => {
		countRequestStatement("select 1")
		countCacheRead({ isHit: false, key: "topic-page:visitor:abc" })
		return context.json({})
	})
	const response = await app.request("/api/topics/abc")
	expect(response.headers.get("Server-Timing")).toMatch(
		/^total;dur=\d+, queries;desc="1", cache-hits;desc="0", cache-misses;desc="1"$/,
	)
})

// production keeps Sentry alone, so the header is absent
test("production sends no Server-Timing header", async () => {
	Bun.env.NODE_ENV = "production"
	const app = new Hono().use(traceRequest).get("/api/topics/:id", (context) => context.json({}))
	const response = await app.request("/api/topics/abc")
	expect(response.headers.get("Server-Timing")).toBeNull()
})

// the log line names the method, the route, the status, the duration, the counts, and each key that missed
test("the request log line names a cache miss by its key", () => {
	const requestReport = {
		method: "GET",
		route: "/api/rooms/mention-count",
		status: 200,
		durationMs: 12,
		queryCount: 1,
		cacheHitCount: 0,
		cacheMissCount: 1,
		missedCacheKeys: ["unseen-chat-mention-count:user-1"],
	}
	expect(toRequestLogLine(requestReport)).toBe(
		"GET /api/rooms/mention-count 200 12ms queries=1 hits=0 misses=1 missed=unseen-chat-mention-count:user-1",
	)
	expect(toRequestLogLine({ ...requestReport, cacheHitCount: 1, cacheMissCount: 0, missedCacheKeys: [] })).toBe(
		"GET /api/rooms/mention-count 200 12ms queries=1 hits=1 misses=0",
	)
})

test("unsampled requests count accepted, refused and failed responses without paths or poll noise", async () => {
	// count the outcome once without a query scope when production has no tracing client
	Bun.env.NODE_ENV = "production"
	const recordOperationSpy = spyOn(monitoring, "recordOperation").mockImplementation(() => {})
	try {
		// simulate accepted, refused and failed requests
		const testApp = new Hono()
			.use(traceRequest)
			.get("/api/topics/:id", (requestContext) => requestContext.body(null, 204))
			.get("/api/denied", (requestContext) => requestContext.body(null, 403))
			.get("/api/unavailable", (requestContext) => requestContext.body(null, 503))
			.get("*", (requestContext) => requestContext.body(null, 204))

		// exercise the routes alongside health and asset requests
		for (const requestPath of [
			"/api/topics/private?q=private",
			"/api/denied",
			"/api/unavailable",
			"/assets/private.js",
			"/api/health/ready",
		]) {
			await testApp.request(requestPath)
		}
		expect(
			recordOperationSpy.mock.calls.map(([operationName, operationOutcome]) => [operationName, operationOutcome]),
		).toEqual([
			["api_request", "succeeded"],
			["api_request", "rejected"],
			["api_request", "failed"],
		])
		for (const [operationName, operationOutcome, requestDurationMs] of recordOperationSpy.mock.calls) {
			expect(requestDurationMs).toBeGreaterThanOrEqual(0)
			expect(
				safeLogAttributes({ operation: operationName, outcome: operationOutcome, durationMs: requestDurationMs }),
			).toEqual({
				operation: operationName,
				outcome: operationOutcome,
				durationMs: requestDurationMs,
			})
		}
	} finally {
		recordOperationSpy.mockRestore()
	}
})
