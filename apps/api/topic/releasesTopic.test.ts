// the two routes of Open Source Releases without a database: who may use them, the event of a new Topic, and the
// response to a second request
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as analytics from "@carlnotes/server/analytics"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import * as authorization from "../authorization"
import type { AnalyticsProperties } from "../currentUser"
import * as defaultTeam from "../team/defaultTeam"
import { toJsonRequest, toSignedInApp } from "../testSession"
import * as createTopicModule from "./createTopic"
import { stubTopicCreate } from "./createTopicTestFixtures"
import { createReleasesTopic } from "./releasesTopic"
import * as saveHelpers from "./saveHelpers"
import { topicsRoute } from "./topicsRoute"

const createReleasesTopicOptions = {
	userId: "admin-1",
	scheduledTimeZone: "UTC",
	analyticsProperties: {} as AnalyticsProperties,
}

// an admin who leads no Team, and no Releases Topic yet
beforeEach(() => {
	spyOn(authorization, "isAllowed").mockResolvedValue(true)
	spyOn(defaultTeam, "loadDefaultTeam").mockResolvedValue(null)
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// return the next of these ids from each read of the Releases Topic's id, or no row for null
function stubReleasesTopicReads(topicIds: (string | null)[]): SentQuery[] {
	return stubConnectionPool(() => {
		const topicId = topicIds.shift()
		return topicId ? [[topicId]] : []
	})
}

test("a visitor and a person who is not an admin are refused", async () => {
	const sentQueries = stubConnectionPool()
	for (const requestInit of [{}, toJsonRequest({})]) {
		expect((await topicsRoute.request("/topics/releases", requestInit)).status).toBe(401)
	}

	// a signed-in user who isn't an admin
	const isAllowedSpy = spyOn(authorization, "isAllowed").mockResolvedValue(false)
	for (const requestInit of [{}, toJsonRequest({})]) {
		const userId = `reader-${crypto.randomUUID()}`
		expect((await toSignedInApp(topicsRoute, userId).request("/topics/releases", requestInit)).status).toBe(403)
		expect(isAllowedSpy).toHaveBeenLastCalledWith(userId, "admin:console")
	}
	expect(sentQueries).toEqual([])
})

test("a new Releases Topic is tracked with its kind", async () => {
	const sentQueries = stubTopicCreate()
	spyOn(saveHelpers, "startFirstScan").mockResolvedValue(undefined)
	const trackEventSpy = spyOn(analytics, "trackEvent").mockImplementation(() => {})
	expect(await createReleasesTopic(createReleasesTopicOptions)).toMatchObject({ status: "created", id: "topic-2" })
	expect(trackEventSpy).toHaveBeenCalledWith(
		"topic_created",
		"admin-1",
		expect.objectContaining({ topicId: "topic-2", topicKind: "releases" }),
	)
	const topicSourceInsertQueries = sentQueries.filter(({ text }) => text.startsWith('insert into "sources"'))
	expect(topicSourceInsertQueries.map(({ values }) => values.includes("package_registries"))).toEqual([true])
})

test("a second request opens the existing Topic and creates nothing", async () => {
	const createTopicSpy = spyOn(createTopicModule, "createTopic")
	stubReleasesTopicReads(["topic-1"])
	expect(await createReleasesTopic(createReleasesTopicOptions)).toEqual({ status: "created", id: "topic-1" })
	expect(createTopicSpy).not.toHaveBeenCalled()

	// another request makes the Topic between this request's read and its insert, and the unique index refuses the insert
	createTopicSpy.mockRejectedValue(new Error("insert failed", { cause: { code: "23505" } }))
	stubReleasesTopicReads([null, "topic-1"])
	expect(await createReleasesTopic(createReleasesTopicOptions)).toEqual({ status: "created", id: "topic-1" })
})

test("any other failure stays a failure", async () => {
	quietErrorReports()
	const createTopicSpy = spyOn(createTopicModule, "createTopic").mockRejectedValue(new Error("the database is down"))
	stubReleasesTopicReads([null, "topic-1"])
	await expect(createReleasesTopic(createReleasesTopicOptions)).rejects.toThrow("the database is down")

	// a duplicate key of another table finds no Releases Topic
	createTopicSpy.mockRejectedValue(new Error("another duplicate", { cause: { code: "23505" } }))
	stubReleasesTopicReads([null, null])
	await expect(createReleasesTopic(createReleasesTopicOptions)).rejects.toThrow("another duplicate")
})
