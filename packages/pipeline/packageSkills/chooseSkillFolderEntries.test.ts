import { expect, test } from "bun:test"
import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import { chooseSkillFolderEntries, type SkillFolderEntry } from "./chooseSkillFolderEntries"
import { skillDigest } from "./renderSkillFiles"

// a change with the revision for its next check, and with the public one if it has one
type ToFolderEntryOptions = { id: string; hasProof?: boolean; publicRange?: string }

const waitingRange = ">=4.0.0 <5.0.0"

function toFolderEntry({ id, hasProof = false, publicRange }: ToFolderEntryOptions): SkillFolderEntry {
	const toRevision = (range: string, hasPassed: boolean) => {
		const entry = { id, range } as SkillEntry
		return { digest: skillDigest(entry), entry, proof: hasPassed ? { run: 1, head: "head", versions: [] } : null }
	}
	const revision = toRevision(waitingRange, hasProof)
	const publicRevision = publicRange ? toRevision(publicRange, true) : null
	return {
		row: { id, desired: revision.digest, published: publicRevision?.digest ?? null },
		revision,
		publicRevision,
	} as SkillFolderEntry
}

// name each chosen change with its range
function chooseRanges(
	desiredEntries: SkillFolderEntry[],
	entries = desiredEntries.map(({ revision }) => revision.entry),
) {
	return chooseSkillFolderEntries(entries, desiredEntries).map(
		({ revision: { entry } }) => `${entry.id} ${entry.range}`,
	)
}

test("a pull request holds each change if no passed change waits", () => {
	const desiredEntries = [
		toFolderEntry({ id: "public", hasProof: true, publicRange: waitingRange }),
		toFolderEntry({ id: "public-with-newer", publicRange: ">=4.0.0 <4.31.0" }),
		toFolderEntry({ id: "unchecked" }),
	]
	expect(chooseRanges(desiredEntries)).toEqual([
		"public >=4.0.0 <5.0.0",
		"public-with-newer >=4.0.0 <5.0.0",
		"unchecked >=4.0.0 <5.0.0",
	])
})

test("a waiting passed change goes first, with the public revision of each public change", () => {
	const desiredEntries = [
		toFolderEntry({ id: "passed", hasProof: true }),
		toFolderEntry({ id: "public", hasProof: true, publicRange: waitingRange }),
		toFolderEntry({ id: "public-with-newer", publicRange: ">=4.0.0 <4.31.0" }),
		toFolderEntry({ id: "unchecked" }),
	]
	expect(chooseRanges(desiredEntries)).toEqual([
		"passed >=4.0.0 <5.0.0",
		"public >=4.0.0 <5.0.0",
		"public-with-newer >=4.0.0 <4.31.0",
	])
})

test("a change that the release notes call a fix neither goes public nor holds a check back", () => {
	const fixEntry = toFolderEntry({ id: "fix", hasProof: true })
	const uncheckedEntry = toFolderEntry({ id: "unchecked" })
	expect(chooseRanges([fixEntry, uncheckedEntry], [uncheckedEntry.revision.entry])).toEqual([
		"unchecked >=4.0.0 <5.0.0",
	])
})
