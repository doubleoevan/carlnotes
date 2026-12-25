// admin console route tests for the console's Inspections section, the admin gate on the inspection costs and model
// calls, the Inspection tooltip, the weekly costs and details, and the model calls read

import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import type { AdminConsoleResponse, AdminInspectionPage } from "@carlnotes/contracts/admin"
import {
	ADMIN_USER_ACCESS_ROW,
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
} from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { adminRoute } from "./admin"
import { ADMIN_INSPECTIONS_PAGE_SIZE } from "./adminInspections"
import * as billing from "./billing"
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

// the console's reads: the admin's and the user's access rows, a spend sum of nothing, a count of nothing, and no other
// row
function toConsoleRouteRows({ text, values }: SentQuery): unknown[][] {
	// the caller's access row, and no user in the users table
	if (text.includes('from "users"')) {
		return values.includes("admin-1") ? [ADMIN_USER_ACCESS_ROW] : toNonAdminAccessRows(values)
	}

	// the sums and the counts of the spend control settings, and nothing else
	if (text.startsWith("select count(*)")) {
		return [[0]]
	}
	return text.includes("coalesce(sum(") ? [["0"]] : []
}

// user-1's access row, and none for the users table's own read
function toNonAdminAccessRows(queryValues: unknown[]): unknown[][] {
	return queryValues.includes("user-1") ? [FREE_USER_ACCESS_ROW] : []
}

// whether a query reads the Inspections or the Inspection Finding Events
function isInspectionRead({ text }: SentQuery): boolean {
	return ['from "inspections"', 'from "inspection_finding_events"'].some((fromClause) => text.includes(fromClause))
}

test("a visitor gets 401 and a non-admin gets 403 on the console, and neither reads an Inspection or a finding event", async () => {
	const sentQueries = stubConnectionPool(toConsoleRouteRows)
	expect((await adminRoute.request("/admin/console")).status).toBe(401)
	expect((await toSignedInApp(adminRoute, "user-1").request("/admin/console")).status).toBe(403)
	expect(sentQueries.some(isInspectionRead)).toBe(false)
})

test("an admin's console holds the Inspections section's 12 weeks of each inspection kind", async () => {
	// no web billing revenue, and a console with nothing in it
	const readWebBillingTotalRevenueCentsSpy = spyOn(billing, "readWebBillingTotalRevenueCents").mockResolvedValue(null)
	const sentQueries = stubConnectionPool(toConsoleRouteRows)
	const consoleResponse = await toSignedInApp(adminRoute, "admin-1").request("/admin/console")
	readWebBillingTotalRevenueCentsSpy.mockRestore()

	// twelve empty weeks, read from the Inspections, the Fix Prompts, and the finding events
	expect(consoleResponse.status).toBe(200)
	const { inspectionWeeks } = (await consoleResponse.json()) as AdminConsoleResponse
	expect(inspectionWeeks.filter((inspectionWeek) => inspectionWeek.inspectionKind === "upgrades")).toHaveLength(12)
	expect(inspectionWeeks.filter((inspectionWeek) => inspectionWeek.inspectionKind === "quality")).toHaveLength(12)
	expect(inspectionWeeks.filter((inspectionWeek) => inspectionWeek.inspectionKind === "performance")).toHaveLength(12)
	expect(inspectionWeeks.every((inspectionWeek) => inspectionWeek.falsePositiveShare === null)).toBe(true)
	expect(sentQueries.filter(isInspectionRead).length).toBeGreaterThan(0)
})

test("inspection costs and model calls both require an admin", async () => {
	// the inspection list enforces the same access rule as the model calls
	stubConnectionPool(() => [FREE_USER_ACCESS_ROW])
	for (const inspectionRouteSegment of ["inspections", "inspection-calls", "inspections/one/context"]) {
		const inspectionRoutePath = `/admin/${inspectionRouteSegment}?week=2026-12-07&kind=performance`
		expect((await adminRoute.request(inspectionRoutePath)).status).toBe(401)
		expect((await toSignedInApp(adminRoute, "user-1").request(inspectionRoutePath)).status).toBe(403)
	}
})

test("a deleted topic or revoked installation hides the inspection tooltip before any decryption", async () => {
	// a historical cost row is not authority to read a repository
	const sentQueries = stubConnectionPool((sentQuery) => {
		if (sentQuery.text.includes('inner join "topics"')) {
			return sentQuery.values.includes("deleted") ? [] : [["topic", "owner", "private", null, "performance"]]
		}
		// the topic's repository row, and the console's rows for every other read
		if (sentQuery.text.includes('from "topic_repositories"')) {
			return [["topic"]]
		}
		return toConsoleRouteRows(sentQuery)
	})

	// each tooltip has no details
	const app = toSignedInApp(adminRoute, "admin-1")
	for (const inspectionId of ["deleted", "revoked"]) {
		const inspectionContextResponse = await app.request(`/admin/inspections/${inspectionId}/context`)
		expect(inspectionContextResponse.status).toBe(200)
		expect(await inspectionContextResponse.json()).toEqual({ details: null })
	}

	// no query reads the commit
	expect(sentQueries.some(({ text }) => text.includes('"commit_subject"'))).toBe(false)
})

test("an inspection tooltip reads the modules pinned at inspection time", async () => {
	// a later change to the repository's module paths does not rewrite this Inspection
	const sentQueries = stubConnectionPool((sentQuery) => {
		if (!sentQuery.text.includes('"commit_subject"') && sentQuery.text.includes('inner join "topics"')) {
			return [["topic", "owner", "public", null, "performance"]]
		}
		// the Inspection's repository, module paths, and commit, and the console's rows for every other read
		if (sentQuery.text.includes('"commit_subject"')) {
			return [["acme", "shop", ["apps/web"], "60d5ef1", null]]
		}
		return toConsoleRouteRows(sentQuery)
	})

	// the tooltip holds the repository, the pinned module paths, and the commit
	const inspectionContextResponse = await toSignedInApp(adminRoute, "admin-1").request("/admin/inspections/run/context")
	expect(inspectionContextResponse.status).toBe(200)
	expect(await inspectionContextResponse.json()).toEqual({
		details: {
			githubOwner: "acme",
			githubName: "shop",
			modulePaths: ["apps/web"],
			commitSha: "60d5ef1",
			commitSubject: null,
		},
	})

	// the commit read takes the module paths from the Inspection, never from the topic's repository
	const commitSubjectQuery = sentQueries.find(({ text }) => text.includes('"commit_subject"'))
	expect(commitSubjectQuery?.text).toContain('"inspections"."module_paths"')
	expect(commitSubjectQuery?.text).not.toContain('"topic_repositories"."module_paths"')
})

test("weekly costs show authorized repository titles, keep custom names and hide inaccessible ones", async () => {
	// repeated starts share one authorized title lookup
	const sentQueries = stubConnectionPool((sentQuery) => {
		if (sentQuery.text.includes('from "inspections"')) {
			return ["map", "map", "custom", "revoked"].map((topicId, index) => [
				String(index),
				"2026-12-07T01:00:00.000000Z",
				null,
				"2026-12-07T01:00:00.000Z",
				"manual",
				"full",
				"succeeded",
				null,
				"1",
				topicId,
			])
		}
		if (sentQuery.text.includes('from "topic_repositories" inner join "topics"')) {
			return [
				["map", "mapstore", "performance", "Private performance inspection"],
				["custom", "store", "performance", "Checkout latency"],
			]
		}
		return toConsoleRouteRows(sentQuery)
	})
	const inspectionsResponse = await toSignedInApp(adminRoute, "admin-1").request(
		"/admin/inspections?week=2026-12-07&kind=performance",
	)
	const inspectionsBody = (await inspectionsResponse.json()) as { inspections: { topicName: string | null }[] }
	expect(inspectionsBody.inspections.map((inspection) => inspection.topicName)).toEqual([
		"Mapstore Performance inspection",
		"Mapstore Performance inspection",
		"Checkout latency",
		null,
	])
	expect(inspectionsBody.inspections[0]).not.toHaveProperty("topicId")
	const topicRepositoryReads = sentQueries.filter((sentQuery) =>
		sentQuery.text.includes('from "topic_repositories" inner join "topics"'),
	)
	expect(topicRepositoryReads).toHaveLength(1)
	expect(topicRepositoryReads[0]?.values).toContain("admin-1")
	expect(topicRepositoryReads[0]?.text).toContain('"revoked_at" is null')
})

test("weekly details keep stopped and historical inspections without joining model calls", async () => {
	// the public name can be absent, and an admin can still reconcile every start with the weekly total
	const sentQueries = stubConnectionPool((sentQuery) =>
		sentQuery.text.includes('from "inspections"')
			? [
					[
						"older",
						"2026-12-03T12:30:00.000000Z",
						"Public inspection",
						"2026-12-03T12:30:00.000Z",
						"scheduled",
						"full",
						"succeeded",
						null,
						"306.5499",
					],
					[
						...["closed", "2026-11-30T00:00:00.000000Z", null, "2026-11-30T00:00:00.000Z"],
						...["manual", "incremental", "failed", "stopped", "0"],
					],
				]
			: toConsoleRouteRows(sentQuery),
	)
	const inspectionsResponse = await toSignedInApp(adminRoute, "admin-1").request(
		"/admin/inspections?week=2026-11-30&kind=performance",
	)
	expect(inspectionsResponse.status).toBe(200)
	expect(await inspectionsResponse.json()).toEqual({
		inspections: [
			{
				id: "older",
				topicName: "Public inspection",
				startedAt: "2026-12-03T12:30:00.000Z",
				trigger: "scheduled",
				readMode: "full",
				status: "succeeded",
				costCents: 30655,
			},
			{
				id: "closed",
				topicName: null,
				startedAt: "2026-11-30T00:00:00.000Z",
				trigger: "manual",
				readMode: "incremental",
				status: "stopped",
				costCents: 0,
			},
		],
		nextCursor: null,
	})

	// the caller's access gates names, and no call history is required
	const inspectionsRead = sentQueries.find((sentQuery) => sentQuery.text.includes('from "inspections"'))
	expect(inspectionsRead?.text).toContain('left join "topics"')
	expect(inspectionsRead?.values).toContain("admin-1")
	expect(inspectionsRead?.text).toContain('"revoked_at"')
	expect(inspectionsRead?.text).not.toContain("inspection_model_calls")
	expect(inspectionsRead?.values).toContain("2026-11-30T00:00:00.000Z")
	expect(inspectionsRead?.values).toContain("2026-12-07T00:00:00.000Z")
})

test("a week's Inspections come one page at a time, and only the page's private topics are named", async () => {
	// one start past the page, each on its own private topic
	const toInspectionRow = (_: unknown, i: number): unknown[] => [
		...[`inspection-${i}`, "2026-12-08T01:00:00.123456Z", null, "2026-12-08T01:00:00.123Z"],
		...["manual", "full", "succeeded", null, "1", `topic-${i}`],
	]
	const sentQueries = stubConnectionPool((sentQuery) =>
		sentQuery.text.includes('from "inspections"')
			? Array.from({ length: ADMIN_INSPECTIONS_PAGE_SIZE + 1 }, toInspectionRow)
			: toConsoleRouteRows(sentQuery),
	)
	const app = toSignedInApp(adminRoute, "admin-1")
	const inspectionsPath = "/admin/inspections?week=2026-12-07&kind=performance"
	const inspectionPage = (await (await app.request(inspectionsPath)).json()) as AdminInspectionPage
	expect(inspectionPage.inspections).toHaveLength(ADMIN_INSPECTIONS_PAGE_SIZE)

	// the row past the page is neither returned nor named
	const topicNameRead = sentQueries.find(({ text }) => text.includes('from "topic_repositories" inner join "topics"'))
	expect(topicNameRead?.values).toContain(`topic-${ADMIN_INSPECTIONS_PAGE_SIZE - 1}`)
	expect(topicNameRead?.values).not.toContain(`topic-${ADMIN_INSPECTIONS_PAGE_SIZE}`)

	// the next page starts after the page's last row, to the microsecond, and a made-up cursor is rejected
	await app.request(`${inspectionsPath}&cursor=${inspectionPage.nextCursor}`)
	const nextPageRead = sentQueries.findLast(({ text }) => text.includes('from "inspections"'))
	expect(nextPageRead?.values).toContain("2026-12-08T01:00:00.123456Z")
	expect(nextPageRead?.values).toContain(`inspection-${ADMIN_INSPECTIONS_PAGE_SIZE - 1}`)
	expect((await app.request(`${inspectionsPath}&cursor=made-up`)).status).toBe(400)
})

test("the individual model call query filters by inspection before paging", async () => {
	// keep the week and kind constraints even if the caller supplies an inspection id
	const sentQueries = stubConnectionPool(toConsoleRouteRows)
	const modelCallsPath = "/admin/inspection-calls?week=2026-11-30&kind=performance&inspectionId=selected&offset=50"
	const modelCallsResponse = await toSignedInApp(adminRoute, "admin-1").request(modelCallsPath)
	expect(modelCallsResponse.status).toBe(200)
	expect(await modelCallsResponse.json()).toEqual({ calls: [], hasMore: false })

	// the model calls read filters by the Inspection, and keeps the kind and the offset
	const modelCallsRead = sentQueries.find((sentQuery) => sentQuery.text.includes('from "inspection_model_calls"'))
	expect(modelCallsRead?.text).toContain('where ("inspections"."id" =')
	expect(modelCallsRead?.values).toContain("selected")
	expect(modelCallsRead?.values).toContain("performance")
	expect(modelCallsRead?.values).toContain(50)
})
