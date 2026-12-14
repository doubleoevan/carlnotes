// admin tests for the self-demotion check, the mobile minimum version write, the admin plan change, the admin gate on
// the inspection models, and the capability a report's resolution asks the gate for

import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { reportResolutions, WEB_BILLING_PROVIDER } from "@carlnotes/contracts/enums"
import {
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toAccessRows,
	toAdminGateRows,
} from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as litellm from "@carlnotes/models/litellm"
import { adminRoute, isSelfDemotion } from "./admin"
import * as authorization from "./authorization"
import { toSignedInApp } from "./testSession"

// each test writes through an in-memory Redis
beforeEach(() => {
	stubRedisClient()
})

// put the connection pool and Redis back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
})

// an admin removing their own admin role is rejected, so the platform can never be locked out of its last admin
test("isSelfDemotion rejects an admin demoting themselves, and nothing else", () => {
	expect(isSelfDemotion("u1", "u1", "user")).toBe(true)
	// promoting yourself and changing someone else's role are both fine
	expect(isSelfDemotion("u1", "u1", "admin")).toBe(false)
	expect(isSelfDemotion("u1", "u2", "user")).toBe(false)
	expect(isSelfDemotion("u1", "u2", "admin")).toBe(false)
})

// save a minimum as the given user, or as a signed-out visitor for null
async function saveMinimumVersion(userId: string | null, platform: string, minimumVersion: unknown): Promise<Response> {
	const app = userId ? toSignedInApp(adminRoute, userId) : adminRoute
	return await app.request(`/admin/mobile-minimum-versions/${platform}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ minimumVersion }),
	})
}

test("a visitor gets 401, a non-admin gets 403, and neither writes a minimum version", async () => {
	const sentQueries = stubConnectionPool(toAdminGateRows)
	expect((await saveMinimumVersion(null, "ios", "1.2.0")).status).toBe(401)
	expect((await saveMinimumVersion("user-1", "ios", "1.2.0")).status).toBe(403)
	expect(sentQueries.some(({ text }) => text.includes("mobile_minimum_versions"))).toBe(false)
})

test("an admin saves a platform's minimum, and clears it with null", async () => {
	const sentQueries = stubConnectionPool(toAdminGateRows)
	expect((await saveMinimumVersion("admin-1", "ios", "1.2.0")).status).toBe(200)
	expect(sentQueries.some(({ text }) => text.includes('insert into "mobile_minimum_versions"'))).toBe(true)
	expect((await saveMinimumVersion("admin-1", "android", null)).status).toBe(200)
	expect(sentQueries.some(({ text }) => text.includes('delete from "mobile_minimum_versions"'))).toBe(true)
})

test("an unknown platform and a version that is not dotted integers are rejected", async () => {
	stubConnectionPool(toAdminGateRows)
	expect((await saveMinimumVersion("admin-1", "web", "1.2.0")).status).toBe(400)
	expect((await saveMinimumVersion("admin-1", "ios", "soon")).status).toBe(400)
})

// the access rows, and the web billing row of the user whose plan changes
function toPlanChangeRouteRows({ text, values }: SentQuery): unknown[] {
	// the caller's access row, and user-2's row, which the admin plan change reads to check that the user exists
	if (text.includes('from "users"')) {
		return toAccessRows(values)
	}
	return text.startsWith('select "provider", "plan", "stripe_subscription_id" from "billing_subscriptions"')
		? [[WEB_BILLING_PROVIDER, "plus", "sub_1"]]
		: []
}

// change user-2's plan as the given user, or as a signed-out visitor for null
async function changePlan(userId: string | null, adminPlanChange: Record<string, unknown>): Promise<Response> {
	const app = userId ? toSignedInApp(adminRoute, userId) : adminRoute
	return await app.request("/admin/users/user-2/plan", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(adminPlanChange),
	})
}

test("a visitor gets 401 and a non-admin gets 403 for an admin plan change, and an unknown plan is rejected", async () => {
	stubConnectionPool(toPlanChangeRouteRows)
	expect((await changePlan(null, { plan: "premium" })).status).toBe(401)
	expect((await changePlan("user-1", { plan: "premium" })).status).toBe(403)
	expect((await changePlan("admin-1", { plan: "gold" })).status).toBe(400)
})

// the plan change schema takes every plan, Enterprise among them, and the change writes the plan
test("an admin sets a user to enterprise", async () => {
	// the key reissue succeeds, and the users read returns each caller's access row
	const replaceUserLiteLLMKeySpy = spyOn(litellm, "replaceUserLiteLLMKey").mockResolvedValue(true)
	const sentQueries = stubConnectionPool(toAdminGateRows)

	// the change succeeds and writes the plan
	const response = await changePlan("admin-1", { plan: "enterprise" })
	replaceUserLiteLLMKeySpy.mockRestore()
	expect(response.status).toBe(200)
	expect(
		sentQueries.some(
			({ text, values }) => text.startsWith('update "users" set "plan"') && values.includes("enterprise"),
		),
	).toBe(true)
})

test("an admin plan change for a user with an active web subscription responds 409 with its reason, and writes nothing", async () => {
	const sentQueries = stubConnectionPool(toPlanChangeRouteRows)
	const response = await changePlan("admin-1", { plan: "premium" })
	expect(response.status).toBe(409)
	expect(((await response.json()) as { error: string }).error).toContain("active paid subscription")
	expect(sentQueries.some(({ text }) => /^(insert|update|delete)/.test(text))).toBe(false)
})

test("only administrators may discover or recommend execution models", async () => {
	const path = "/admin/inspection-models"
	stubConnectionPool(() => [FREE_USER_ACCESS_ROW])
	for (const action of [
		{ action: "list" },
		{ action: "refresh" },
		{ action: "recommend", executionId: crypto.randomUUID() },
		{ action: "list", inspectionKind: "quality" },
		{ action: "recommend", inspectionKind: "quality", executionId: crypto.randomUUID() },
	]) {
		const request = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) }
		expect((await adminRoute.request(path, request)).status).toBe(401)
		expect((await toSignedInApp(adminRoute, "user-1").request(path, request)).status).toBe(403)
	}
})

// blocking a report's author needs the admin block capability, and removing or clearing the content needs the console
test("a report's resolution asks the gate for admin:setAdminBlock to block the author, and admin:console otherwise", async () => {
	// a signed-out visitor is turned away before the gate reads a capability
	stubConnectionPool(toAdminGateRows)
	const isAllowedSpy = spyOn(authorization, "isAllowed").mockResolvedValue(false)
	const signedOutResponse = await resolveReport(null, "blocked")
	expect(signedOutResponse.status).toBe(401)
	expect(await signedOutResponse.json()).toEqual({ error: "unauthorized" })

	// the gate rejects each resolution, and records the capability each one asked for
	for (const reportResolution of reportResolutions) {
		const forbiddenResponse = await resolveReport("admin-1", reportResolution)
		expect(forbiddenResponse.status).toBe(403)
		expect(await forbiddenResponse.json()).toEqual({ error: "forbidden" })
	}

	// removing and clearing asked for the console, and blocking for the admin block
	const askedCapabilities = isAllowedSpy.mock.calls.map(([, capability]) => capability)
	isAllowedSpy.mockRestore()
	expect(askedCapabilities).toEqual(["admin:console", "admin:console", "admin:setAdminBlock"])
})

// resolve report-1 as the given user, or as a signed-out visitor for null
async function resolveReport(userId: string | null, reportResolution: string): Promise<Response> {
	const app = userId ? toSignedInApp(adminRoute, userId) : adminRoute
	return await app.request("/admin/reports/report-1/resolve", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ resolution: reportResolution }),
	})
}
