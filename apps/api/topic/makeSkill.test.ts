// Make a Skill without a database: who may tap it, which Findings have it, and what the client gets if no Skill is made
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { makeSkillResponse, type SkillDraft } from "@carlnotes/contracts/topicPayloads"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as findingSkills from "@carlnotes/db/findingSkills"
import * as retrieveFindings from "@carlnotes/pipeline/chat/retrieveFindings"
import * as analytics from "@carlnotes/server/analytics"
import * as authorization from "../authorization"
import { toJsonRequest, toSignedInApp } from "../testSession"
import * as createTopicModule from "./createTopic"
import * as findingPermissions from "./findingPermissions"
import { findingsRoute } from "./findingsRoute"
import * as skillDraftModule from "./skillDraft"

const skillDraft: SkillDraft = {
	name: "Zod: Releases & Upgrades",
	prompt: "Follow Zod.",
	tags: ["zod", "typescript"],
	sources: [
		{ sourceOption: "rss", value: "https://github.com/colinhacks/zod/releases.atom" },
		{ sourceOption: "url", value: "https://zod.dev/v4/changelog" },
	],
	team: { teamId: "team-1", name: "TypeScript Skills" },
	topicKind: "skill",
	packageSkill: { registry: "npm", name: "zod" },
}

// an admin taps on the Finding of a package that no Skill follows
let createTopicSpy: ReturnType<typeof spyOn<typeof createTopicModule, "createTopic">>
let trackEventSpy: ReturnType<typeof spyOn<typeof analytics, "trackEvent">>
beforeEach(() => {
	stubFinding(["zod", "4.0.0", "https://zod.dev/v4/changelog", null, "Zod 4 is stable."])
	spyOn(authorization, "isAllowed").mockResolvedValue(true)
	spyOn(findingPermissions, "isTopicFindingVisible").mockResolvedValue(true)

	// the package has no Skill, and every field of the draft is filled in
	spyOn(findingSkills, "loadSkillTopicsOfFindings").mockResolvedValue([])
	spyOn(retrieveFindings, "readResourceText").mockResolvedValue("Zod 4 is stable.")
	spyOn(skillDraftModule, "readSkillDraft").mockResolvedValue({ skillDraft })

	// the save and its event
	createTopicSpy = spyOn(createTopicModule, "createTopic").mockResolvedValue({ status: "created", id: "topic-2" })
	trackEventSpy = spyOn(analytics, "trackEvent").mockImplementation(() => {})
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("only an admin can make a Skill", async () => {
	expect((await findingsRoute.request("/topic-findings/finding-1/skill", toJsonRequest({}))).status).toBe(401)

	// a signed-in user who isn't an admin
	const isAllowedSpy = spyOn(authorization, "isAllowed").mockResolvedValue(false)
	expect((await sendMakeSkillRequest()).status).toBe(403)
	expect(isAllowedSpy).toHaveBeenCalledWith(expect.any(String), "admin:console")
	expect(createTopicSpy).not.toHaveBeenCalled()
})

test("one tap creates the Skill with every field, in the device's time zone", async () => {
	const createdSkillResponse = await sendMakeSkillRequest()
	expect([createdSkillResponse.status, makeSkillResponse.parse(await createdSkillResponse.json())]).toEqual([
		200,
		{ id: "topic-2" },
	])
	expect(createTopicSpy).toHaveBeenCalledWith(
		expect.any(String),
		{
			name: "Zod: Releases & Upgrades",
			prompt: "Follow Zod.",
			tags: ["zod", "typescript"],
			packageSkill: { registry: "npm", name: "zod" },
			visibility: "public",
			frequency: "weekly",
			scheduledTime: "09:00",
			scheduledDayOfWeek: "monday",
			scheduledTimeZone: "America/Los_Angeles",
			isPodcastEnabled: true,
			inviteEmails: [],
			draftTeamId: "team-1",
			sources: [
				{ sourceKind: "rss", config: { url: "https://github.com/colinhacks/zod/releases.atom" } },
				{ sourceKind: "url", config: { url: "https://zod.dev/v4/changelog" } },
			],
		},
		expect.anything(),
	)
})

test("a Finding about no package, a hidden Finding and a missing Finding have no Skill to make", async () => {
	stubFinding([null, null, "https://example.com", null, null])
	expect((await sendMakeSkillRequest()).status).toBe(404)
	stubConnectionPool(() => [])
	expect((await sendMakeSkillRequest()).status).toBe(404)

	// the package of a Finding that the admin can't see stays hidden
	stubFinding(["zod", "4.0.0", "https://zod.dev/v4/changelog", null, null])
	spyOn(findingPermissions, "isTopicFindingVisible").mockResolvedValue(false)
	expect((await sendMakeSkillRequest()).status).toBe(404)
	expect(createTopicSpy).not.toHaveBeenCalled()
})

test("a missing value returns the draft for the form and creates nothing", async () => {
	const teamlessSkillDraft = { ...skillDraft, team: null }
	spyOn(skillDraftModule, "readSkillDraft").mockResolvedValue({ skillDraft: teamlessSkillDraft, missingField: "team" })
	const teamlessDraftResponse = await sendMakeSkillRequest()
	expect(makeSkillResponse.parse(await teamlessDraftResponse.json())).toEqual({
		skillDraft: teamlessSkillDraft,
		missingField: "team",
	})
	expect(createTopicSpy).not.toHaveBeenCalled()
	expect(trackEventSpy).toHaveBeenCalledWith("skill_save_rejected", expect.any(String), {
		status: 422,
		missingField: "team",
	})
})

test("a refused save returns the same status as in the Skill form, and a failed save a 500", async () => {
	createTopicSpy.mockResolvedValue({ status: "quota" })
	expect((await sendMakeSkillRequest()).status).toBe(429)

	// a failure that no rule explains stays a failure
	createTopicSpy.mockRejectedValue(new Error("the database is down"))
	spyOn(console, "error").mockImplementation(() => {})
	expect((await sendMakeSkillRequest()).status).toBe(500)
})

test("a late tap opens the Skill that exists, and so does the second of two taps at once", async () => {
	const zodSkill = { id: "topic-1" } as Awaited<ReturnType<typeof findingSkills.loadSkillTopicsOfFindings>>[number]
	const loadSkillTopicsSpy = spyOn(findingSkills, "loadSkillTopicsOfFindings").mockResolvedValue([zodSkill])
	expect(await (await sendMakeSkillRequest()).json()).toEqual({ id: "topic-1" })
	expect(createTopicSpy).not.toHaveBeenCalled()

	// another request makes the Skill between this request's read and its save, so this save is refused
	loadSkillTopicsSpy.mockResolvedValueOnce([])
	createTopicSpy.mockResolvedValue({ status: "quota" })
	expect(await (await sendMakeSkillRequest()).json()).toEqual({ id: "topic-1" })
})

// the row of the Finding: its package, its version, its page's address, content key and snippet
function stubFinding(findingRow: (string | null)[]): void {
	restoreConnectionPool()
	stubConnectionPool(({ text }) => (text.includes('from "findings"') ? [findingRow] : []))
}

// the tap of a new admin, because the route limits the requests of one person
async function sendMakeSkillRequest(): Promise<Response> {
	return toSignedInApp(findingsRoute, `admin-${crypto.randomUUID()}`).request(
		"/topic-findings/finding-1/skill",
		toJsonRequest({ scheduledTimeZone: "America/Los_Angeles" }),
	)
}
