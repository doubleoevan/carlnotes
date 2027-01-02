import { afterEach, expect, mock, spyOn } from "bun:test"
import type { PackageSkill } from "@carlnotes/contracts/packageSkills"
import { db } from "@carlnotes/db"
import { teams } from "@carlnotes/db/schema/teams"
import { topics } from "@carlnotes/db/schema/topics"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { isolatedDatabaseTest } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import * as skillPackageReleases from "@carlnotes/pipeline/packageSkills/skillPackageReleases"
import * as skillTeamLanguage from "@carlnotes/pipeline/packageSkills/skillTeamLanguage"
import * as monitoring from "@carlnotes/server/monitoring"
import { eq, inArray } from "drizzle-orm"
import { waitForLockedRequest } from "../topicTransfer/pausedTakeoverTestFixtures"
import { readSkillTeamOfLeader, saveSkillTeamLanguage } from "./skillTeam"
import { deleteTestUsersAndTeams, insertTeam, insertUser } from "./skillTestFixtures"

// put the spies back and delete the rows of each test
afterEach(async () => {
	mock.restore()
	if (isIsolatedInspectionDatabase) {
		await deleteTestUsersAndTeams()
	}
})

isolatedDatabaseTest("a Team gets the language of its first Skill, and only its leader finds the Team", async () => {
	stubRegistry("rust")
	const adminId = await insertUser("admin")
	const teamId = await insertTeam(adminId)
	const topicId = await insertSkill({ ownerId: adminId, teamId, packageName: "serde" })
	expect(await readSkillTeamOfLeader(adminId, "rust")).toBeNull()

	// the Team keeps the language under a new name
	await saveSkillTeamLanguage(adminId, topicId)
	await db
		.update(teams)
		.set({ name: `Crates ${teamId}` })
		.where(eq(teams.id, teamId))
	expect(await readSkillTeamOfLeader(adminId, "rust")).toEqual({ teamId, name: `Crates ${teamId}` })

	// an admin who doesn't lead the Team finds none
	expect(await readSkillTeamOfLeader(await insertUser("admin"), "rust")).toBeNull()
})

isolatedDatabaseTest("a language stays with its first Team, and a Team keeps its first language", async () => {
	stubRegistry("rust")
	const adminId = await insertUser("admin")
	const rustTeamId = await insertTeam(adminId)
	const otherTeamId = await insertTeam(adminId)
	await saveSkillTeamLanguage(
		adminId,
		await insertSkill({ ownerId: adminId, teamId: rustTeamId, packageName: "serde" }),
	)

	// a second Team doesn't get the same language, even from two Skills that are saved at once
	const otherSkillIds = [
		await insertSkill({ ownerId: adminId, teamId: otherTeamId, packageName: "tokio" }),
		await insertSkill({ ownerId: adminId, teamId: otherTeamId, packageName: "clap" }),
	]
	await Promise.all(otherSkillIds.map((topicId) => saveSkillTeamLanguage(adminId, topicId)))
	expect(await loadSkillTeamLanguages([rustTeamId, otherTeamId])).toEqual(["rust", null])

	// the first Team keeps its language after it gets a Skill of another language
	stubRegistry("go")
	await saveSkillTeamLanguage(
		adminId,
		await insertSkill({ ownerId: adminId, teamId: rustTeamId, packageName: "cobra" }),
	)
	expect(await loadSkillTeamLanguages([rustTeamId, otherTeamId])).toEqual(["rust", null])
})

isolatedDatabaseTest(
	"of two saves at once one Team gets the language, and the other save reports nothing",
	async () => {
		stubRegistry("rust")
		const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
		const adminId = await insertUser("admin")
		const firstTeamId = await insertTeam(adminId)
		const secondTeamId = await insertTeam(adminId)
		const secondSkillId = await insertSkill({ ownerId: adminId, teamId: secondTeamId, packageName: "serde" })

		// the first save has written the language and ends while the second one waits for it
		let secondSave = Promise.resolve()
		await db.transaction(async (transaction) => {
			await transaction.update(teams).set({ skillLanguage: "rust" }).where(eq(teams.id, firstTeamId))
			secondSave = saveSkillTeamLanguage(adminId, secondSkillId)
			await waitForLockedRequest()
		})

		// the Team of the second one stays without a language
		await secondSave
		expect(await loadSkillTeamLanguages([firstTeamId, secondTeamId])).toEqual(["rust", null])
		expect(reportErrorSpy).not.toHaveBeenCalled()
	},
)

isolatedDatabaseTest("of several Topics that join a Team at once, the oldest Skill gives the language", async () => {
	const readSkillPackageSpy = stubRegistry("rust")
	const adminId = await insertUser("admin")
	const teamId = await insertTeam(adminId)

	// an ordinary Topic is older than both Skills
	const [ordinaryTopic] = await db.insert(topics).values({ ownerId: adminId, teamId, name: "ordinary" }).returning()
	const oldestSkillId = await insertSkill({ ownerId: adminId, teamId, packageName: "serde" })
	const newestSkillId = await insertSkill({ ownerId: adminId, teamId, packageName: "tokio" })
	await saveSkillTeamLanguage(adminId, newestSkillId, ordinaryTopic?.id ?? "", oldestSkillId)
	expect(readSkillPackageSpy.mock.calls.map(([packageKey]) => packageKey)).toEqual(["cargo:serde"])
	expect(await loadSkillTeamLanguages([teamId])).toEqual(["rust"])
})

isolatedDatabaseTest("an ordinary Topic, a user who isn't an admin and a failed read store no language", async () => {
	const readSkillPackageSpy = stubRegistry("rust")
	// the owner of the Team saves a Skill without being an admin
	const ownerId = await insertUser("user")
	const teamId = await insertTeam(ownerId)
	await saveSkillTeamLanguage(ownerId, await insertSkill({ ownerId, teamId, packageName: "serde" }))

	// an admin saves an ordinary Topic
	const adminId = await insertUser("admin")
	const [ordinaryTopic] = await db.insert(topics).values({ ownerId, teamId, name: "ordinary" }).returning()
	await saveSkillTeamLanguage(adminId, ordinaryTopic?.id ?? "")
	expect(readSkillPackageSpy).not.toHaveBeenCalled()

	// the Skill stays saved if the registry doesn't respond, and the failure is reported
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	readSkillPackageSpy.mockRejectedValue(new Error("the registry is down"))
	await saveSkillTeamLanguage(adminId, await insertSkill({ ownerId, teamId, packageName: "tokio" }))
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
	expect(await loadSkillTeamLanguages([teamId])).toEqual([null])
})

// every package has a newest version and this language
function stubRegistry(
	skillLanguage: "rust" | "go",
): ReturnType<typeof spyOn<typeof skillPackageReleases, "readSkillPackage">> {
	spyOn(skillTeamLanguage, "readSkillTeamLanguage").mockResolvedValue(skillLanguage)
	return spyOn(skillPackageReleases, "readSkillPackage").mockResolvedValue({
		name: "package",
		versions: {},
		"dist-tags": { latest: "1.0.0" },
	})
}

async function insertSkill({
	ownerId,
	teamId,
	packageName,
}: {
	ownerId: string
	teamId: string
	packageName: string
}): Promise<string> {
	const id = crypto.randomUUID()
	const packageSkill: PackageSkill = { registry: "cargo", name: packageName }
	await db
		.insert(topics)
		.values({ id, ownerId, teamId, name: packageName, visibility: "public", topicKind: "skill", packageSkill })
	return id
}

// each Team's language, in the order of the ids
async function loadSkillTeamLanguages(teamIds: string[]): Promise<(string | null | undefined)[]> {
	const savedTeams = await db.select().from(teams).where(inArray(teams.id, teamIds))
	return teamIds.map((id) => savedTeams.find((savedTeam) => savedTeam.id === id)?.skillLanguage)
}
