// tests for the Skill action of a Finding: a link to the Skill's page, an admin's Make a Skill button, or nothing
import { expect, test } from "bun:test"
import { toTopicPath } from "@carlnotes/contracts/seo"
import type { FindingSkillActionProps } from "@carlnotes/core/components/FindingSkillAction"
import { VITE_STORY_SKILL } from "@carlnotes/core/lib/releasesTopicStories"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderWithRouter } from "@/components/chat/renderWithRouter"
import { FindingSkillAction } from "./FindingSkillAction"

const RELEASE_FINDING: FindingSkillActionProps["finding"] = {
	findingId: "release-vite",
	title: "vite 8.0.0",
	url: "https://vite.dev/guide/migration",
}

// the html of a Finding's action inside the page's router and its query client
const toSkillActionMarkup = (findingFields: Partial<FindingSkillActionProps["finding"]>): Promise<string> =>
	renderWithRouter(
		<QueryClientProvider client={new QueryClient()}>
			<FindingSkillAction finding={{ ...RELEASE_FINDING, ...findingFields }} />
		</QueryClientProvider>,
	)

test("a package with a Skill links the Skill's page in a new tab, also for an admin", async () => {
	const skillMarkup = await toSkillActionMarkup({ skill: VITE_STORY_SKILL, canMakeSkill: true })
	expect(skillMarkup).toMatch(/View Skill<svg[^>]*lucide-external-link/)
	expect(skillMarkup).toContain(`href="${toTopicPath(VITE_STORY_SKILL)}"`)
	expect(skillMarkup).toContain('target="_blank"')
	expect(skillMarkup).not.toContain("Make a Skill")
})

test("an admin gets the button for a package without a Skill, and everybody else gets nothing", async () => {
	expect(await toSkillActionMarkup({ canMakeSkill: true })).toMatch(/<button.*Make a Skill<\/button>/)
	expect(await toSkillActionMarkup({})).toBe("")
})
