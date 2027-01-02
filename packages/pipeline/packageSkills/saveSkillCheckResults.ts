// what a finished check means for each of its changes: a proof, the next range, a repair or the end
import type { DbTransaction } from "@carlnotes/db"
import {
	skillCoverageLines,
	skillEntries,
	skillEntryRevisions,
	skillExtractions,
} from "@carlnotes/db/schema/packageSkills"
import { PublicationWait } from "@carlnotes/server/skillGithub"
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm"
import type { SkillFolderEntry } from "./chooseSkillFolderEntries"
import { findNextSkillRange, hasSameSkillCheck, isReleaseAfterSkillRange } from "./findNextSkillRange"
import type { SkillCheckResult, SkillPublicationResult } from "./publishSkillFolder"
import { currentSkillJobFilter } from "./refreshSkillGuides"
import { skillDigest } from "./renderSkillFiles"
import { applySkillCheckResults, reviseSkillRange } from "./skillReleaseChecks"

// the failure of a revision whose check gave no result, which an admin reads
const noResultFailure = "The check gave no result"

// the reason that the writer reads for its one repair of such a check, and that stays with a change that ends
const noResultReason =
	"The check gave no result twice. It has no network, no database and only the packages that this one installs, with the peer that the check names, so its program must need nothing else. A part of the package must exist in every checked release."

// the result of a pull request or of main, the changes of its folder, the package's releases, and the digests of the
// changes without a result that end now
type SaveSkillCheckResultsOptions = {
	result: SkillPublicationResult
	folderEntries: SkillFolderEntry[]
	pins: string[]
	endedDigests: Set<string>
}

/**
 * Saves the outcome of each change in a finished check. Returns whether an outcome changes the next folder.
 */
export async function saveSkillCheckResults(
	tx: DbTransaction,
	{ result, folderEntries, pins, endedDigests }: SaveSkillCheckResultsOptions,
): Promise<boolean> {
	// Match only outcomes that belong to this folder.
	const outcomes = new Map(result.checks?.results.map((outcome) => [outcome.digest, outcome]))
	const matches = folderEntries.flatMap((folderEntry) => {
		const outcome = outcomes.get(folderEntry.revision.digest)
		return outcome ? [{ folderEntry, outcome }] : []
	})
	// Keep a newer candidate waiting behind a public revision.
	const heldDesired = new Map(
		matches
			.filter(({ folderEntry: { row, revision } }) => row.desired !== revision.digest)
			.map(({ folderEntry: { row } }) => [row.id, row.desired]),
	)
	let isFolderOutdated = await applySkillCheckResults(
		tx,
		result,
		matches.map(({ outcome }) => outcome),
		pins,
		heldDesired,
	)
	// Restrict range extensions to desired revisions.
	const passedIds = matches
		.filter(({ outcome }) => outcome.status === "passed" && !heldDesired.has(outcome.id))
		.map(({ outcome }) => outcome.id)
	// Handle failures and expired checks without changing the order of their repairs.
	for (const {
		outcome,
		folderEntry: { row, publicRevision },
	} of matches) {
		if (outcome.status === "unrun") {
			if (endedDigests.has(outcome.digest)) {
				await endCheckWithoutResult(tx, outcome, pins)
				isFolderOutdated = true
			}
			continue
		}
		// Leave a newer candidate unchanged after a failed public revision.
		if (outcome.status === "passed") {
			continue
		}
		isFolderOutdated = true
		if (heldDesired.has(row.id)) {
			continue
		}
		// Keep the public revision if the failed release follows its range.
		if (outcome.at && publicRevision && isReleaseAfterSkillRange(publicRevision.entry, outcome.at)) {
			await tx.update(skillEntries).set({ published: publicRevision.digest }).where(eq(skillEntries.id, row.id))
		}
		await moveToNextSkillRange(tx, row.id, pins)
	}
	const advanced = await extendPassedRanges(tx, passedIds, pins)
	return isFolderOutdated || advanced
}

// Only a previous failure can put a passing check in the middle of a range search.
async function extendPassedRanges(tx: DbTransaction, passedIds: string[], pins: string[]): Promise<boolean> {
	if (!passedIds.length) {
		return false
	}
	const failures = await tx
		.selectDistinct({ id: skillEntryRevisions.entryId })
		.from(skillEntryRevisions)
		.where(and(inArray(skillEntryRevisions.entryId, passedIds), isNotNull(skillEntryRevisions.failure)))
	// Finish every search even when an earlier change already requires a new folder.
	let advanced = false
	for (const { id } of failures) {
		if (await moveToNextSkillRange(tx, id, pins)) {
			advanced = true
		}
	}
	return advanced
}

// Move a change to the next range of its search: a longer one after a pass, a shorter one after a failure. Returns
// false if the search is over, or if no release of the change failed.
async function moveToNextSkillRange(tx: DbTransaction, entryId: string, pins: string[]): Promise<boolean> {
	const revisions = await loadSkillEntryRevisions(tx, entryId)
	const [entry] = await tx
		.select({ desired: skillEntries.desired })
		.from(skillEntries)
		.where(eq(skillEntries.id, entryId))
	const desiredRevision = revisions.find((revision) => revision.digest === entry?.desired)

	// a failed revision has no range left and waits for its repair
	if (!desiredRevision || desiredRevision.failure) {
		return false
	}

	// the search is over if it stays at the same range
	const nextEntry = findNextSkillRange(desiredRevision.entry, revisions, pins)
	if (!nextEntry || skillDigest(nextEntry) === desiredRevision.digest) {
		return false
	}
	await reviseSkillRange(tx, nextEntry, desiredRevision.evidence, desiredRevision.digest)
	return true
}

// Take a change whose check gave no result out of the folder. A program that had a result on another release gets a
// range that ends before this one. Any other program gets the one repair of a check.
async function endCheckWithoutResult(tx: DbTransaction, outcome: SkillCheckResult, pins: string[]): Promise<void> {
	const [entry] = await tx.select().from(skillEntries).where(eq(skillEntries.id, outcome.id)).for("update")
	const [endedRevision] = await tx
		.update(skillEntryRevisions)
		.set({ failure: noResultFailure })
		.where(eq(skillEntryRevisions.digest, outcome.digest))
		.returning()

	// only a waiting revision can end
	if (!entry || !endedRevision || entry.retiredAt || entry.desired !== outcome.digest) {
		throw new PublicationWait("Revision changed during verification")
	}

	// find the range that ends before the release without a result
	const revisions = await loadSkillEntryRevisions(tx, outcome.id)
	const hasResultOnOtherRelease = revisions.some(
		(revision) =>
			revision.digest !== outcome.digest &&
			hasSameSkillCheck(revision.entry, endedRevision.entry) &&
			(revision.proof || (revision.failure && revision.failure !== noResultFailure)),
	)
	const nextEntry = hasResultOnOtherRelease ? findNextSkillRange(endedRevision.entry, revisions, pins) : null
	if (nextEntry) {
		await reviseSkillRange(tx, nextEntry, endedRevision.evidence, outcome.digest)
		return
	}

	// keep the public revision in the folder
	if (entry.published) {
		await tx.update(skillEntries).set({ desired: entry.published }).where(eq(skillEntries.id, entry.id))
	}
	await queueSkillRepair(tx, outcome.digest)
}

// Give the writer the reason for its one repair. A change whose repair is used, or whose job an earlier writer version
// ran, ends as one that no check can show.
async function queueSkillRepair(tx: DbTransaction, digest: string): Promise<void> {
	const currentJobIds = tx
		.select({ id: skillExtractions.id })
		.from(skillExtractions)
		.where(await currentSkillJobFilter())
	const isRepairLeft = and(
		eq(skillCoverageLines.checkUsed, false),
		inArray(skillCoverageLines.extractionId, currentJobIds),
	)

	// a line that another example already proved needs its own end too
	const waitingLineFilter = and(
		eq(skillCoverageLines.digest, digest),
		inArray(skillCoverageLines.state, ["checking", "proved"]),
	)
	await tx
		.update(skillCoverageLines)
		.set({ state: sql`case when ${isRepairLeft} then 'repair' else 'notTestable' end`, reason: noResultReason })
		.where(waitingLineFilter)
}

function loadSkillEntryRevisions(tx: DbTransaction, entryId: string) {
	return tx.select().from(skillEntryRevisions).where(eq(skillEntryRevisions.entryId, entryId))
}
