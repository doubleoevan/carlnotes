// the Skill of a Finding's package on a real database: the same package in every major version of a Go module, never
// the same name in another registry, no private or deleted Skill, and the newest podcast episode beside the newest film
import { afterAll, beforeAll, expect, mock, spyOn } from "bun:test"
import { type TopicFinding, topicFinding } from "@carlnotes/contracts/findings"
import { skillPackageFromKey, toSkillSlug } from "@carlnotes/contracts/packageSkills"
import { SITE_URL } from "@carlnotes/contracts/site"
import { db } from "@carlnotes/db"
import { packageSkills } from "@carlnotes/db/schema/packageSkills"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { isolatedDatabaseTest } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import * as podcastEpisodeSettings from "@carlnotes/server/podcastEpisodeSettings"
import { eq, like } from "drizzle-orm"
import { loadMcpFindingSkills } from "../mcp/findingResults"
import { loadTopicUpdateFindings } from "../search/findingSearch"
import { loadTopicFindings } from "./findings"

// the id of every row of these tests starts with this text
const testId = `finding-skills-${crypto.randomUUID()}`
const [userId, adminId, topicId] = [`${testId}-user`, `${testId}-admin`, `${testId}-releases`]

// a Go module with a Skill for two of its major versions
const goModule = `go:github.com/${testId}/kettle`

beforeAll(async () => {
	spyOn(podcastEpisodeSettings, "isPodcastEpisodeRecordingConfigured").mockReturnValue(true)
	if (!isIsolatedInspectionDatabase) {
		return
	}

	// a user, an admin, and one public Topic with a Finding for each package
	for (const [id, accountRole] of [
		[userId, "user"],
		[adminId, "admin"],
	] as const) {
		await db
			.insert(users)
			.values({ id, name: id, email: `${id}@example.com`, username: id, usernameNormalized: id, role: accountRole })
	}
	await db.insert(topics).values({ id: topicId, ownerId: adminId, name: "Releases", visibility: "public" })
	await db.insert(scans).values({ id: testId, topicId, ownerId: adminId })
	for (const packageKey of [
		`${testId}-kettle`,
		`pypi:${testId}-kettle`,
		`${testId}-private`,
		`${testId}-deleted`,
		`${goModule}/v4`,
		`${goModule}/v2`,
	]) {
		await insertFinding(packageKey)
	}

	// a public Skill, a private Skill, a deleted Skill, and the Skills of two major versions of the Go module
	await insertSkillTopic(`${testId}-kettle`, "public")
	await insertSkillTopic(`${testId}-private`, "private")
	const deletedTopicId = await insertSkillTopic(`${testId}-deleted`, "public")
	await db.delete(topics).where(eq(topics.id, deletedTopicId))
	await insertSkillTopic(`${goModule}/v2`, "public")
	await insertSkillTopic(`${goModule}/v3`, "public")
})

afterAll(async () => {
	mock.restore()
	if (isIsolatedInspectionDatabase) {
		await db.delete(users).where(like(users.id, `${testId}%`))
		await db.delete(resources).where(like(resources.id, `${testId}%`))
		await db.delete(packageSkills).where(like(packageSkills.name, `%${testId}%`))
	}
})

isolatedDatabaseTest("a visitor reads the public Skill of the Finding's own package", async () => {
	const skillNamesByPackageKey = Object.fromEntries(
		(await loadTopicPageFindings(null)).map(({ title, skill }) => [title, skill?.name]),
	)
	expect(skillNamesByPackageKey).toEqual({
		[`${testId}-kettle`]: `Skill of ${testId}-kettle`,
		// the same name in another registry, a private Skill and a deleted Skill
		[`pypi:${testId}-kettle`]: undefined,
		[`${testId}-private`]: undefined,
		[`${testId}-deleted`]: undefined,
		// a major version without a Skill shows the newest version's Skill, and version 2 shows its own Skill
		[`${goModule}/v4`]: `Skill of ${goModule}/v3`,
		[`${goModule}/v2`]: `Skill of ${goModule}/v2`,
	})
})

isolatedDatabaseTest("an admin may make a Skill only for a package that no Skill Topic follows", async () => {
	const toAllowedSkillPackages = (topicFindings: TopicFinding[]): (string | null)[] =>
		topicFindings.filter(({ canMakeSkill }) => canMakeSkill).map(({ title }) => title)
	expect(toAllowedSkillPackages(await loadTopicPageFindings(adminId)).toSorted()).toEqual(
		[`${testId}-deleted`, `pypi:${testId}-kettle`].toSorted(),
	)
	expect(toAllowedSkillPackages(await loadTopicPageFindings(userId))).toEqual([])
	expect(toAllowedSkillPackages(await loadTopicPageFindings(null))).toEqual([])
})

isolatedDatabaseTest("a Finding's Skill has its newest podcast episode and its newest ready film", async () => {
	const kettleTopicId = await loadSkillTopicId(`${testId}-kettle`)
	expect(await loadKettleSkill()).toMatchObject({ latestPodcastEpisode: null, latestTopicVideoPodcastEpisode: null })

	// three podcast episodes: the first has a ready film, the second film still renders, and the third still records
	const filmedPodcastEpisodeId = await insertPodcastEpisode({
		skillTopicId: kettleTopicId,
		publishedDay: 1,
		topicVideoStatus: "ready",
	})
	const newestPodcastEpisodeId = await insertPodcastEpisode({
		skillTopicId: kettleTopicId,
		publishedDay: 2,
		topicVideoStatus: "rendering",
	})
	await insertPodcastEpisode({ skillTopicId: kettleTopicId, publishedDay: null, topicVideoStatus: null })
	expect(await loadKettleSkill()).toMatchObject({
		latestPodcastEpisode: { id: newestPodcastEpisodeId, episodeNumber: 2 },
		latestTopicVideoPodcastEpisode: { id: filmedPodcastEpisodeId, episodeNumber: 1, hasVideo: true },
	})
})

isolatedDatabaseTest("search and the MCP tools name the same Skills", async () => {
	const topicFindings = await loadTopicPageFindings(null)
	const findingIds = topicFindings.map(({ findingId }) => findingId)
	const kettleFinding = topicFindings.find(({ title }) => title === `${testId}-kettle`)
	const findingSearchRows = await loadTopicUpdateFindings(findingIds, null)
	expect(findingSearchRows.map(({ finding }) => [finding.findingId, finding.skill?.name]).toSorted()).toEqual(
		topicFindings.map(({ findingId, skill }) => [findingId, skill?.name]).toSorted(),
	)

	// a tool returns the title, the url and the package alone
	const mcpFindingSkills = await loadMcpFindingSkills(findingIds)
	expect(mcpFindingSkills.size).toBe(3)
	expect(mcpFindingSkills.get(kettleFinding?.findingId ?? "")).toEqual({
		title: `Skill of ${testId}-kettle`,
		url: expect.stringContaining(`${SITE_URL}/topics/${kettleFinding?.skill?.id}/`),
		package: { registry: "npm", name: `${testId}-kettle` },
	})
})

// the Topic's Findings as its page returns them
async function loadTopicPageFindings(readerId: string | null): Promise<TopicFinding[]> {
	const topicFindings = await loadTopicFindings({ topicId, userId: readerId })
	return topicFindings.map((loadedFinding) => topicFinding.parse(loadedFinding))
}

async function loadKettleSkill(): Promise<TopicFinding["skill"]> {
	return (await loadTopicPageFindings(null)).find(({ title }) => title === `${testId}-kettle`)?.skill
}

// a Finding with the package's key as its title
async function insertFinding(packageKey: string): Promise<void> {
	const resourceId = `${testId}-${packageKey}`
	const url = `https://example.com/${testId}/${encodeURIComponent(packageKey)}`
	await db.insert(resources).values({ id: resourceId, url, kind: "read", title: packageKey })
	await db
		.insert(findings)
		.values({ topicId, resourceId, scanId: testId, relevanceScore: 0.7, packageKey, packageVersion: "4.0.0" })
}

// a Skill Topic of this package
async function insertSkillTopic(packageKey: string, topicVisibility: "public" | "private"): Promise<string> {
	const id = `${testId}-skill-${packageKey}`
	const packageSkill = skillPackageFromKey(packageKey)

	// the Topic, then the package that it follows
	await db.insert(topics).values({
		id,
		ownerId: adminId,
		name: `Skill of ${packageKey}`,
		visibility: topicVisibility,
		topicKind: "skill",
		packageSkill,
	})
	await db.insert(packageSkills).values({ name: packageKey, slug: toSkillSlug(packageKey), topicId: id })
	return id
}

async function loadSkillTopicId(packageKey: string): Promise<string> {
	const [packageRow] = await db
		.select({ skillTopicId: packageSkills.topicId })
		.from(packageSkills)
		.where(eq(packageSkills.name, packageKey))
	return packageRow?.skillTopicId ?? ""
}

// a podcast episode that published on this day of January, or still records, with its film
async function insertPodcastEpisode({
	skillTopicId,
	publishedDay,
	topicVideoStatus,
}: {
	skillTopicId: string
	publishedDay: number | null
	topicVideoStatus: "ready" | "rendering" | null
}): Promise<string> {
	const id = crypto.randomUUID()
	await db.insert(podcastEpisodes).values({
		id,
		topicId: skillTopicId,
		billedUserId: adminId,
		status: publishedDay ? "published" : "recording",
		season: publishedDay && 2026,
		episodeNumber: publishedDay,
		publishedAt: publishedDay ? new Date(Date.UTC(2026, 0, publishedDay)) : null,
	})
	if (topicVideoStatus) {
		await db.insert(topicVideos).values({ podcastEpisodeId: id, status: topicVideoStatus })
	}
	return id
}
