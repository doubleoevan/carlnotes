// Make a Skill on a real database: one tap fills in every field, two taps make one Skill, each Skill joins the Team of
// its language, and a missing value creates nothing
import { afterAll, afterEach, beforeEach, expect, mock, spyOn } from "bun:test"
import { db } from "@carlnotes/db"
import { packageSkills, skillExtractions } from "@carlnotes/db/schema/packageSkills"
import { scans } from "@carlnotes/db/schema/scans"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { sources, topics } from "@carlnotes/db/schema/topics"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { isolatedDatabaseTest } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import * as skillPackageReleases from "@carlnotes/pipeline/packageSkills/skillPackageReleases"
import { eq, inArray } from "drizzle-orm"
import * as saveHelpers from "./saveHelpers"
import {
	deleteTestResourcesAndPackages,
	deleteTestUsersAndTeams,
	insertAdminWithTeams,
	insertFinding,
	insertTeam,
	insertUser,
	requestMakeSkillResponse,
	requestSkillId,
	SKILL_PACKAGES,
	sendMakeSkillRequest,
	stubMakeSkillSideEffects,
	testId,
	toFindingPageUrl,
} from "./skillTestFixtures"

// keep the spy of the guide's start for each test
let startGuideSpy: ReturnType<typeof stubMakeSkillSideEffects>
beforeEach(() => {
	startGuideSpy = stubMakeSkillSideEffects()
})

// each test has its own people, Teams and Topics, and the tests share their packages
afterEach(async () => {
	mock.restore()
	if (isIsolatedInspectionDatabase) {
		await deleteTestUsersAndTeams()
	}
})

// a package keeps its row after its Skill is gone
afterAll(async () => {
	if (isIsolatedInspectionDatabase) {
		await deleteTestResourcesAndPackages()
	}
})

isolatedDatabaseTest(
	"one tap makes a public Skill with every field, and starts its first Scan and its guide",
	async () => {
		const { adminId, teamIdsByLanguage } = await insertAdminWithTeams(["typescript"])
		const { packageKey } = SKILL_PACKAGES.typescript
		const topicId = await requestSkillId({
			userId: adminId,
			findingId: await insertFinding({ ownerId: adminId, packageKey }),
		})
		const [skillTopic] = await db.select().from(topics).where(eq(topics.id, topicId))
		expect(skillTopic).toMatchObject({
			ownerId: adminId,
			name: `${packageKey}: Releases & Upgrades`,
			tags: [packageKey, "typescript"],
			topicKind: "skill",
			packageSkill: { registry: "npm", name: packageKey },
			visibility: "public",
			frequency: "weekly",
			scheduledTimeZone: "America/Los_Angeles",
			maxTopicFindings: 20,
			isPodcastEnabled: true,
			teamId: teamIdsByLanguage.typescript,
		})
		expect(skillTopic?.prompt).toContain(`JavaScript / TypeScript package ${packageKey}`)

		// the maker's release feed and the Finding's page, with no Source beside them
		const skillSources = await db.select().from(sources).where(eq(sources.topicId, topicId))
		expect(skillSources.map(({ kind, config }) => [kind, config]).toSorted()).toEqual([
			["rss", { url: `https://github.com/example/${testId}/releases.atom` }],
			["url", { url: toFindingPageUrl(packageKey) }],
		])

		// the same first Scan and guide as for a Skill made with the form
		expect(await db.select().from(scans).where(eq(scans.topicId, topicId))).toHaveLength(1)
		expect(saveHelpers.startFirstScan).toHaveBeenCalledTimes(1)
		expect(startGuideSpy.mock.calls).toEqual([[topicId]])
		expect(await db.select().from(skillExtractions).where(eq(skillExtractions.topicId, topicId))).not.toBeEmpty()
	},
)

isolatedDatabaseTest("two taps, a retry and another admin's tap at the same moment open one Skill", async () => {
	const { adminId, teamIdsByLanguage } = await insertAdminWithTeams(["typescript"])
	const otherAdminId = await insertUser("admin")
	await db
		.insert(teamMembers)
		.values({ teamId: teamIdsByLanguage.typescript ?? "", userId: otherAdminId, role: "leader" })

	// every request arrives before the first one is saved
	const { packageKey } = SKILL_PACKAGES.typescript
	const findingId = await insertFinding({ ownerId: adminId, packageKey })
	const openedTopicIds = await Promise.all(
		[adminId, adminId, otherAdminId, adminId].map((userId) => requestSkillId({ userId, findingId })),
	)
	expect(new Set(openedTopicIds).size).toBe(1)

	// a late tap opens the same Skill, and one Topic follows the package
	expect(await requestSkillId({ userId: otherAdminId, findingId })).toBe(openedTopicIds[0] ?? "")
	expect(await loadSkillTopicIds(packageKey)).toEqual([openedTopicIds[0] ?? ""])
	expect(startGuideSpy).toHaveBeenCalledTimes(1)
})

isolatedDatabaseTest("each Skill joins the Team of its language, also after the Team is renamed", async () => {
	const skillLanguages = ["typescript", "vue", "java", "kotlin", "python", "go"] as const
	const { adminId, teamIdsByLanguage } = await insertAdminWithTeams([...skillLanguages])
	await db
		.update(teams)
		.set({ name: `${testId} renamed` })
		.where(eq(teams.id, teamIdsByLanguage.typescript ?? ""))

	// make the Skill of each package, and collect the Teams that the Skills join
	const joinedTeamIds: (string | null | undefined)[] = []
	for (const { packageKey } of Object.values(SKILL_PACKAGES)) {
		const topicId = await requestSkillId({
			userId: adminId,
			findingId: await insertFinding({ ownerId: adminId, packageKey }),
		})
		const [skillTopic] = await db.select().from(topics).where(eq(topics.id, topicId))
		joinedTeamIds.push(skillTopic?.teamId)
	}
	expect(joinedTeamIds).toEqual(skillLanguages.map((skillLanguage) => teamIdsByLanguage[skillLanguage]))
})

isolatedDatabaseTest("a package that can't be verified and a language without a Team create nothing", async () => {
	const { adminId } = await insertAdminWithTeams(["java"])
	const { packageKey } = SKILL_PACKAGES.typescript
	const findingId = await insertFinding({ ownerId: adminId, packageKey })
	expect(await requestMakeSkillResponse({ userId: adminId, findingId })).toMatchObject({
		missingField: "team",
		skillDraft: { name: `${packageKey}: Releases & Upgrades`, team: null },
	})

	// an admin who is only a member of the Team can't add a Topic to the Team
	const { teamIdsByLanguage } = await insertAdminWithTeams(["typescript"])
	await db.insert(teamMembers).values({ teamId: teamIdsByLanguage.typescript ?? "", userId: adminId, role: "member" })
	expect(await requestMakeSkillResponse({ userId: adminId, findingId })).toMatchObject({ missingField: "team" })

	// the registry does not confirm the package
	spyOn(skillPackageReleases, "readSkillPackage").mockRejectedValue(new Error("the registry is down"))
	expect(await requestMakeSkillResponse({ userId: adminId, findingId })).toMatchObject({ missingField: "package" })
	expect(await loadSkillTopicIds(packageKey)).toEqual([])
})

isolatedDatabaseTest("the leader of the Team who is not an admin makes no Skill", async () => {
	const leaderId = await insertUser("user")
	await insertTeam(leaderId, "typescript")
	const { packageKey } = SKILL_PACKAGES.typescript
	const makeSkillResponse = await sendMakeSkillRequest({
		userId: leaderId,
		findingId: await insertFinding({ ownerId: leaderId, packageKey }),
	})
	expect(makeSkillResponse.status).toBe(403)
	expect(await loadSkillTopicIds(packageKey)).toEqual([])
})

// the ids of a package's Skill Topics
async function loadSkillTopicIds(packageKey: string): Promise<string[]> {
	const packageRows = await db.select().from(packageSkills).where(eq(packageSkills.name, packageKey))
	const skillTopics = await db
		.select({ id: topics.id })
		.from(topics)
		.where(
			inArray(
				topics.id,
				packageRows.flatMap(({ topicId }) => topicId ?? []),
			),
		)
	return skillTopics.map(({ id }) => id)
}
