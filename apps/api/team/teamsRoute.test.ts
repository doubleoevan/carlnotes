// team route tests: an unchecked avatar over a team's avatar is named on the team's page to the leader who uploaded it,
// and to nobody else. a visitor's page read is served from the team's copy, and a user's read and a gate never fill it
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { TeamPageResponse } from "@carlnotes/contracts/teams"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import type { TeamPageAccess } from "@carlnotes/db/teamPageAccess"
import * as teamPageAccess from "@carlnotes/db/teamPageAccess"
import * as uncheckedImagesDb from "@carlnotes/db/uncheckedImages"
import * as visitorPages from "@carlnotes/db/visitorPageCaches"
import { toVisitorTeamPageKey } from "@carlnotes/db/visitorPageCaches"
import * as dashboardRebuild from "@carlnotes/pipeline/dashboardRebuild"
import * as monitoring from "@carlnotes/server/monitoring"
import * as topicCards from "../home/topicCards"
import { toTestPageHead } from "../pageReadTestFixtures"
import * as profileCards from "../profileCards"
import * as pageHead from "../share/pageHead"
import { toSignedInApp } from "../testSession"
import * as skillTeam from "../topic/skillTeam"
import * as teamPage from "./teamPage"
import { teamsRoute } from "./teamsRoute"
import * as teamEdits from "./teamTopicEdits"

// the team page's head, which these tests do not build from rows, and what each reader is to the public team
beforeEach(() => {
	spyOn(pageHead, "toTeamPageHeadFromPage").mockReturnValue(toTestPageHead("Roasters Coffeehouse"))
	spyOn(teamPageAccess, "loadTeamPageAccess").mockImplementation(async (userId) => ({
		team: { id: "team-1", name: "Roasters", isPublic: true } as TeamPageAccess["team"],
		role: TEAM_ROLE_BY_USER_ID[userId ?? ""] ?? null,
		hasRequestedToJoin: false,
		isInvited: false,
		canOpen: true,
	}))
})

// put every spy and the Redis client back after each test
afterEach(() => {
	mock.restore()
	restoreRedisClient()
})

// the role each signed-in user has on team-1. anyone else, and a visitor, has none
const TEAM_ROLE_BY_USER_ID: Record<string, "leader" | "member"> = {
	"leader-1": "leader",
	"leader-2": "leader",
	"member-1": "member",
}

// team-1's page as the given user reads it, or as a visitor for null
async function readTeamPage(userId: string | null): Promise<{ response: Response; team: TeamPageResponse }> {
	const app = userId ? toSignedInApp(teamsRoute, userId) : teamsRoute
	const response = await app.request("/teams/team-1/page")
	return { response, team: (await response.clone().json()) as TeamPageResponse }
}

test("an unchecked team avatar is named on the team's page to the leader who uploaded it alone", async () => {
	// a public team with a published avatar, and leader-1's unchecked upload
	spyOn(teamPage, "loadTeamPage").mockImplementation(async (userId) => ({
		status: "visible",
		team: {
			teamId: "team-1",
			avatarVersion: "published-version",
			role: TEAM_ROLE_BY_USER_ID[userId ?? ""] ?? null,
		} as TeamPageResponse,
	}))
	const loadUncheckedImageSpy = spyOn(uncheckedImagesDb, "loadUncheckedImageForUploader").mockImplementation(
		async (_uncheckedImageSubject, userId) =>
			userId === "leader-1"
				? ({ avatarKey: "avatars/teams/team-1/unchecked-version.png" } as uncheckedImagesDb.UncheckedImageRow)
				: null,
	)

	// the uploader reads the unchecked avatar's version beside the published one, in a response that names no shared
	// cache
	const uploaderPage = await readTeamPage("leader-1")
	expect(uploaderPage.team).toMatchObject({
		avatarVersion: "published-version",
		uncheckedAvatarVersion: "unchecked-version",
	})
	expect(uploaderPage.response.headers.get("cdn-cache-control")).toBeNull()
	expect(uploaderPage.response.headers.get("cache-tag")).toBeNull()

	// a second leader, a member, and a visitor each read the published avatar alone
	for (const userId of ["leader-2", "member-1", null]) {
		const { team } = await readTeamPage(userId)
		expect(team.avatarVersion).toBe("published-version")
		expect(team.uncheckedAvatarVersion).toBeUndefined()
	}

	// only the two leaders' reads looked for an unchecked image
	expect(loadUncheckedImageSpy.mock.calls).toEqual([
		[{ subjectKind: "teamAvatar", subjectId: "team-1" }, "leader-1"],
		[{ subjectKind: "teamAvatar", subjectId: "team-1" }, "leader-2"],
	])
})

test("a visitor's team page read is built once into the team's copy, and a user's read and a gate store nothing", async () => {
	// a public team's page, and one Redis
	const storedValueByKey = stubRedisClient()
	const loadTeamPageSpy = spyOn(teamPage, "loadTeamPage").mockImplementation(async (userId) => ({
		status: "visible",
		team: { teamId: "team-1", role: TEAM_ROLE_BY_USER_ID[userId ?? ""] ?? null } as TeamPageResponse,
	}))

	// a user's read is built for them and stores nothing
	const memberPage = await readTeamPage("member-1")
	expect(memberPage.team.role).toBe("member")
	expect(storedValueByKey.has(toVisitorTeamPageKey("team-1"))).toBe(false)

	// two visitors share one build, which holds the head and no role
	const firstVisitorPage = await readTeamPage(null)
	const secondVisitorPage = await readTeamPage(null)
	expect(loadTeamPageSpy).toHaveBeenCalledTimes(2)
	expect(firstVisitorPage.team).toEqual(secondVisitorPage.team)
	expect(firstVisitorPage.team.role).toBeNull()
	expect(firstVisitorPage.team.head?.title).toBe("Roasters Coffeehouse")
	expect(firstVisitorPage.response.headers.get("cache-control")).toBe("private, no-cache")

	// a private team's gate is returned and never stored
	storedValueByKey.clear()
	loadTeamPageSpy.mockResolvedValue({ status: "gated", teamName: "Secret", hasRequestedToJoin: false })
	expect((await readTeamPage(null)).response.status).toBe(403)
	expect(storedValueByKey.has(toVisitorTeamPageKey("team-1"))).toBe(false)
})

// a public team with eight Topic Posts, whose page build holds the first page of six and where it sits
const TEAM_TOPIC_POST_IDS = ["post-1", "post-2", "post-3", "post-4", "post-5", "post-6", "post-7", "post-8"]

// stub team-1's page build with the first page of its eight Topic Posts, returning the build's spy
function stubTeamPageWithTopicPosts(): ReturnType<typeof spyOn> {
	stubRedisClient()
	return spyOn(teamPage, "loadTeamPage").mockResolvedValue({
		status: "visible",
		team: {
			teamId: "team-1",
			topicPostCards: TEAM_TOPIC_POST_IDS.slice(0, 6).map((topicPostId) => ({ id: topicPostId })),
			topicPostCardsPage: { page: 0, totalCount: 8 },
		} as TeamPageResponse,
	})
}

test("every team page read holds one page of Topic Posts, the first unless it names another", async () => {
	const loadTeamPageSpy = stubTeamPageWithTopicPosts()
	const loadCardsSpy = spyOn(teamPage, "loadTeamTopicPostCards").mockResolvedValue({
		topicPostCards: [{ id: "post-7" }, { id: "post-8" }] as TeamPageResponse["topicPostCards"],
		topicPostCardsPage: { page: 1, totalCount: 8 },
	})

	// a read that names no page, as a released app reads it, holds the first page and where it sits
	const firstTeamPage = (await (await teamsRoute.request("/teams/team-1/page")).json()) as TeamPageResponse
	expect(firstTeamPage.topicPostCards.map(({ id }) => id)).toEqual(TEAM_TOPIC_POST_IDS.slice(0, 6))
	expect(firstTeamPage.topicPostCardsPage).toEqual({ page: 0, totalCount: 8 })
	expect(loadTeamPageSpy.mock.calls[0]?.[3]).toEqual({ topicPostsPage: 0 })

	// the second page reads its own Topic Posts beside the visitors' copy
	const pagedResponse = await teamsRoute.request("/teams/team-1/page?paged=1&topicPostsPage=1")
	const pagedTeamPage = (await pagedResponse.json()) as TeamPageResponse
	expect(pagedTeamPage.topicPostCards.map(({ id }) => id)).toEqual(["post-7", "post-8"])
	expect(pagedTeamPage.topicPostCardsPage).toEqual({ page: 1, totalCount: 8 })
	expect(loadCardsSpy.mock.calls).toEqual([["team-1", false, 1]])
	expect(loadTeamPageSpy).toHaveBeenCalledTimes(1)
})

test("a later page of a team's topic cards and of its topic table reads that page alone, as the reader may see it", async () => {
	// a team whose later pages hold one topic each, and whose page build stays idle
	const loadTeamPageSpy = spyOn(teamPage, "loadTeamPage")
	const loadCardRowPageSpy = spyOn(profileCards, "loadTeamTopicCardRowPage").mockResolvedValue({
		rows: [{ id: "topic-7" }] as never,
		position: { page: 1, totalCount: 7 },
		featuredCount: 0,
	})
	spyOn(topicCards, "toTopicCards").mockImplementation(async (topicRows) =>
		topicRows.map((topicRow) => ({ id: topicRow.id }) as never),
	)
	const loadTopicsPageSpy = spyOn(teamPage, "loadTeamTopicsPage").mockResolvedValue({
		topics: [{ id: "topic-51" }] as never,
		page: 1,
		totalCount: 51,
	})

	// a visitor's page of inspection cards, and a member's page of the table
	const cardsResponse = await teamsRoute.request("/teams/team-1/topic-cards?page=1&topicKind=inspections")
	expect(await cardsResponse.json()).toEqual({ topicCards: [{ id: "topic-7" }], totalCount: 7 })
	expect(loadCardRowPageSpy.mock.calls[0]?.[1]).toBe(1)
	const topicsResponse = await toSignedInApp(teamsRoute, "member-1").request("/teams/team-1/topics?page=1")
	expect(await topicsResponse.json()).toEqual({ topics: [{ id: "topic-51" }], totalCount: 51 })
	expect(loadTopicsPageSpy.mock.calls[0]?.[0]).toEqual({
		userId: "member-1",
		teamId: "team-1",
		isAllTopicsShown: true,
		page: 1,
	})
	expect(loadTeamPageSpy).not.toHaveBeenCalled()

	// a team the reader may not open is not found
	spyOn(teamPageAccess, "loadTeamPageAccess").mockResolvedValue({ canOpen: false } as TeamPageAccess)
	expect((await teamsRoute.request("/teams/team-1/topic-cards?page=1")).status).toBe(404)
	expect((await teamsRoute.request("/teams/team-1/topics?page=1")).status).toBe(404)
})

test("paging Team posts only reads the requested cards, with membership passed through", async () => {
	// The full Team builder must stay idle for both readers.
	const build = stubTeamPageWithTopicPosts()
	const loadCards = spyOn(teamPage, "loadTeamTopicPostCards").mockResolvedValue({
		topicPostCards: [{ id: "post-7" }, { id: "post-8" }] as TeamPageResponse["topicPostCards"],
		topicPostCardsPage: { page: 1, totalCount: 8 },
	})
	const path = "/teams/team-1/topic-posts?page=1"
	const visitor = await teamsRoute.request(path)
	expect(await visitor.json()).toEqual({ topicPosts: [{ id: "post-7" }, { id: "post-8" }], totalCount: 8 })
	const member = await toSignedInApp(teamsRoute, "member-1").request(path)
	expect(member.status).toBe(200)
	expect(loadCards.mock.calls).toEqual([
		["team-1", false, 1],
		["team-1", true, 1],
	])
	expect(build).not.toHaveBeenCalled()
})

test("a later page of a gated team's Topic Posts is not found", async () => {
	// Decline before the dedicated read.
	spyOn(teamPageAccess, "loadTeamPageAccess").mockResolvedValue({ canOpen: false } as TeamPageAccess)
	const loadCards = spyOn(teamPage, "loadTeamTopicPostCards")
	expect((await teamsRoute.request("/teams/team-1/topic-posts?page=0")).status).toBe(404)
	expect(loadCards).not.toHaveBeenCalled()
})

test("a failed Team edit and dashboard refresh preserve the accepted Topic changes", async () => {
	// The first change committed. Neither the next write nor the refresh should hide it.
	const saveLanguage = spyOn(skillTeam, "saveSkillTeamLanguage").mockResolvedValue()
	const report = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const rebuild = spyOn(dashboardRebuild, "rebuildDashboardsByTopicId").mockRejectedValue(new Error("refresh failed"))
	spyOn(visitorPages, "clearVisitorPagesOfTopic").mockResolvedValue()
	// A rollback isolates the edit that fails, and the third edit never commits.
	const apply = spyOn(teamEdits, "saveTeamTopicBatch").mockImplementation(async (_userId, _teamId, edits) => {
		if (edits.some((edit) => edit.topicId === "second")) {
			throw new Error("save failed")
		}
		return {
			attached: [{ id: "first", ownerId: "leader-1", teamId: null, frequency: "weekly" as const }],
			activated: [],
			deactivated: [],
			removed: [],
			applied: 1,
			rejection: null,
		}
	})

	// The editor can resume at the second change.
	const response = await toSignedInApp(teamsRoute, "leader-1").request("/teams/team-1/topics", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ changes: ["first", "second", "third"].map((topicId) => ({ topicId, action: "add" })) }),
	})
	expect(await response.json()).toEqual({ applied: 1, rejection: expect.any(String) })
	expect(apply.mock.calls.map(([, , edits]) => edits.map((edit) => edit.topicId))).toEqual([
		["first", "second", "third"],
		["first"],
		["second"],
	])
	expect(rebuild).toHaveBeenCalledWith(expect.objectContaining({ topicIds: ["first"] }))
	expect(saveLanguage.mock.calls).toEqual([["leader-1", "first"]])
	expect(report).toHaveBeenCalledTimes(3)
})
