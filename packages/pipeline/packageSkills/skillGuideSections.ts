import type { SkillEvidence } from "@carlnotes/contracts/packageSkills"
import { isLastNamePartOfPackage } from "../inspections/packageTagNames"
import { toMajorVersion } from "../inspections/packageVersions"
import { toPlainHeadingText } from "../majorReleases/versionSection"
import { isFixText, separateFixes } from "./skillMigrationAdvice"

// what the sections of a page share. pageVersion is the release that the whole page is about
type GuideDetails = Omit<SkillEvidence, "text"> & { pageVersion?: string }

// the most text that one request reads
const MAX_SECTION_CHARACTERS = 2_400
// how much of a heading is searched for its version
const MAX_HEADING_CHARACTERS = 300
// the second line of a section that holds nothing but fixes
const FIX_HEADING = "### Fixes"
// what a section tells of, in the order that a job reads the sections
const GUIDE_SECTION_KINDS = ["breaking", "change", "fix"] as const
// the words that tell of a change for the code that uses a package
const CHANGE_WORDS_PATTERN =
	"break(?:s|ing)?|(?:remov|replac|requir|renam)(?:e[sd]?|ing)|removal|migrat\\w*|incompatib\\w*|no longer|unsupported|" +
	"drop(?:s|ped|ping)?|now|previously|throws?|rejects?|minimum|(?:by|new) defaults?|defaults? (?:\\S+ ){0,7}to"
// a heading with one of these words marks all text below the heading as a change.
// "Changed" alone does not count, because many lists have that heading
const CHANGE_HEADING_PATTERN = new RegExp(
	`\\b(?:${CHANGE_WORDS_PATTERN}|upgrad\\w*|behaviou?r changes?|major changes)\\b`,
	"i",
)
// a line of a release history with one of these words tells of a change
const CHANGE_LINE_PATTERN = new RegExp(`\\b(?:${CHANGE_WORDS_PATTERN}|chang(?:e[sd]?|ing))\\b`, "i")
// a line about the maker's own documentation, tests or builds
const INTERNAL_LINE_PATTERN = /(?:^|[\s[*])(?:docs?|tests?|ci|bench)(?:\([\w-]+\))?(?:\*\*)?[:\]]/i

// Extract only a migration heading or a release number at the start of a heading.
function toHeadingReleaseLabel(headingLine: string, guideDetails: GuideDetails): string | undefined {
	const [, headingMarks = "", headingText = ""] =
		/^(#{1,3})\s+(.+)$/.exec(headingLine.slice(0, MAX_HEADING_CHARACTERS)) ?? []
	const headingTitle = toPlainHeadingText(headingText).replaceAll("[", "").trim()
	// Take a heading of the third level only with a full version, because most headings of this level name a change.
	if (headingMarks.length === 3) {
		const version = toHeadingVersion(headingTitle, guideDetails) ?? ""
		return /^\d+\.\d+\.\d/.test(version) ? version : undefined
	}
	const targetVersion = headingTitle.match(
		/^(?:.*?\b(?:to|upgrade to|upgrading to)\s+(?:[a-z-]+\s+)?|[A-Za-z-]+\s+(?=v?\d+.*upgrade guide))v?(\d+(?:\.\d+){0,2})(?=\b)/i,
	)?.[1]
	if (targetVersion && /\b(?:upgrade|upgrading|migrat\w*|v?\d+[.]\d+.*to)\b/i.test(headingTitle)) {
		return targetVersion
	}
	return toHeadingVersion(headingTitle, guideDetails) ?? toMajorVersionAfterMigration(headingTitle, guideDetails)
}

// Read the version that a heading starts with. The package's name can stand before the version, as in "## Gin v1.13.0".
function toHeadingVersion(headingTitle: string, guideDetails: GuideDetails): string | undefined {
	const [, writtenName = "", headingVersion = ""] =
		/^(?:(?!v\d)([a-z@][\w@/.-]*?)(?:\s+|@))?v?(\d+(?:\.\d+){1,3})(?=\b)/i.exec(headingTitle) ?? []
	const isPackageHeading =
		!writtenName ||
		/^(?:version|release)$/i.test(writtenName) ||
		isNameOfPackage({ writtenName, packageName: guideDetails.name })

	// A shorter number can also be a runtime's, as in "22.12 is the new minimum".
	const isReleaseVersion =
		/^\d+\.\d+\.\d/.test(headingVersion) || (headingVersion && stableBoundary(guideDetails, headingVersion))
	return isPackageHeading && isReleaseVersion ? headingVersion : undefined
}

// A heading such as "Migration from v7" is about version 8, if that is the newest major version.
function toMajorVersionAfterMigration(
	headingTitle: string,
	{ name: packageName, version }: GuideDetails,
): string | undefined {
	const [, writtenName = "", previousMajorVersion] =
		/\b(?:migrat|upgrad)\w*\s+from\s+(?:([a-z][\w.-]*)\s+)?v?(\d+)(?:\.(?:\d+|x))*\W*$/i.exec(headingTitle) ?? []
	const newestMajorVersion = toMajorVersion(version)
	const isPackageHeading =
		!writtenName || writtenName.toLowerCase() === "version" || isNameOfPackage({ writtenName, packageName })

	// The version after the one that the heading names has to be the newest.
	return isPackageHeading && Number(previousMajorVersion) + 1 === newestMajorVersion
		? String(newestMajorVersion)
		: undefined
}

// Accept the whole name of a package or its last part.
function isNameOfPackage({ writtenName, packageName }: { writtenName: string; packageName: string }): boolean {
	return (
		writtenName.toLowerCase() === packageName.toLowerCase() || isLastNamePartOfPackage({ writtenName, packageName })
	)
}

// Use a guide's named major or minor only if the registry lists a stable boundary.
function stableBoundary(guideDetails: GuideDetails, targetVersion: string): string | undefined {
	return guideDetails.versions.find((version) => {
		const versionNumber = version.replace(/^v/, "")
		return versionNumber === targetVersion || versionNumber.startsWith(`${targetVersion}.`)
	})
}

/**
 * Returns the major version that the address of an upgrade page names, or undefined if the address names no version.
 */
export function toUpgradePageMajorVersion(url: string): string | undefined {
	// Match /v4/changelog, /upgrading-3-to-4, /4_0_0/MIGRATE and /migration-guide-4-0.
	const path = new URL(url).pathname
	return (
		path.match(/\/v(\d+)\/(?:changelog|migration|upgrad)/i)?.[1] ??
		path.match(/(?:upgrade|upgrading|migrate)(?:-v?[\d.x-]+)?-to-v?(\d+)/i)?.[1] ??
		path.match(/\/(\d+)_\d+_\d+\/MIGRATE/i)?.[1] ??
		path.match(/(?:migrat|upgrad)\w*[-/](?:guide-)?(?:version-)?v?(\d+)(?![\d_])/i)?.[1]
	)
}

/**
 * Checks whether the address of a page names an upgrade. The changelog of one major version also counts, as in
 * /v4/changelog. Any other changelog does not count, and neither does a release page.
 */
export function isUpgradePage(url: string): boolean {
	const { hostname, pathname } = new URL(url)
	if (hostname !== "github.com") {
		return /[/_-](?:migrat|upgrad)|\/v\d+\/changelog/i.test(pathname)
	}
	// Leave out the names of the repository and of its owner.
	const filePath = pathname.match(/^\/[^/]+\/[^/]+\/blob\/[^/]+(\/.+)$/)?.[1] ?? ""
	return /[/_-](?:migrat|upgrad)/i.test(filePath) && !/\/changelog\.mdx?$/i.test(filePath)
}

// Never give a changelog's earlier release credit for an unrelated newer heading.
function groupLinesByRelease(guideDetails: GuideDetails, guideText: string): Map<string, string[]> {
	const majorVersion = guideDetails.version.replace(/^v/, "").split(".")[0]
	const linesByRelease = new Map<string, string[]>()
	let releaseLabel = guideDetails.pageVersion?.replace(/^v/, "") ?? toUpgradePageMajorVersion(guideDetails.url)
	let inFence = false
	// Match release headings outside code. An unsupported new major stays out.
	for (const line of guideText.split("\n")) {
		if (/^\s*(?:~~~|\x60{3})/.test(line)) {
			inFence = !inFence
		}
		const headingReleaseLabel = !inFence && line.startsWith("#") ? toHeadingReleaseLabel(line, guideDetails) : undefined
		releaseLabel = headingReleaseLabel ?? releaseLabel
		// Keep only sections in the selected release family.
		if (!releaseLabel || releaseLabel.split(".")[0] !== majorVersion) {
			continue
		}
		if (!linesByRelease.has(releaseLabel)) {
			linesByRelease.set(releaseLabel, [])
		}
		// Keep the original order within a release. Each section gets the release's heading again.
		if (!headingReleaseLabel) {
			linesByRelease.get(releaseLabel)!.push(line)
		}
	}
	return linesByRelease
}

// Keep the lines of a release history that tell of a change, with the text that introduces them.
function keepChangeLines(sectionBody: string): string {
	const [listIntroduction = "", ...listItems] = sectionBody.split(/\n(?=[-*+] )/)
	const hasChangeWords = (historyText: string): boolean =>
		CHANGE_LINE_PATTERN.test(historyText.replace(/\]\([^()\s]*\)/g, "]"))
	const changeItems = listItems.filter(
		(listItem) => hasChangeWords(listItem) && !INTERNAL_LINE_PATTERN.test(listItem.slice(0, 160)),
	)
	return changeItems.length || hasChangeWords(listIntroduction) ? [listIntroduction, ...changeItems].join("\n") : ""
}

// Keep section headings inside code examples as part of that example.
function* migrationSections(text: string) {
	let lines: string[] = []
	let fence: string | undefined
	for (const line of text.split("\n")) {
		const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
		if (marker) {
			fence = !fence ? marker : marker.startsWith(fence) ? undefined : fence
		}
		// Start a separate request at each real heading.
		if (!fence && /^#{1,5} /.test(line) && lines.length) {
			yield lines.join("\n")
			lines = []
		}
		lines.push(line)
	}
	// Emit the final section even when the last line ends without a newline.
	if (lines.length) {
		yield lines.join("\n")
	}
}

// Ignore a trailing navigation list only when it repeats at least three actual headings.
function withoutGuideNavigation(text: string) {
	const navigation = [...text.matchAll(/\n(?:#{1,6}[ \t]*\n)?[ \t]*(?:on this page|table of contents)[ \t]*\n/gi)].at(
		-1,
	)
	if (!navigation) {
		return text
	}
	const before = text.slice(0, navigation.index)
	const after = text.slice(navigation.index + navigation[0].length)
	// Keep prose or another section after the navigation label.
	if (/^#{1,6} |^```|^~~~/m.test(after)) {
		return text
	}
	const titles = new Set(Array.from(before.matchAll(/^#{1,6}[ \t]+(.+)$/gm), (match) => match[1]!.trim()))
	const rows = after
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
	// Keep the text unless the footer repeats distinct section titles.
	const earlierLines = new Set(before.split("\n").map((line) => line.replace(/^#{1,6}\s+/, "").replace(/\s/g, "")))
	if (
		rows.some((line) => line.length > 120 || !earlierLines.has(line.replace(/\s/g, ""))) ||
		new Set(rows.filter((row) => titles.has(row))).size < 3
	) {
		return text
	}
	// Discard only the repeated navigation.
	return before
}

// Break a dense list at item boundaries before it can exhaust a writer response.
function* splitLongMigrationLists(section: string) {
	const blocks = section.split(/\n(?=(?:[-*+] |\|[ \t]*(?:\n|$)))/)
	if (blocks.length <= 7 || /^```|^~~~/m.test(section)) {
		yield section
		return
	}
	const introduction = blocks.shift()!
	// Preserve the heading and the explanation of what the list describes.
	const prefix = introduction.length <= 650 ? introduction : introduction.split("\n")[0]!
	for (let offset = 0; offset < blocks.length; offset += 6) {
		yield [offset === 0 ? introduction : prefix, ...blocks.slice(offset, offset + 6)].join("\n")
	}
}

function* splitLongGuideSections(content: string) {
	// Prefer a complete paragraph, then a line, when one section exceeds the input allowance.
	let rest = content
	while (rest.length > MAX_SECTION_CHARACTERS) {
		const paragraphEnd = rest.lastIndexOf("\n\n", MAX_SECTION_CHARACTERS)
		const lineEnd = rest.lastIndexOf("\n", MAX_SECTION_CHARACTERS)
		const middleOffset = MAX_SECTION_CHARACTERS / 2
		let excerptEnd =
			paragraphEnd > middleOffset ? paragraphEnd : lineEnd > middleOffset ? lineEnd : MAX_SECTION_CHARACTERS
		// Keep both halves of an emoji together.
		if (/[\uD800-\uDBFF]/.test(rest[excerptEnd - 1]!)) {
			excerptEnd--
		}
		// Preserve the remainder even when it is shorter than a normal section.
		yield rest.slice(0, excerptEnd)
		rest = rest.slice(excerptEnd).trimStart()
	}
	if (rest.trim()) {
		yield rest
	}
}

// Count the marks of the heading that a text starts with. Return 0 for a text without a heading there.
function toHeadingLevel(markdownText = ""): number {
	return /^(#{1,5}) /.exec(markdownText)?.[1]?.length ?? 0
}

// List each section with the headings above it. A heading that has only sections below it is no section itself.
function listHeadedSections(migrationText: string): { sectionHeadings: string[]; sectionBody: string }[] {
	let currentHeadings: string[] = []
	const sectionTexts = [...migrationSections(migrationText)]
	return sectionTexts.flatMap((sectionText, sectionIndex) => {
		// A text before the first heading has no level.
		const headingLevel = toHeadingLevel(sectionText)
		const isParentHeading = toHeadingLevel(sectionTexts[sectionIndex + 1]) > headingLevel
		if (!headingLevel) {
			return sectionText.trim() ? [{ sectionHeadings: currentHeadings, sectionBody: `\n${sectionText}` }] : []
		}
		// Replace the headings of this level and below.
		const sectionHeading = sectionText.split("\n", 1)[0]!
		const parentHeadings = currentHeadings.filter((currentHeading) => toHeadingLevel(currentHeading) < headingLevel)
		currentHeadings = [...parentHeadings, sectionHeading.slice(0, MAX_HEADING_CHARACTERS)]
		const sectionBody = sectionText.slice(sectionHeading.length)
		return sectionBody.trim() || !isParentHeading ? [{ sectionHeadings: currentHeadings, sectionBody }] : []
	})
}

// Keep a change with its examples. Never pack a dense list with the next change.
function splitIntoExcerpts({ migrationText, isFullGuide }: { migrationText: string; isFullGuide: boolean }): string[] {
	return listHeadedSections(withoutGuideNavigation(migrationText)).flatMap(({ sectionHeadings, sectionBody }) => {
		// Keep a full guide intact and restrict a release history to its changes.
		const isChangeSection =
			isFullGuide || sectionHeadings.some((sectionHeading) => CHANGE_HEADING_PATTERN.test(sectionHeading))
		const changeText = isChangeSection ? sectionBody : keepChangeLines(sectionBody)
		if (!isChangeSection && !changeText) {
			return []
		}
		// Repeat the headings for every bounded excerpt. The last heading of a page can be a change by itself.
		const sectionExcerpts = [...splitLongMigrationLists(changeText)].flatMap((sectionPart) => [
			...splitLongGuideSections(sectionPart),
		])
		return (sectionExcerpts.length ? sectionExcerpts : [""]).map((sectionExcerpt) =>
			[...sectionHeadings, sectionExcerpt.trim()].join("\n").trim(),
		)
	})
}

/**
 * Splits a page into sections that each start with their release. The fixes of a release get sections of their own.
 */
export function releaseGuideSections(
	{ pageVersion, ...guideDetails }: GuideDetails,
	guideText: string,
): SkillEvidence[] {
	const linesByReleaseLabel = groupLinesByRelease({ ...guideDetails, pageVersion }, guideText)
	const isFullGuide = isUpgradePage(guideDetails.url)
	const result: SkillEvidence[] = []
	// Locate each heading in the ordered release history.
	for (const [releaseLabel, lines] of linesByReleaseLabel) {
		const version = stableBoundary(guideDetails, releaseLabel)
		if (!version) {
			continue
		}
		// Repeat the original published boundary for every bounded excerpt.
		const releaseTitle = `## v${version.replace(/^v/, "")}`
		const { migrationText, fixText } = separateFixes(lines.join("\n"))
		const releaseExcerpts = splitIntoExcerpts({ migrationText, isFullGuide })
		// Remove the links of the fixes, and move each heading among the fixes below the heading "Fixes".
		const fixTextWithoutHeading = fixText.replace(/^#{1,6} .*\n+/, "").replace(/^#{1,6} /gm, "##### ")
		const fixExcerpts = Array.from(splitLongGuideSections(fixTextWithoutHeading.replace(/\]\([^()\s]*\)/g, "]")))
		releaseExcerpts.push(...fixExcerpts.map((fixExcerpt) => `${FIX_HEADING}\n${fixExcerpt}`))
		result.push(
			...releaseExcerpts.map((releaseExcerpt) => ({
				...guideDetails,
				version,
				text: `${releaseTitle}\n${releaseExcerpt}`,
			})),
		)
	}
	return result
}

/**
 * Returns the releases that a page explains: the release of the whole page, and each release that a heading names.
 */
export function listExplainedVersions(guideDetails: GuideDetails, guideText: string): string[] {
	return [...groupLinesByRelease(guideDetails, guideText).keys()].flatMap(
		(releaseLabel) => stableBoundary(guideDetails, releaseLabel) ?? [],
	)
}

/**
 * Puts the sections that tell of a breaking change first and the fixes last, because a job can run out of its budget.
 */
export function orderGuideSections(guideSections: SkillEvidence[]): SkillEvidence[] {
	const sectionsByKind = Map.groupBy(guideSections, toSectionKind)
	return GUIDE_SECTION_KINDS.flatMap((sectionKind) => sectionsByKind.get(sectionKind) ?? [])
}

function toSectionKind({ text, url, version }: SkillEvidence): (typeof GUIDE_SECTION_KINDS)[number] {
	if (isFixText(text)) {
		return "fix"
	}
	// Count an upgrade page, the first release of a major version and a heading about a change as breaking.
	const isBreakingSection =
		isUpgradePage(url) ||
		version.endsWith(".0.0") ||
		text.split("\n").some((sectionLine) => toHeadingLevel(sectionLine) > 0 && CHANGE_HEADING_PATTERN.test(sectionLine))
	return isBreakingSection ? "breaking" : "change"
}

/** A section that a job has read. */
export type AlreadyReadSection = Pick<SkillEvidence, "url" | "text" | "version">

/**
 * Joins the fixes of several releases into few sections at the end of a guide. Keeps each joined section that the job
 * has read, because a job pays again for every section that changes.
 */
export function joinFixSections(
	guideSections: SkillEvidence[],
	alreadyReadSections: AlreadyReadSection[],
): SkillEvidence[] {
	const keptFixSectionByText = new Map<string, SkillEvidence>()
	const joinedFixSections: SkillEvidence[] = []
	let joinedFixSection: SkillEvidence | undefined
	for (const fixSection of guideSections.filter(({ text }) => isFixText(text))) {
		// Write the release below the heading "Fixes", so that the text stays one section of fixes.
		const [releaseTitle = "", , ...fixLines] = fixSection.text.split("\n")
		const releaseFixText = [`##${releaseTitle}`, ...fixLines].join("\n")

		// Take the first section with these fixes, because the halves of a divided section come after that section.
		const alreadyReadSection = alreadyReadSections.find(({ text }) => text.includes(releaseFixText))
		if (alreadyReadSection) {
			keptFixSectionByText.set(alreadyReadSection.text, { ...fixSection, ...alreadyReadSection })
			continue
		}

		// Start another section if the current section is full.
		if (!joinedFixSection || joinedFixSection.text.length + releaseFixText.length >= MAX_SECTION_CHARACTERS) {
			joinedFixSection = { ...fixSection, text: `${releaseTitle}\n${FIX_HEADING}` }
			joinedFixSections.push(joinedFixSection)
		}
		joinedFixSection.text += `\n${releaseFixText}`
	}
	return [
		...guideSections.filter(({ text }) => !isFixText(text)),
		...keptFixSectionByText.values(),
		...joinedFixSections,
	]
}
