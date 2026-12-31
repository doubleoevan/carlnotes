// what follows a check that gave some of its changes no result
import { github, type SkillAccess } from "@carlnotes/server/skillGithub"
import { z } from "zod"
import type { SkillFolderEntry } from "./chooseSkillFolderEntries"
import { isReleaseAfterSkillRange } from "./findNextSkillRange"
import {
	commitToSkillBranch,
	type SkillCheckResult,
	type SkillPublicationResult,
	type SkillPublishTarget,
	skillBranchFor,
} from "./publishSkillFolder"

// the message of the commit that repeats a check, which tells the next run that the folder had its first one
const secondCheckMessage = "Check the same changes again"

// an outage or a broken release gives a change no result either, so give it six hours to end
const millisecondsBeforeRetry = 6 * 60 * 60 * 1000

const headCommitSchema = z.object({
	message: z.string(),
	committer: z.object({ date: z.iso.datetime() }),
	tree: z.object({ sha: z.string() }),
})

// a finished check's results, the changes of its folder, the package's releases, whether the check repeats another one,
// and the age of its commit
type PlanUnrunSkillChecksOptions = {
	results: SkillCheckResult[]
	folderEntries: SkillFolderEntry[]
	pins: string[]
	isSecondCheck: boolean
	commitAgeMilliseconds: number
}

/**
 * Decides which changes without a result end, and whether the same folder gets another check. A change ends after a
 * second check that gave another change a result on the same newest release, or on any release if the change's range
 * ends before the package's newest one. If no other change had such a result, the release or the runner may be at fault.
 * The folder then waits six hours for its next check, and a change ends only if every public change had a result. A
 * public revision never ends without a failed check.
 */
export function planUnrunSkillChecks({
	results,
	folderEntries,
	pins,
	isSecondCheck,
	commitAgeMilliseconds,
}: PlanUnrunSkillChecksOptions) {
	const checkedReleases = new Set(results.flatMap(({ status, versions }) => (status === "unrun" ? [] : versions)))
	const unrunDigests = new Set(results.filter(({ status }) => status === "unrun").map(({ digest }) => digest))
	const unrunEntries = folderEntries.filter(({ revision }) => unrunDigests.has(revision.digest))

	// the result of another change shows that the release and the runner work, so the missing one is due to this change
	const isCheckConclusive = ({ revision: { entry } }: SkillFolderEntry) =>
		checkedReleases.has(entry.checkedThrough) ||
		(checkedReleases.size > 0 && pins.some((pin) => isReleaseAfterSkillRange(entry, pin)))

	// end the changes that had their second check
	const isRetryDue = commitAgeMilliseconds >= millisecondsBeforeRetry
	const hasUnrunPublicEntry = unrunEntries.some(({ row }) => row.published)
	const endedEntries = unrunEntries.filter(
		(folderEntry) =>
			isSecondCheck &&
			folderEntry.row.published !== folderEntry.revision.digest &&
			(isCheckConclusive(folderEntry) || (isRetryDue && !hasUnrunPublicEntry)),
	)
	const isFirstCheckConclusive = !isSecondCheck && unrunEntries.some(isCheckConclusive)
	return {
		endedDigests: new Set(endedEntries.map(({ revision }) => revision.digest)),
		shouldCheckAgain: !endedEntries.length && (isRetryDue || isFirstCheckConclusive),
	}
}

// a pull request's result, the changes of its folder, the package's releases, and what the publisher does before it
// moves the branch
type RepeatUnrunSkillChecksOptions = {
	name: string
	result: SkillPublicationResult
	folderEntries: SkillFolderEntry[]
	pins: string[]
	beforeWrite: SkillPublishTarget["beforeWrite"]
}

/**
 * Checks an unchanged folder once more if a missing result is all that its last check left. Returns the pull request's
 * head and the digests of the changes that end.
 */
export async function repeatUnrunSkillChecks(
	access: SkillAccess,
	{ name, result, folderEntries, pins, beforeWrite }: RepeatUnrunSkillChecksOptions,
): Promise<{ head: string | null; endedDigests: Set<string> }> {
	const { head } = result
	const results = result.checks?.results ?? []

	// a failed or a newly passed change gives the next pull request another folder, which starts a check of its own
	const passedDigests = new Set(folderEntries.flatMap(({ revision }) => (revision.proof ? [revision.digest] : [])))
	const hasSameNextFolder = results.every(({ status, digest }) => status === "unrun" || passedDigests.has(digest))
	if (!head || !hasSameNextFolder || !results.some(({ status }) => status === "unrun")) {
		return { head, endedDigests: new Set() }
	}
	const { message, committer, tree } = headCommitSchema.parse(await github(access, `/git/commits/${head}`))
	const { endedDigests, shouldCheckAgain } = planUnrunSkillChecks({
		results,
		folderEntries,
		pins,
		isSecondCheck: message.trim() === secondCheckMessage,
		commitAgeMilliseconds: Date.now() - Date.parse(committer.date),
	})
	if (!shouldCheckAgain) {
		return { head, endedDigests }
	}

	// a commit without a changed file starts the check again
	const repeatedHead = await commitToSkillBranch(access, {
		branch: skillBranchFor(name),
		head,
		tree: tree.sha,
		parents: [head],
		message: secondCheckMessage,
		beforeWrite,
	})
	return { head: repeatedHead, endedDigests }
}
