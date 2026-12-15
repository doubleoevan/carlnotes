import { expect, test } from "bun:test"
import { toInspectionReadmeBadgeLabel } from "@carlnotes/contracts/inspectionReadmeBadges"
import { toInspectionReadmeBadgeFormats } from "./inspectionReadmeBadge"

test("all four tabs copy the same badge and canonical inspection page", () => {
	// include the Topic slug only in the page URL
	const topic = { id: "topic-12", name: "Bean Market Tech Stack inspection" }
	const badgeUrl = "https://carlnotes.com/badge/topic-12.svg"
	const inspectionTopicUrl =
		"https://carlnotes.com/topics/topic-12/bean-market-tech-stack-inspection?ref=inspection-badge"
	const badgeMarkdown = `[![tech stack](${badgeUrl})](${inspectionTopicUrl})`
	const badgeFormats = toInspectionReadmeBadgeFormats(topic, "tech stack")

	// check the same image in the prompt and both markup formats
	expect(badgeFormats.Markdown).toBe(badgeMarkdown)

	// append only the public Inspection kind for a new link
	const taggedBadgeUrl = toInspectionReadmeBadgeFormats(
		{ ...topic, visibility: "public", inspectionKind: "upgrades" },
		"tech stack",
	)
	expect(taggedBadgeUrl.Markdown).toContain(`${inspectionTopicUrl}&badgeKind=upgrades`)
	expect(
		toInspectionReadmeBadgeFormats({ ...topic, visibility: "public", inspectionKind: "private" }, "tech stack"),
	).toEqual(badgeFormats)
	// keep the same gated URL for invite-only and private Topics
	for (const repositoryVisibility of ["invite", "private"] as const) {
		expect(
			toInspectionReadmeBadgeFormats(
				{ ...topic, visibility: repositoryVisibility, inspectionKind: "upgrades" },
				"tech stack",
			),
		).toEqual(badgeFormats)
	}

	// preserve the canonical image and legacy links in the other formats
	expect(badgeFormats.HTML).toBe(`<a href="${inspectionTopicUrl}"><img src="${badgeUrl}" alt="tech stack"></a>`)
	expect(badgeFormats["Image URL"]).toBe(badgeUrl)
	expect(badgeFormats.Prompt).toBe(`Add the CarlNotes tech stack badge to README.md.
Badge: ${badgeMarkdown}
Place it with the existing badges near the top of the README, matching their order and formatting. If there are none, put it on its own line directly under the title. Change nothing else.`)
})

test("only supported inspection kinds have README badges", () => {
	// the label depends on the inspection kind alone
	expect(toInspectionReadmeBadgeLabel("upgrades")).toBe("tech stack")
	expect(toInspectionReadmeBadgeLabel("performance")).toBe("performance")
	expect(toInspectionReadmeBadgeLabel("quality")).toBe("quality")
	expect(toInspectionReadmeBadgeLabel("security")).toBe("security")
	for (const inspectionKind of [null, undefined, "unknown"]) {
		expect(toInspectionReadmeBadgeLabel(inspectionKind)).toBeNull()
	}
})
