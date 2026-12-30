import { expect, test } from "bun:test"
import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import { excludeSkillReleaseFixes } from "./skillReleaseFixes"

const publishedAt = "2025-04-01"
const metadata = {
	name: "kit",
	repository: "https://github.com/sample/kit",
	versions: { "2.0.0": {}, "2.0.1": {} },
	"dist-tags": { latest: "2.0.1" },
}
const signal = new AbortController().signal
function releaseReader(body: string, tagName = "v2.0.0") {
	return {
		readRepository: async () => ({
			githubOwner: "sample",
			githubName: "kit",
			githubRepositoryId: 42,
			defaultBranch: "main",
			visibility: "public",
			isArchived: false,
			description: null,
			homepage: null,
		}),
		readReleases: async () => [{ tagName, body, name: null, publishedAt }],
	}
}

function exampleEntry(api: string, bad: string): SkillEntry {
	return {
		id: "checked",
		name: "kit",
		registry: "npm",
		api,
		changedAt: "2.0.0",
		range: ">=2.0.0 <3.0.0",
		checkedThrough: "2.0.1",
		kinds: ["upgrades"],
		source: "https://github.com/sample/kit/blob/main/MIGRATION.md",
		lookFor: "Reading state after await complete()",
		why: "The cursor is preserved",
		fix: "Select the last row",
		check: { mode: "runtime", bad, good: "return cursor.last()", before: "1", after: "2", corrected: "1" },
	}
}
test("exclude corrections to observed state without removing an independent export removal", async () => {
	const timing = exampleEntry("getCursor", "await complete();return getCursor()")
	const correction = exampleEntry("rowIndex", "return cursor.rowIndex")
	const removed: SkillEntry = { ...timing, check: { mode: "export", member: "getCursor", path: "kit" } }
	// Keep a selector that only shares a filename extension with the fix scope.
	const unrelated = exampleEntry("payload.json", "return payload.json()")
	const reader = releaseReader(
		"- fix(state): restore `rowIndex` after `complete()`\n- fix(meta.json): preserve ordering",
	)
	expect(await excludeSkillReleaseFixes(metadata, [timing, correction, removed, unrelated], signal, reader)).toEqual([
		removed,
		unrelated,
	])
})

test("keep a separately announced breaking change and match corrections by release and package", async () => {
	const entry = exampleEntry("onCancel", "return onCancel()")
	const correction = "- fix(request): restore onCancel"
	const reader = releaseReader(`${correction}\n- Cancellation now reaches \`onCancel\``)
	expect(await excludeSkillReleaseFixes(metadata, [entry], signal, reader)).toEqual([entry])
	expect(
		await excludeSkillReleaseFixes(metadata, [entry], signal, releaseReader(correction.replace("):", ")!:"))),
	).toEqual([entry])
	// Exclude other releases and packages in a shared repository.
	const monorepo = { ...metadata, repository: { url: metadata.repository, directory: "packages/kit" } }
	for (const tag of ["other@2.0.0", "kit@2.0.1", "v2.0.0"]) {
		expect(await excludeSkillReleaseFixes(monorepo, [entry], signal, releaseReader(correction, tag))).toEqual([entry])
	}
	expect(await excludeSkillReleaseFixes(monorepo, [entry], signal, releaseReader(correction, "kit@2.0.0"))).toEqual([])
})

test("exclude only the corrected program within a release containing multiple changes", async () => {
	const entry = {
		...exampleEntry("Renderer", "return readHeader()"),
		lookFor: "A header with spaces",
		source: `${metadata.repository}/releases/tag/v2.0.0`,
	}
	const changed = exampleEntry("openFile", "return openFile()")
	const reader = releaseReader(
		"## Security fixes\n- fix(header): handle spaces in a field\n## Features\n- openFile now requires a path",
	)
	expect(await excludeSkillReleaseFixes(metadata, [entry, changed], signal, reader)).toEqual([changed])
})
test("wait instead of publishing unchecked advice on a release read error", async () => {
	const entry = exampleEntry("onCancel", "return onCancel()")
	const reader = {
		...releaseReader(""),
		readReleases: async () => {
			throw Error("unavailable")
		},
	}
	await expect(excludeSkillReleaseFixes(metadata, [entry], signal, reader)).rejects.toThrow("unavailable")
	expect(await excludeSkillReleaseFixes(metadata, [], signal, reader)).toEqual([])
})
