// the search for the longest range of releases that a change's check passes
import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import type { skillEntryRevisions } from "@carlnotes/db/schema/packageSkills"
import { toVersionRules } from "../inspections/packageVersions"
import { skillContainsVersion, skillDigest } from "./renderSkillFiles"
import { recheckSkillRange } from "./skillReleaseChecks"

type SkillEntryRevision = Pick<typeof skillEntryRevisions.$inferSelect, "entry" | "proof" | "failure">

/**
 * Checks whether two revisions of a change run the same program. All revisions of a change have the same first release.
 */
export function hasSameSkillCheck(firstEntry: SkillEntry, secondEntry: SkillEntry): boolean {
	return skillDigest(firstEntry.check) === skillDigest(secondEntry.check)
}

/**
 * Checks whether a release follows the last one of a change's range.
 */
export function isReleaseAfterSkillRange(entry: SkillEntry, release: string): boolean {
	const excludedRelease = entry.range.split(" <")[1]!
	return toVersionRules(entry.registry).compareVersions(release, excludedRelease) >= 0
}

/**
 * Returns a change with the next range to check. A range ends at its newest release. The search halves the releases
 * between the newest one that passed and the oldest one that failed, so 60 releases take about six checks. If none is
 * left between them, the range ends at the newest release that passed. Returns null if no release of the change failed.
 */
export function findNextSkillRange(
	entry: SkillEntry,
	revisions: SkillEntryRevision[],
	pins: string[],
): SkillEntry | null {
	// a revision's check fails at its newest release, or the change is wrong and has no range left
	const { compareVersions } = toVersionRules(entry.registry)
	const sameCheckRevisions = revisions.filter((revision) => hasSameSkillCheck(revision.entry, entry))
	const toNewestReleases = (checkedRevisions: SkillEntryRevision[]) =>
		checkedRevisions.map((revision) => revision.entry.checkedThrough).sort(compareVersions)
	const passedRelease =
		toNewestReleases(sameCheckRevisions.filter(({ proof, failure }) => proof && !failure)).at(-1) ??
		toFirstRelease(entry)
	const failedRelease = toNewestReleases(sameCheckRevisions.filter(({ failure }) => failure)).find(
		(release) => compareVersions(release, passedRelease) > 0,
	)
	if (!failedRelease) {
		return null
	}

	// take the middle one of the releases without a result
	const uncheckedReleases = pins
		.filter((pin) => skillContainsVersion({ ...entry, range: `>=${passedRelease} <${failedRelease}` }, pin))
		.filter((pin) => compareVersions(pin, passedRelease) > 0)
		.sort(compareVersions)
	const newestRelease = uncheckedReleases[Math.floor(uncheckedReleases.length / 2)] ?? passedRelease

	// end the range before the release that follows it
	const excludedRelease = [...uncheckedReleases, failedRelease].find(
		(release) => compareVersions(release, newestRelease) > 0,
	)
	return recheckSkillRange(entry, pins, excludedRelease)
}

function toFirstRelease(entry: SkillEntry): string {
	return entry.range.slice(2).split(" ")[0]!
}
