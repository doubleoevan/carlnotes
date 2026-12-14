// inspection provider route tests: a saved change, a json content type in capitals, the generic rejection of a body
// the contract rejects, a non-json request, malformed json, and a request with no session
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import * as inspectionConnection from "@carlnotes/pipeline/inspections/inspectionConnection"
import { testClient } from "hono/testing"
import { toJsonRequest, toSignedInApp } from "../testSession"
import { inspectionConnectionRoute } from "./inspectionConnectionRoute"

// put the spied functions back after each test
afterEach(() => {
	mock.restore()
})

// count every request under the rate limit without Redis
function stubRateLimit(): void {
	spyOn(redisRateLimits, "incrementRateLimitWindow").mockResolvedValue({ count: 1, resetAt: 0 })
}

test("saves a change the contract accepts", async () => {
	// remove the connection, which needs no billing check
	stubRateLimit()
	const changeSpy = spyOn(inspectionConnection, "changeInspectionConnection").mockResolvedValue(undefined)
	const app = toSignedInApp(inspectionConnectionRoute, "user-1")
	const connectionResponse = await app.request("/inspection-provider", toJsonRequest({ action: "remove", version: 3 }))

	// the route saves the parsed change for the signed-in owner
	expect(connectionResponse.status).toBe(200)
	expect(await connectionResponse.json()).toEqual({ saved: true })
	expect(changeSpy).toHaveBeenCalledWith("user-1", { action: "remove", version: 3 })
})

test("rejects a body the contract rejects with no validation details", async () => {
	// send a credential-shaped body with an unknown action
	stubRateLimit()
	const changeSpy = spyOn(inspectionConnection, "changeInspectionConnection").mockResolvedValue(undefined)
	const app = toSignedInApp(inspectionConnectionRoute, "user-1")
	const connectionResponse = await app.request(
		"/inspection-provider",
		toJsonRequest({ action: "steal", credential: "sk-1" }),
	)

	// the response names no field and echoes nothing
	expect(connectionResponse.status).toBe(400)
	expect(await connectionResponse.json()).toEqual({ error: "Check your provider settings." })
	expect(changeSpy).not.toHaveBeenCalled()
})

test("saves a json change whose content type is in capitals", async () => {
	// a media type is case-insensitive, so the route reads it as json
	stubRateLimit()
	const changeSpy = spyOn(inspectionConnection, "changeInspectionConnection").mockResolvedValue(undefined)
	const app = toSignedInApp(inspectionConnectionRoute, "user-1")
	const connectionResponse = await app.request("/inspection-provider", {
		method: "POST",
		headers: { "Content-Type": "Application/JSON; charset=UTF-8" },
		body: JSON.stringify({ action: "remove", version: 3 }),
	})

	// the change is saved as if the type were lowercase
	expect(connectionResponse.status).toBe(200)
	expect(changeSpy).toHaveBeenCalledWith("user-1", { action: "remove", version: 3 })
})

test("rejects a request that is not json", async () => {
	stubRateLimit()
	const app = toSignedInApp(inspectionConnectionRoute, "user-1")
	const connectionResponse = await app.request("/inspection-provider", { method: "POST", body: "action=remove" })
	expect(connectionResponse.status).toBe(415)
	expect(await connectionResponse.json()).toEqual({ error: "Use JSON." })
})

test("rejects malformed json without echoing the body", async () => {
	stubRateLimit()
	const app = toSignedInApp(inspectionConnectionRoute, "user-1")
	const connectionResponse = await app.request("/inspection-provider", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: '{"credential":"sk-secret"',
	})
	expect(connectionResponse.status).toBe(400)
	expect(await connectionResponse.text()).not.toContain("sk-secret")
})

test("rejects a request with no session", async () => {
	// the route types its json body, so the typed client rejects a change the contract rejects
	const signedOutClient = testClient(inspectionConnectionRoute)
	// @ts-expect-error an action the contract does not name
	const connectionResponse = await signedOutClient["inspection-provider"].$post({ json: { action: "steal" } })
	expect(connectionResponse.status).toBe(401)
	expect(await connectionResponse.json()).toEqual({ error: "Sign in to manage model access." })
})
