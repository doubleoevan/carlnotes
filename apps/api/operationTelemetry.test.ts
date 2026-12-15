import { expect, spyOn, test } from "bun:test"
import { toReportedPath } from "@carlnotes/contracts/reportedPath"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as analytics from "@carlnotes/server/analytics"
import * as github from "@carlnotes/server/githubApp"
import * as monitoring from "@carlnotes/server/monitoring"
import { Hono } from "hono"
import { apiRoute } from "./api"
import { afterAuthRequest } from "./authHooks"
import type { AppEnv } from "./currentUser"
import { githubAppWebhook } from "./inspection/githubAppWebhook"
import * as clients from "./mcp/oauthClientNames"
import { toRegisteredTools, USER, VISITOR } from "./mcp/toolTestFixtures"
import { acceptedEventByRoute, operationTelemetry } from "./operationTelemetry"
import { releasesRoute } from "./releases"
import { toSignedInApp } from "./testSession"

const telemetryGuide = await Bun.file(new URL("../docs/telemetry-coverage.md", import.meta.url)).text()
const inventoryNames = (namePattern: RegExp): string[] =>
	[...telemetryGuide.matchAll(namePattern)].map((nameMatch) => nameMatch[1] ?? "").sort()

test("the inventory covers the registered API writes and both MCP transports", () => {
	const authRoutes = apiRoute.routes.filter((apiRouteDefinition) => apiRouteDefinition.path === "/api/auth/*")
	expect(new Set(authRoutes.map((apiRouteDefinition) => apiRouteDefinition.method))).toEqual(new Set(["GET", "POST"]))
	expect(telemetryGuide).toContain("GET and POST `/api/auth/*`")
	const writeRoutes = new Set(
		[...apiRoute.routes, ...releasesRoute.routes]
			.filter(
				(registeredRoute) =>
					["POST", "PATCH", "DELETE", "PUT"].includes(registeredRoute.method) && registeredRoute.path !== "/api/auth/*",
			)
			.map((registeredRoute) => `${registeredRoute.method} ${registeredRoute.path}`),
	)
	const documentedWrites = inventoryNames(/`((?:POST|PUT|DELETE|PATCH) \/api\/[^`]+)`/g)
	expect([...writeRoutes].sort()).toEqual(documentedWrites)
	const registeredRoutes = new Set(
		[...apiRoute.routes, ...releasesRoute.routes].map(
			(registeredRoute) => `${registeredRoute.method} ${registeredRoute.path}`,
		),
	)
	expect(Object.keys(acceptedEventByRoute).filter((routeKey) => !registeredRoutes.has(routeKey))).toEqual([])

	// preserve every registered operation while discarding dynamic values and query strings
	for (const routeKey of Object.keys(acceptedEventByRoute)) {
		const requestPath = routeKey.slice(routeKey.indexOf(" ") + 1)
		const sampleRequestPath = requestPath.replace(/:[^/]+/g, "private-value")
		expect(toReportedPath(`${sampleRequestPath}?q=private`), routeKey).toBe(requestPath.replace(/:[^/]+/g, ":id"))
	}
	const registeredToolNames = new Set(
		[USER, VISITOR].flatMap((toolCaller) => [
			...toRegisteredTools(toolCaller).keys(),
			...toRegisteredTools(toolCaller, "topic").keys(),
		]),
	)
	expect([...registeredToolNames].sort()).toEqual(inventoryNames(/^\| MCP `(\w+)`/gm))
})

test("the matching Hono handler records only accepted requests, with no body, query or path IDs", async () => {
	// capture account and visitor events separately
	const trackUserEventSpy = spyOn(analytics, "trackEvent").mockImplementation(() => {})
	const trackVisitorEventSpy = spyOn(analytics, "trackVisitorEvent").mockImplementation(() => {})
	try {
		// mount one write and one public read
		const testApp = new Hono<AppEnv>()
			.use(operationTelemetry)
			.patch("/api/teams/:id", (requestContext) =>
				requestContext.body(null, requestContext.req.query("deny") ? 403 : 204),
			)
			.get("/api/news", (requestContext) => requestContext.json({}))

		// confirm a rejected update sends nothing
		const signedInApp = toSignedInApp(testApp, "user")
		await signedInApp.request("/api/teams/secret?deny=1", { method: "PATCH" })
		expect(trackUserEventSpy).not.toHaveBeenCalled()

		// check the accepted update for private fields
		await signedInApp.request("/api/teams/secret?q=secret", { method: "PATCH", body: "secret" })
		expect(trackUserEventSpy).toHaveBeenCalledTimes(1)
		expect(trackUserEventSpy.mock.calls[0]?.[0]).toBe("team_updated")
		expect(JSON.stringify(trackUserEventSpy.mock.calls)).not.toContain("secret")

		// attribute a public read to a visitor
		await testApp.request("/api/news?query=secret")
		expect(trackVisitorEventSpy.mock.calls).toEqual([["news_requested", { entryPoint: "api" }]])
	} finally {
		// restore both senders
		trackUserEventSpy.mockRestore()
		trackVisitorEventSpy.mockRestore()
	}
})

test("media redirects count without the signed URL, token or IDs", async () => {
	// use the redirect response from audio and video delivery
	const trackVisitorEventSpy = spyOn(analytics, "trackVisitorEvent").mockImplementation(() => {})
	try {
		for (const [routePattern, expectedEvent] of Object.entries(acceptedEventByRoute)) {
			if (expectedEvent !== "media_requested") {
				continue
			}
			// replace route parameters with private fixture values
			const requestPath = routePattern.slice(4)
			const testApp = new Hono<AppEnv>()
				.use(operationTelemetry)
				.get(requestPath, (requestContext) =>
					requestContext.redirect("https://cdn.example.org/private?signature=private"),
				)
			await testApp.request(requestPath.replace(/:[^/]+/g, "private"))
		}

		// keep account and document redirects outside media attribution
		await new Hono<AppEnv>()
			.use(operationTelemetry)
			.get("/api/news", (requestContext) => requestContext.redirect("/login"))
			.request("/api/news")
		// assert that all seven media routes omit delivery details
		expect(trackVisitorEventSpy.mock.calls).toEqual(
			Array.from({ length: 7 }, () => ["media_requested", { entryPoint: "api" }]),
		)
	} finally {
		trackVisitorEventSpy.mockRestore()
	}
})

test("all accepted-request patterns suppress errors and send one bounded outcome on success", async () => {
	// match the production Hono patterns with synthetic responses for both analytics populations
	const trackUserEventSpy = spyOn(analytics, "trackEvent").mockImplementation(() => {})
	const trackBotEventSpy = spyOn(analytics, "trackBotEvent").mockImplementation(() => {})
	const trackVisitorEventSpy = spyOn(analytics, "trackVisitorEvent").mockImplementation(() => {})
	try {
		// check every registered request pattern
		for (const [routePattern, expectedEvent] of Object.entries(acceptedEventByRoute)) {
			const [requestMethod, routePatternPath] = routePattern.split(" ")
			if (!requestMethod || !routePatternPath) {
				throw Error("Invalid operation pattern")
			}

			// substitute private values for the route parameters
			const requestPath = routePatternPath.replace(/:[^/]+/g, "sensitive")
			const testApp = new Hono<AppEnv>()
				.use(operationTelemetry)
				.on(requestMethod, routePatternPath, (requestContext) =>
					requestContext.body(null, requestContext.req.query("deny") ? 403 : 200),
				)
			const signedInApp = toSignedInApp(testApp, "account")
			const capturedEvents = (): (readonly unknown[])[] => [
				...trackUserEventSpy.mock.calls,
				...trackBotEventSpy.mock.calls,
				...trackVisitorEventSpy.mock.calls,
			]

			// reject the first request without a product event
			await signedInApp.request(`${requestPath}?deny=1`, { method: requestMethod })
			expect(capturedEvents()).toHaveLength(0)

			// verify the accepted request emits just its named event
			await signedInApp.request(`${requestPath}?q=sensitive`, { method: requestMethod })
			expect(capturedEvents().map((eventArguments) => eventArguments[0])).toEqual([expectedEvent])
			expect(JSON.stringify(capturedEvents())).not.toContain("sensitive")

			// isolate the next route from these captures
			trackUserEventSpy.mockClear()
			trackBotEventSpy.mockClear()
			trackVisitorEventSpy.mockClear()
		}
	} finally {
		// restore the three analytics senders
		trackUserEventSpy.mockRestore()
		trackBotEventSpy.mockRestore()
		trackVisitorEventSpy.mockRestore()
	}
})

test("distinguish rejected operations from failed ones", async () => {
	// keep the same route for both responses
	const recordOperationSpy = spyOn(monitoring, "recordOperation").mockImplementation(() => {})
	try {
		const testApp = new Hono<AppEnv>()
			.use(operationTelemetry)
			.patch("/api/teams/:id", (requestContext) =>
				requestContext.body(null, requestContext.req.query("deny") ? 403 : 500),
			)
		await testApp.request("/api/teams/team?deny=1", { method: "PATCH" })
		await testApp.request("/api/teams/team", { method: "PATCH" })
		expect(
			recordOperationSpy.mock.calls.map(([operationName, operationOutcome]) => [operationName, operationOutcome]),
		).toEqual([
			["team_updated", "rejected"],
			["team_updated", "failed"],
		])
	} finally {
		recordOperationSpy.mockRestore()
	}
})

test("count a claimed GitHub push once across retries and ignore a ping", async () => {
	// accept only the signed fixture and claim its delivery once
	const verifyDeliverySpy = spyOn(github, "isGitHubAppDelivery").mockReturnValue(true)
	const trackBotEventSpy = spyOn(analytics, "trackBotEvent").mockImplementation(() => {})

	// return one database claim across both submissions
	let isDeliveryClaimed = false
	stubConnectionPool(({ text: deliveryQueryText }) => {
		if (deliveryQueryText.startsWith("insert") && !isDeliveryClaimed) {
			isDeliveryClaimed = true
			return [["delivery"]]
		}
		return []
	})

	// submit a ping and replay a default-branch push
	try {
		const testApp = new Hono<AppEnv>().use(operationTelemetry).post("/api/webhooks/github-app", githubAppWebhook)
		for (const webhookEvent of ["ping", "push", "push"]) {
			const webhookResponse = await testApp.request("/api/webhooks/github-app", {
				method: "POST",
				headers: { "x-github-delivery": "delivery", "x-github-event": webhookEvent },
				body: JSON.stringify({
					installation: { id: 1 },
					repository: { id: 2, default_branch: "main" },
					ref: "refs/heads/main",
				}),
			})
			expect(webhookResponse.status).toBe(200)
		}

		// verify one committed action without the payload
		expect(trackBotEventSpy.mock.calls).toEqual([
			["github_app_webhook_processed", "webhook", { entryPoint: "webhook", kind: "push" }],
		])
	} finally {
		verifyDeliverySpy.mockRestore()
		trackBotEventSpy.mockRestore()
		restoreConnectionPool()
	}
})

test("verification, signed consent and authorization code redirects can succeed without creating a session", async () => {
	const trackVisitorEventSpy = spyOn(analytics, "trackVisitorEvent").mockImplementation(() => {})
	try {
		// exercise both response redirects and the thrown redirect returned by Better Auth
		for (const [authPath, redirectLocation] of [
			["/verify-email", "/account"],
			["/verify-email", "/account?error=expired"],
			["/oauth2/authorize", "/login?next=private"],
			["/oauth2/authorize", "/mcp/consent?sig=private"],
			["/oauth2/authorize", "https://client.example.org/callback?code=private"],
			["/oauth2/authorize", "https://client.example.org/callback?code=private&error=denied"],
			["/oauth2/authorize", "/login?code=private"],
			["/oauth2/authorize", "/mcp/consent?sig=private&error=denied"],
		] as const) {
			const responseHeaders = new Headers({ location: redirectLocation })
			const authResult =
				authPath === "/verify-email"
					? new Response(null, { status: 302, headers: responseHeaders })
					: Object.assign(Error("redirect"), { statusCode: 302 })

			// exercise the hook with no new user session
			const authRequest = { path: authPath, body: {}, context: { returned: authResult, responseHeaders } }
			await afterAuthRequest(authRequest as unknown as Parameters<typeof afterAuthRequest>[0])
		}

		// exclude the consent signature and every rejected redirect
		expect(trackVisitorEventSpy.mock.calls).toEqual([
			["email_verified", { entryPoint: "api" }],
			["oauth_operation_completed", { entryPoint: "api" }],
			["oauth_operation_completed", { entryPoint: "api" }],
		])
	} finally {
		trackVisitorEventSpy.mockRestore()
	}
})

test("record a connected app only after a successful authorization code exchange", async () => {
	// use a registered name on both the refused and accepted token requests
	const loadClientNameSpy = spyOn(clients, "loadOAuthClientName").mockResolvedValue("test")
	const trackBotEventSpy = spyOn(analytics, "trackBotEvent").mockImplementation(() => {})
	try {
		for (const responseStatus of [401, 200]) {
			const oauthRequest = {
				path: "/oauth2/token",
				body: { client_id: "test", grant_type: "authorization_code" },
				context: { returned: new Response(null, { status: responseStatus }) },
			}
			await afterAuthRequest(oauthRequest as unknown as Parameters<typeof afterAuthRequest>[0])
		}

		// avoid even looking up the client after a refused exchange
		expect(loadClientNameSpy).toHaveBeenCalledTimes(1)
		expect(trackBotEventSpy.mock.calls.map(([botEventName]) => botEventName)).toEqual(["mcp_connected"])
	} finally {
		trackBotEventSpy.mockRestore()
		loadClientNameSpy.mockRestore()
	}
})
