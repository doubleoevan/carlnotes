// check which address counts as a package's repository, and which of a release's own notes are about the release
import { expect, test } from "bun:test"
import { findNugetSource, listNoteLines, removeEarlierLines, toVersionNotes } from "./nugetReleaseNotes"
import type { NugetSpecification } from "./nugetSpecification"

const findSource = (specificationFields: Partial<NugetSpecification>): ReturnType<typeof findNugetSource> =>
	findNugetSource({ dependencyGroups: [], ...specificationFields })

test("a package comes from the repository that it names, in any form of the address", () => {
	const repositoryUrls = [
		"https://github.com/acme/kettle",
		"https://github.com/acme/kettle.git",
		"http://github.com/acme/kettle",
		"git://github.com/acme/kettle.git",
		"git+https://github.com/acme/kettle",
	]
	for (const repositoryUrl of repositoryUrls) {
		expect(findSource({ repositoryUrl, projectUrl: "https://github.com/acme/website" })).toEqual({
			repositoryUrl: "https://github.com/acme/kettle",
		})
	}
})

test("a linked changelog or a project page on GitHub names the repository of a package that names none", () => {
	expect(findSource({ projectUrl: "https://github.com/acme/kettle" })?.repositoryUrl).toBe(
		"https://github.com/acme/kettle",
	)
	const releaseNotes = "See https://github.com/acme/kettle/blob/v2.0.0/src/Kettle/CHANGELOG.md#200 for the changes."
	expect(findSource({ projectUrl: "https://kettle.example", releaseNotes })).toEqual({
		repositoryUrl: "https://github.com/acme/kettle",
		changelog: { path: "src/Kettle/CHANGELOG.md", commitOrTag: "v2.0.0" },
	})

	// an address of another site is returned as it is, and a release with no address has no source
	expect(findSource({ projectUrl: "https://kettle.example" })).toEqual({ repositoryUrl: "https://kettle.example" })
	expect(findSource({})).toBeUndefined()
})

test("only a changelog of the package's own repository counts as the package's", () => {
	const repositoryUrl = "https://github.com/acme/kettle"
	const toChangelog = (releaseNotes: string): unknown => findSource({ repositoryUrl, releaseNotes })?.changelog
	expect(toChangelog("https://github.com/Acme/Kettle/blob/main/changelog.md")).toEqual({
		path: "changelog.md",
		commitOrTag: "main",
	})

	// the first link to a changelog counts, after links to other files
	const twoLinks =
		"https://github.com/acme/kettle/blob/core-2.0.0/RELEASENOTES.md\nhttps://github.com/acme/kettle/blob/core-2.0.0/src/Kettle/CHANGELOG.md"
	expect(toChangelog(twoLinks)).toEqual({ path: "src/Kettle/CHANGELOG.md", commitOrTag: "core-2.0.0" })

	// a link can end its sentence, as in the notes of every OpenTelemetry package
	for (const sentenceEnd of [".", ".\n", ", or ask us", "..."]) {
		const linkSentence = `For detailed changes see: https://github.com/acme/kettle/blob/main/CHANGELOG.md${sentenceEnd}`
		expect(toChangelog(linkSentence)).toEqual({ path: "CHANGELOG.md", commitOrTag: "main" })
	}

	// another repository, a page of releases and another site have no changelog of this package
	expect(toChangelog("https://github.com/acme/samovar/blob/main/CHANGELOG.md")).toBeUndefined()
	expect(toChangelog("https://github.com/acme/kettle/releases/tag/v2.0.0")).toBeUndefined()
	expect(toChangelog("https://kettle.example/acme/kettle/blob/main/CHANGELOG.md")).toBeUndefined()
})

test("notes with text are the release's notes, and notes that only link to others are none", () => {
	expect(toVersionNotes("- Add a timer to `Kettle.Boil`", "2.0.0")).toBe("- Add a timer to `Kettle.Boil`")
	expect(toVersionNotes("See https://kettle.example/notes for the notes of this release.", "2.0.0")).toBe("")
	expect(toVersionNotes("https://github.com/acme/kettle/releases", "2.0.0")).toBe("")
	expect(toVersionNotes("", "2.0.0")).toBe("")

	// a link beside a whole text leaves the text
	const longNotes = `${"Kettle boils the water of every cup twice as fast as before. ".repeat(2)}https://kettle.example`
	expect(toVersionNotes(longNotes, "2.0.0")).toBe(longNotes)
})

test("notes that go on with earlier versions end before the first one", () => {
	const historyNotes = ["## v2.1.0", "- Add a timer", "", "## v2.0.4", "- Fix a leak"].join("\n")
	expect(toVersionNotes(historyNotes, "2.1.0")).toBe("## v2.1.0\n- Add a timer")

	// other forms of a version's line
	const earlierLines = [
		"Version 2.0.4",
		"* 2.0.4 - 2025-01-01",
		"Release: v2.0.4",
		"2.0.4 • Fixed",
		"## [2.0.4] - 2025-01-01",
		"## Changes in 2.0.4:",
	]
	for (const earlierLine of earlierLines) {
		expect(toVersionNotes(`- Add a timer\n${earlierLine}\n- Fix a leak`, "2.1.0")).toBe("- Add a timer")
	}

	// a number inside a sentence and a later version end nothing
	const plainNotes = "- Needs 1.5 seconds less\n2.2.0 will drop the old lid"
	expect(toVersionNotes(plainNotes, "2.1.0")).toBe(plainNotes)
})

test("a whole changelog has notes for a version unless the changelog starts with an earlier version", () => {
	const changelogTitle = "# Changelog\n\nAll notable changes to this project will be documented in this file.\n"
	const earlierNotes = "## [2.0.4] - 2025-01-01\n### Fixed\n- Fix a leak"
	const packageNotes = `${changelogTitle}\n## [2.1.0] - 2026-01-01\n### Added\n- Add a timer`
	expect(toVersionNotes(`${packageNotes}\n\n${earlierNotes}`, "2.1.0")).toBe(packageNotes)

	// the package was built before its changelog was brought up to date
	expect(toVersionNotes(`${changelogTitle}\n${earlierNotes}`, "2.1.0")).toBe("")

	// notes that name no version are about this release
	expect(toVersionNotes("ChangeLog:\n- Add a timer", "2.1.0")).toBe("ChangeLog:\n- Add a timer")
})

test("a line that an earlier version's notes have too is left out", () => {
	const earlierLines = new Set(listNoteLines("### Breaking changes\r\n- Remove `Kettle.Pour`\r\n\r\n- Fix a leak"))
	const repeatedNotes = "### Breaking changes\n- Remove `Kettle.Pour`\n- Remove `Kettle.Lid`\n### Fixes\n- Fix a leak"
	expect(removeEarlierLines(repeatedNotes, earlierLines)).toBe("### Breaking changes\n- Remove `Kettle.Lid`\n### Fixes")

	// notes that nobody brought up to date say nothing about the new version
	expect(removeEarlierLines("### Breaking changes\n- Remove `Kettle.Pour`\n", earlierLines)).toBe("")
	expect(removeEarlierLines("- Add a timer", new Set())).toBe("- Add a timer")
})

test("a long line of a release's own notes is read quickly", () => {
	const startedAtMs = performance.now()
	for (const repeatedText of [" ", "#", "https://github.com/", "https://github.com/a/b/blob/", "1.", "Version "]) {
		const releaseNotes = repeatedText.repeat(Math.ceil(1_000_000 / repeatedText.length))
		toVersionNotes(releaseNotes, "2.0.0")
		findSource({ releaseNotes })
	}

	// a pattern that starts over at each character would take minutes
	expect(performance.now() - startedAtMs).toBeLessThan(2_000)
})
