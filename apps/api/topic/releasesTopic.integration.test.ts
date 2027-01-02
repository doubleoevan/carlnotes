// Open Source Releases on a real database: two taps at the same moment open one Topic, no edit changes a fixed setting,
// and the Topic can be made again after its deletion
import { afterEach, beforeEach, expect, mock } from "bun:test"
import { db } from "@carlnotes/db"
import { scans } from "@carlnotes/db/schema/scans"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { sources, subscriptions, topics } from "@carlnotes/db/schema/topics"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { isolatedDatabaseTest } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { eq } from "drizzle-orm"
import { toJsonRequest, toSignedInApp } from "../testSession"
import { deleteTestUsersAndTeams, insertTeam, insertUser, stubCreateTopicSideEffects } from "./skillTestFixtures"
import { topicsRoute } from "./topicsRoute"

// no test calls a model, Temporal or Redis
beforeEach(stubCreateTopicSideEffects)

// put the spies back, and delete the test's rows
afterEach(async () => {
	mock.restore()
	if (isIsolatedInspectionDatabase) {
		await deleteTestUsersAndTeams()
	}
})

isolatedDatabaseTest("two admins and two taps at the same moment make one Topic, with its fixed settings", async () => {
	const [firstAdminId, secondAdminId] = [await insertUser("admin"), await insertUser("admin")]
	expect(await readReleasesTopicId(firstAdminId)).toBeNull()

	// two taps of the first admin and two of the second
	const releasesTopicResponses = await Promise.all(
		[firstAdminId, firstAdminId, secondAdminId, secondAdminId].map((adminId) =>
			requestReleasesTopic({ userId: adminId }),
		),
	)
	const topicIds = await Promise.all(
		releasesTopicResponses.map(async (releasesTopicResponse) => (await releasesTopicResponse.json()).id),
	)
	expect(releasesTopicResponses.map((releasesTopicResponse) => releasesTopicResponse.status)).toEqual([
		200, 200, 200, 200,
	])
	expect(new Set(topicIds).size).toBe(1)

	// the one Topic is public, weekly, keeps 20 Findings and has its podcast on
	const releasesTopics = await db.select().from(topics).where(eq(topics.topicKind, "releases"))
	expect(releasesTopics).toHaveLength(1)
	expect(releasesTopics[0]).toMatchObject({
		id: topicIds[0],
		name: "Open Source Releases",
		prompt: "New major versions of popular packages, and what breaks. Your coding agent may not know these yet.",
		visibility: "public",
		frequency: "weekly",
		scheduledTimeZone: "America/Los_Angeles",
		maxTopicFindings: 20,
		isPodcastEnabled: true,
	})

	// the Topic reads the package registries alone, its owner follows it, and one first Scan is open
	const [topicSources, topicScans, topicFollowers] = [
		await db.select().from(sources).where(eq(sources.topicId, topicIds[0])),
		await db.select().from(scans).where(eq(scans.topicId, topicIds[0])),
		await db.select().from(subscriptions).where(eq(subscriptions.topicId, topicIds[0])),
	]
	expect(topicSources).toMatchObject([{ kind: "package_registries", config: {}, status: "ready" }])
	expect(topicScans).toHaveLength(1)
	expect(topicFollowers).toMatchObject([{ subscriberUserId: releasesTopics[0]?.ownerId }])
	expect(await readReleasesTopicId(secondAdminId)).toBe(topicIds[0])

	// another admin may edit the Topic, and has no Personal sources there because its Sources are fixed
	const topicResponse = await toSignedInApp(topicsRoute, secondAdminId).request(`/topics/${topicIds[0]}`)
	expect(await topicResponse.json()).toMatchObject({ canEdit: true, canReadPersonalSources: false })
})

isolatedDatabaseTest("the Topic joins the named or the default Team, and can be made again once deleted", async () => {
	const adminId = await insertUser("admin")
	const [defaultTeamId, namedTeamId] = [await insertTeam(adminId), await insertTeam(adminId)]

	// the menu of a Team's page names that Team
	const firstReleasesTopicId = (await (await requestReleasesTopic({ userId: adminId, teamId: namedTeamId })).json()).id
	expect(await loadTopicTeamIds(firstReleasesTopicId)).toEqual([namedTeamId])

	// after the deletion the menu offers the Topic again. a menu without a Team puts it on the default Team
	await db.delete(topics).where(eq(topics.id, firstReleasesTopicId))
	expect(await readReleasesTopicId(adminId)).toBeNull()
	const secondReleasesTopicId = (await (await requestReleasesTopic({ userId: adminId })).json()).id
	expect(secondReleasesTopicId).not.toBe(firstReleasesTopicId)
	expect(await loadTopicTeamIds(secondReleasesTopicId)).toEqual([defaultTeamId])
})

isolatedDatabaseTest("an edit changes the description and the day, and no edit changes a fixed setting", async () => {
	const adminId = await insertUser("admin")
	const topicId = (await (await requestReleasesTopic({ userId: adminId })).json()).id
	const topicSources = await db.select().from(sources).where(eq(sources.topicId, topicId))
	const registriesSourceId = topicSources[0]?.id
	const topicPayload = {
		name: "Open Source Releases",
		prompt: "New major versions, and what breaks.",
		tags: ["releases"],
		frequency: "weekly",
		scheduledTime: "10:00",
		scheduledDayOfWeek: "friday",
		scheduledTimeZone: "UTC",
		visibility: "public",
		maxTopicFindings: 20,
		inviteEmails: [],
		sources: [{ id: registriesSourceId }],
	}
	const saveTopicStatus = async (changedFields: Record<string, unknown>): Promise<number> =>
		(
			await toSignedInApp(topicsRoute, adminId).request(
				`/topics/${topicId}`,
				toJsonRequest({ ...topicPayload, ...changedFields }, "PATCH"),
			)
		).status

	// a change to a fixed setting is refused, and the new name in the same save is refused with it
	for (const fixedSettingChange of [
		{ visibility: "private" },
		{ frequency: "daily" },
		{ maxTopicFindings: 10 },
		{ packageSkill: { registry: "npm", name: "zod" }, expectedSkillVersion: 0 },
		{ sources: [] },
		{ sources: [{ id: registriesSourceId }, { sourceKind: "search", config: {} }] },
	]) {
		expect([fixedSettingChange, await saveTopicStatus({ ...fixedSettingChange, name: "Renamed" })]).toEqual([
			fixedSettingChange,
			409,
		])
	}
	const [unchangedTopic] = await db.select().from(topics).where(eq(topics.id, topicId))
	expect(unchangedTopic).toMatchObject({ name: "Open Source Releases", visibility: "public", frequency: "weekly" })

	// the open settings are saved, and the one Source stays
	expect(await saveTopicStatus({})).toBe(200)
	const [savedTopic] = await db.select().from(topics).where(eq(topics.id, topicId))
	expect(savedTopic).toMatchObject({ prompt: "New major versions, and what breaks.", scheduledDayOfWeek: "friday" })
	expect(await db.select().from(sources).where(eq(sources.topicId, topicId))).toEqual(topicSources)
})

isolatedDatabaseTest("a user who isn't an admin can neither make the Topic nor read its id", async () => {
	const userId = await insertUser("user")
	expect((await requestReleasesTopic({ userId })).status).toBe(403)
	expect((await toSignedInApp(topicsRoute, userId).request("/topics/releases")).status).toBe(403)
	expect(await db.select().from(topics).where(eq(topics.topicKind, "releases"))).toEqual([])
})

// the tap on Releases in the New Topic menu
async function requestReleasesTopic({ userId, teamId }: { userId: string; teamId?: string }): Promise<Response> {
	return toSignedInApp(topicsRoute, userId).request(
		"/topics/releases",
		toJsonRequest({ scheduledTimeZone: "America/Los_Angeles", teamId }),
	)
}

// the id of the Releases Topic that the route returns, or null
async function readReleasesTopicId(userId: string): Promise<string | null> {
	const releasesTopicResponse = await toSignedInApp(topicsRoute, userId).request("/topics/releases")
	return (await releasesTopicResponse.json()).topicId
}

// the ids of a Topic's Teams: its owning Team, and the Teams that it is shared with
async function loadTopicTeamIds(topicId: string): Promise<string[]> {
	const [topicRow] = await db.select({ teamId: topics.teamId }).from(topics).where(eq(topics.id, topicId))
	const teamTopicRows = await db.select().from(teamTopics).where(eq(teamTopics.topicId, topicId))
	return [...(topicRow?.teamId ? [topicRow.teamId] : []), ...teamTopicRows.map((teamTopicRow) => teamTopicRow.teamId)]
}
