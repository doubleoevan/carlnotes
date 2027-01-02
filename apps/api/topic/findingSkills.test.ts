// the Skills of a page of Findings: one query for the page, no private Skill in a result, and who may make a Skill
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import {
	ADMIN_USER_ACCESS_ROW,
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
} from "@carlnotes/db/connectionPoolStub"
import * as podcastEpisodeSettings from "@carlnotes/server/podcastEpisodeSettings"
import { loadFindingSkills } from "./findingSkills"

// let the podcast episode reads run, as if podcasts were set up
beforeEach(() => {
	spyOn(podcastEpisodeSettings, "isPodcastEpisodeRecordingConfigured").mockReturnValue(true)
})
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// this many Findings, each about another package
function toFindingRows(findingCount: number): { findingId: string; packageKey: string }[] {
	return Array.from({ length: findingCount }, (_, i) => ({ findingId: `finding-${i}`, packageKey: `package-${i}` }))
}

// return a Skill for each of these Findings from the Skill read, and the user's row from the access read
function stubSkillReads(
	skillVisibilities: Record<string, "public" | "private">,
	userAccessRow: unknown[] = FREE_USER_ACCESS_ROW,
): SentQuery[] {
	return stubConnectionPool(({ text }) => {
		// a Skill's columns in the order of its read
		if (text.includes('from "findings"')) {
			return Object.entries(skillVisibilities).map(([findingId, skillVisibility]) => {
				const packageKey = findingId.replace("finding", "package")
				return [findingId, packageKey, `skill-of-${findingId}`, "A Skill", "owner-1", skillVisibility, null, "skill"]
			})
		}

		// every other query but the access read returns no rows
		return text.includes('from "users"') ? [userAccessRow] : []
	})
}

test("one query reads the Skills of 25 Findings, and a longer page sends no more queries", async () => {
	const publicSkillVisibilities = Object.fromEntries(
		toFindingRows(25).map(({ findingId }) => [findingId, "public" as const]),
	)
	const sentQueries = stubSkillReads(publicSkillVisibilities)
	const findingSkills = await loadFindingSkills(toFindingRows(25), null)
	expect([...findingSkills.values()].filter(({ skill }) => skill)).toHaveLength(25)
	expect(sentQueries.filter(({ text }) => text.includes("package_skills"))).toHaveLength(1)

	// a page of one Finding sends as many queries
	const shortPageQueries = stubSkillReads({ "finding-0": "public" })
	await loadFindingSkills(toFindingRows(1), null)
	expect(shortPageQueries).toHaveLength(sentQueries.length)
})

test("Findings about no package cost no query", async () => {
	const sentQueries = stubSkillReads({})
	expect(await loadFindingSkills([{ findingId: "finding-0", packageKey: null }], "admin-1")).toEqual(new Map())
	expect(sentQueries).toEqual([])
})

test("no result names a private Skill, and only an admin may make a Skill, for a package without one", async () => {
	const skillVisibilities = { "finding-0": "public", "finding-1": "private" } as const
	const loadShownSkills = async (userId: string | null, userAccessRow?: unknown[]): Promise<unknown[]> => {
		stubSkillReads(skillVisibilities, userAccessRow)
		const findingSkills = await loadFindingSkills(toFindingRows(3), userId)
		return [...findingSkills.values()].map(({ skill, canMakeSkill }) => ({ skillId: skill?.id, canMakeSkill }))
	}

	// a visitor and a user read the public Skill alone
	const shownPublicSkills = [{ skillId: "skill-of-finding-0" }, {}, {}]
	expect(await loadShownSkills(null)).toEqual(shownPublicSkills)
	expect(await loadShownSkills("user-1")).toEqual(shownPublicSkills)

	// the private Skill takes its package, so an admin may make a Skill for the third package only
	expect(await loadShownSkills("admin-1", ADMIN_USER_ACCESS_ROW)).toEqual([
		{ skillId: "skill-of-finding-0" },
		{},
		{ canMakeSkill: true },
	])
})
