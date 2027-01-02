import { afterAll, beforeAll, expect, spyOn } from "bun:test"
import { isSamePackage, skillPackageFromKey, toSkillSlug } from "@carlnotes/contracts/packageSkills"
import { db } from "@carlnotes/db"
import { hasPublicSkill } from "@carlnotes/db/findingSkills"
import { packageSkills } from "@carlnotes/db/schema/packageSkills"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, eq, inArray, like } from "drizzle-orm"
import * as dashboardRebuild from "../dashboardRebuild"
import { isIsolatedInspectionDatabase } from "../inspections/inspectionRecoveryFixtures"
import { isolatedDatabaseTest } from "../inspections/inspectionRecoveryTestFixtures"
import { filterTopicFindings } from "./maxTopicFindings"

// every row of these tests starts with this id
const testId = `findings-limit-${crypto.randomUUID()}`
const topicId = `${testId}-releases`

beforeAll(async () => {
	if (isIsolatedInspectionDatabase) {
		spyOn(dashboardRebuild, "rebuildTopicDashboardsById").mockResolvedValue()

		// one person with one Topic of 20 places and one Scan
		const userEmail = `${testId}@example.com`
		await db
			.insert(users)
			.values({ id: testId, name: testId, email: userEmail, username: testId, usernameNormalized: testId })
		await db.insert(topics).values({ id: topicId, ownerId: testId, name: "Releases", maxTopicFindings: 20 })
		await db.insert(scans).values({ id: testId, topicId, ownerId: testId })
	}
})

afterAll(async () => {
	if (isIsolatedInspectionDatabase) {
		await db.delete(users).where(eq(users.id, testId))
		await db.delete(resources).where(like(resources.id, `${testId}%`))
		await db.delete(packageSkills).where(like(packageSkills.name, `%${testId}%`))
	}
})

isolatedDatabaseTest("a Finding whose package has a public Skill takes none of the 20 places", async () => {
	// 21 packages without a Skill, and five packages with a Skill that rank last
	const plainPackageKeys = Array.from({ length: 21 }, (_, i) => `${testId}-plain-${i}`)
	const skillPackageKeys = Array.from({ length: 5 }, (_, i) => `${testId}-skill-${i}`)
	await insertFindings(plainPackageKeys, 0.7)
	await insertFindings(skillPackageKeys, 0.6)
	const skillTopicIds: string[] = []
	for (const packageKey of skillPackageKeys) {
		skillTopicIds.push(await insertSkillTopic(packageKey))
	}

	// the list keeps 20 packages without a Skill and all five packages with a Skill
	await filterTopicFindings(topicId)
	const keptPackageKeys = await loadFindingPackageKeys()
	expect(keptPackageKeys).toHaveLength(25)
	expect(keptPackageKeys).toEqual(expect.arrayContaining(skillPackageKeys))

	// one Skill goes away and another turns private, so both Findings rank with the others again
	const [deletedTopicId = "", privateTopicId = ""] = skillTopicIds
	await db.delete(topics).where(eq(topics.id, deletedTopicId))
	await db.update(topics).set({ visibility: "private" }).where(eq(topics.id, privateTopicId))
	await filterTopicFindings(topicId)
	expect(await loadFindingPackageKeys()).toEqual(
		keptPackageKeys.filter((packageKey) => packageKey !== skillPackageKeys[0] && packageKey !== skillPackageKeys[1]),
	)
})

isolatedDatabaseTest("the database compares two packages as the code does", async () => {
	// a Finding's package and the package of a Skill
	const goModuleKey = `go:github.com/${testId}/kettle`
	const packageKeyPairs = [
		[testId, testId],
		[goModuleKey, `${goModuleKey}/v2`],
		[`${goModuleKey}/v3`, `${goModuleKey}/v2`],
		[`go:gopkg.in/${testId}.v3`, `go:gopkg.in/${testId}.v2`],
		// another registry, a look-alike, a folder of the same module and two names that only end like a major version
		[`pypi:${testId}`, testId],
		[`${testId}s`, testId],
		[`${goModuleKey}/api`, `${goModuleKey}/v2`],
		[`cargo:${testId}-v2`, `cargo:${testId}-v3`],
		[`${goModuleKey}.v3`, `${goModuleKey}.v2`],
	] as const
	for (const [findingPackageKey, skillPackageKey] of packageKeyPairs) {
		const skillTopicId = await insertSkillTopic(skillPackageKey)
		await insertFindings([findingPackageKey], 0.9)
		const [findingRow] = await db
			.select({ hasPublicSkill })
			.from(findings)
			.where(and(eq(findings.topicId, topicId), eq(findings.packageKey, findingPackageKey)))

		// name the pair in a failure
		expect([findingPackageKey, skillPackageKey, findingRow?.hasPublicSkill]).toEqual([
			findingPackageKey,
			skillPackageKey,
			isSamePackage(findingPackageKey, skillPackageKey),
		])

		// leave nothing for the next pair
		await db.delete(topics).where(eq(topics.id, skillTopicId))
		await db.delete(packageSkills).where(eq(packageSkills.name, skillPackageKey))
		await db.delete(findings).where(eq(findings.packageKey, findingPackageKey))
	}
	expect(
		packageKeyPairs.map(([findingPackageKey, skillPackageKey]) => isSamePackage(findingPackageKey, skillPackageKey)),
	).toEqual([...[true, true, true, true], ...[false, false, false, false, false]])
})

// insert one Finding for each package, each with a slightly lower score than the Finding before
async function insertFindings(packageKeys: string[], firstRelevanceScore: number): Promise<void> {
	const resourceRows = packageKeys.map((packageKey) => ({
		id: `${testId}-${packageKey}`,
		url: `https://example.com/${testId}/${packageKey}`,
		kind: "read" as const,
	}))
	await db.insert(resources).values(resourceRows).onConflictDoNothing()
	await db.insert(findings).values(
		packageKeys.map((packageKey, i) => ({
			topicId,
			resourceId: `${testId}-${packageKey}`,
			scanId: testId,
			relevanceScore: firstRelevanceScore - i / 1000,
			packageKey,
			packageVersion: "2.0.0",
		})),
	)
}

// insert a public Skill Topic that follows the package, and return the Topic's id
async function insertSkillTopic(packageKey: string): Promise<string> {
	const id = crypto.randomUUID()
	const packageSkill = skillPackageFromKey(packageKey)

	// insert the Topic, then the package that the Topic follows
	await db
		.insert(topics)
		.values({ id, ownerId: testId, name: packageKey, visibility: "public", topicKind: "skill", packageSkill })
	await db.insert(packageSkills).values({ name: packageKey, slug: toSkillSlug(packageKey), topicId: id })
	return id
}

// the packages of the Topic's Findings, best first
async function loadFindingPackageKeys(): Promise<(string | null)[]> {
	const findingRows = await db
		.select({ packageKey: findings.packageKey })
		.from(findings)
		.where(inArray(findings.topicId, [topicId]))
		.orderBy(findings.relevanceScore)
	return findingRows.map(({ packageKey }) => packageKey).reverse()
}
