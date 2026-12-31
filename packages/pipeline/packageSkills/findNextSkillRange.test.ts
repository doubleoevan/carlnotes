import { expect, test } from "bun:test"
import type { SkillEntry, SkillRegistry } from "@carlnotes/contracts/packageSkills"
import { toVersionRules } from "../inspections/packageVersions"
import { findNextSkillRange, isReleaseAfterSkillRange } from "./findNextSkillRange"
import { skillDigest } from "./renderSkillFiles"

const proof = { run: 1, head: "a".repeat(40), versions: [] }

// search the range of a change whose check fails from a release on, and count the checks
function searchSkillRange(registry: SkillRegistry, releases: string[], firstFailedRelease: string) {
	const { compareVersions } = toVersionRules(registry)
	const excludedMajor = registry === "go" ? "v5.0.0" : "5.0.0"
	let entry = {
		registry,
		name: registry === "go" ? "github.com/acme/lib/v4" : "lib",
		range: `>=${releases[0]} <${excludedMajor}`,
		changedAt: releases[0],
		checkedThrough: releases.at(-1),
		check: { mode: "import", path: "lib/old" },
	} as SkillEntry

	// check each range until the search stays at one that has its result
	const revisions = []
	for (;;) {
		const hasCheckFailed = compareVersions(entry.checkedThrough, firstFailedRelease) >= 0
		revisions.push({ entry, proof: hasCheckFailed ? null : proof, failure: hasCheckFailed ? "Check failed" : null })

		// a range that has its result ends the search
		const nextEntry = findNextSkillRange(entry, revisions, releases)
		if (!nextEntry || revisions.some((revision) => skillDigest(revision.entry) === skillDigest(nextEntry))) {
			return { range: (nextEntry ?? entry).range, checkCount: revisions.length }
		}
		entry = nextEntry
	}
}

test.each([
	["npm", "4."],
	["go", "v4."],
] as const)(
	"the search over 61 %s releases ends before the first one that fails, after eight checks at most",
	(registry, major) => {
		const releases = Array.from({ length: 61 }, (_, i) => `${major}${i}.0`)
		for (const firstFailedRelease of releases.slice(1)) {
			const { range, checkCount } = searchSkillRange(registry, releases, firstFailedRelease)
			expect(range).toBe(`>=${releases[0]} <${firstFailedRelease}`)
			expect(checkCount).toBeLessThanOrEqual(8)
		}
	},
)

test("a change that passes on each release keeps its range", () => {
	expect(searchSkillRange("npm", ["4.0.0", "4.1.0", "4.2.0"], "9.0.0")).toEqual({
		range: ">=4.0.0 <5.0.0",
		checkCount: 1,
	})
})

test("a result of another program starts no search", () => {
	const entry = {
		registry: "npm",
		range: ">=4.0.0 <5.0.0",
		checkedThrough: "4.2.0",
		check: { mode: "import", path: "lib/new" },
	}
	const failedEntry = { ...entry, check: { mode: "import", path: "lib/old" } } as SkillEntry
	const revisions = [{ entry: failedEntry, proof: null, failure: "Check failed" }]
	expect(findNextSkillRange(entry as SkillEntry, revisions, ["4.0.0", "4.1.0", "4.2.0"])).toBeNull()
})

test("the range ends between the newest release that passes and the next one that fails", () => {
	const entry = {
		registry: "npm",
		range: ">=4.0.0 <5.0.0",
		checkedThrough: "4.4.0",
		check: { mode: "import", path: "lib/old" },
	} as SkillEntry
	const releases = ["4.0.0", "4.1.0", "4.2.0", "4.3.0", "4.4.0"]
	const failure = "Check failed"

	// a failure before the newest pass does not count
	const revisions = [
		{ entry: { ...entry, checkedThrough: "4.1.0" }, proof: null, failure },
		{ entry: { ...entry, checkedThrough: "4.2.0" }, proof, failure: null },
		{ entry, proof: null, failure },
	]
	expect(findNextSkillRange(entry, revisions, releases)?.range).toBe(">=4.0.0 <4.4.0")

	// neither does the pass of a revision that failed later
	expect(findNextSkillRange(entry, [{ entry, proof, failure }], releases)?.range).toBe(">=4.0.0 <4.3.0")
})

test("the release that a range excludes follows the range, and an earlier one does not", () => {
	const entry = { registry: "npm", range: ">=4.0.0 <4.45.0" } as SkillEntry
	expect(["4.44.9", "4.45.0", "4.60.0"].map((release) => isReleaseAfterSkillRange(entry, release))).toEqual([
		false,
		true,
		true,
	])
})
