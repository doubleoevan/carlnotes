import { expect, test } from "bun:test"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { renderToStaticMarkup } from "react-dom/server"
import { SkillTopicSection } from "./SkillTopicSection"

test("only a Skill with a published guide has the section", () => {
	const packageSkill = { registry: "npm" as const, name: "hono" }
	const topicFieldsWithoutGuide = [
		{ packageSkill },
		{ topicKind: "releases" as const },
		{ inspectionKind: "quality" as const },
		{},
	]
	const sectionMarkups = topicFieldsWithoutGuide.map((topicFields) =>
		renderToStaticMarkup(<SkillTopicSection topic={toTestTopicResponse(topicFields)} />),
	)
	expect(sectionMarkups).toEqual(["", "", "", ""])
})

test("a published Skill says what its guide is for, and shows its install command and only confirmed advice", () => {
	const packageSkill = { registry: "npm" as const, name: "hono" }
	const versionRange = ">=5.0.0 <6.0.0"
	const skillFolderUrl = "https://github.com/carlnotes/skills/tree/main/skills/hono"
	const installCommand = "bunx --bun skills add carlnotes/skills --skill hono"
	const migrationGuideUrl = "https://hono.dev/migration"
	const skillTopic = toTestTopicResponse({
		packageSkill,
		publishedSkill: {
			folder: skillFolderUrl,
			install: installCommand,
			ranges: [versionRange],
			commit: "a".repeat(40),
			entries: [
				{
					...packageSkill,
					range: versionRange,
					source: migrationGuideUrl,
					api: "json",
					id: "a",
					lookFor: "An undefined response",
					why: "Throws TypeError",
					fix: "Use null",
					checkedThrough: "5.0.6",
					changedAt: "5.0.0",
					kinds: ["quality"],
				},
			],
		},
	})
	// Show nothing after the last confirmed entry is retired.
	const topicWithNoEntries = toTestTopicResponse({
		packageSkill,
		publishedSkill: {
			folder: skillFolderUrl,
			install: installCommand,
			ranges: [],
			commit: "a".repeat(40),
			entries: [],
		},
	})
	expect(renderToStaticMarkup(<SkillTopicSection topic={topicWithNoEntries} />)).toBe("")
	const skillMarkup = renderToStaticMarkup(<SkillTopicSection topic={skillTopic} />)
	expect(skillMarkup).toContain(
		"Tested changes in this package, so your coding agent works from the version you have installed.",
	)
	expect(skillMarkup).toContain('aria-expanded="true"')
	expect(skillMarkup).toContain(">hono<")
	expect(skillMarkup).toContain("lucide-cpu-ai")
	expect(skillMarkup).toMatch(/View on GitHub<svg(?=[^>]*lucide-external-link)(?=[^>]*aria-hidden="true")/)
	expect(skillMarkup).toMatch(/source<svg(?=[^>]*lucide-external-link)(?=[^>]*aria-hidden="true")/)
	expect(skillMarkup).toContain(`href="${migrationGuideUrl}"`)
	expect(skillMarkup).not.toContain("All versions")
	expect(skillMarkup).not.toContain("combobox")
	expect(skillMarkup).toContain(">Copy<")
	expect(skillMarkup).toContain('aria-label="Copy install command"')
	expect(skillMarkup).toContain('aria-live="polite"')
	expect(skillMarkup).toContain(`title="${installCommand}"`)
	expect(skillMarkup).toContain(`href="${skillFolderUrl}"`)
	expect(skillMarkup).toContain("<h3")
	expect(skillMarkup).toContain("<h4")
	expect(skillMarkup).toContain("<strong")
	expect(skillMarkup).toContain("<code")
	expect(skillMarkup).toContain("sentence-link")
	expect(skillMarkup).toContain("accordion-trigger")
	expect(skillMarkup.indexOf(">Skill<")).toBeLessThan(skillMarkup.indexOf("lucide-cpu-ai"))
	expect(skillMarkup.indexOf("lucide-cpu-ai")).toBeLessThan(skillMarkup.indexOf("Copy install command"))
	expect(skillMarkup.indexOf("Copy install command")).toBeLessThan(skillMarkup.indexOf(">hono<"))
	expect(skillMarkup.indexOf(">hono<")).toBeLessThan(skillMarkup.indexOf("View on GitHub"))
	expect(skillMarkup.indexOf("View on GitHub")).toBeLessThan(skillMarkup.indexOf("<h4"))
	for (const shownText of [
		migrationGuideUrl,
		skillFolderUrl,
		installCommand,
		"5.0.6",
		"Throws TypeError",
		"Use null",
		"Copy install command",
	]) {
		expect(skillMarkup).toContain(shownText)
	}
})
