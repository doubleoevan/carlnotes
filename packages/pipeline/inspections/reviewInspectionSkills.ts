import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionSkillUse } from "@carlnotes/contracts/inspectionSkills"
import { closedInspectionPass } from "@carlnotes/db/inspectionDispatchLimits"
import { shouldStopFindingPass } from "./analyzeInspectionLeads"
import type { FindInspectionFindingsOptions, InspectionFinder } from "./findInspectionFindings"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { evidenceDigest, type InspectionFileNote } from "./inspectionFileNotes"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { applySkillAnswers, findSkillAnswer, type SkillAnswers } from "./inspectionSkillAnswers"
import { priorSkillAnswers, type SkillReviewIdentities } from "./inspectionSkillHistory"
import { inspectionSkillInputs } from "./inspectionSkillInputs"
import {
	groupSkillPairs,
	hasSkillPairs,
	type PlanSkillPairsOptions,
	planSkillPairs,
	type SkillPair,
} from "./inspectionSkillPlan"
import { skillReviewPrompts } from "./inspectionSkillPrompts"
import { rememberUse, reviewGroup } from "./inspectionSkillTurn"
import type { PackageChangeRead } from "./packageChangeFinder"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { loadServerPlaceholderExplanation } from "./serverPlaceholderPrompt"
import { createSnapshotReadTools } from "./snapshotReadTools"

type Publication = Parameters<PackageChangeRead["save"]>
export type InspectionSkillReview = {
	answers: SkillAnswers
	used: InspectionSkillUse
	pending?: NonNullable<InspectionFindingPassCheckpoint["ending"]>
	publication?: Publication
	notes?: Record<string, InspectionFileNote>
	revisions?: Record<string, string>
}
type Prompts = Awaited<ReturnType<typeof skillReviewPrompts>>
export type SkillReviewSession = InspectionFinderOptions & {
	review: InspectionSkillReview
	prompts: Prompts
	placeholderExplanation: string
}

type ToSkillReviewScopesOptions = SkillReviewIdentities & Pick<Prompts, "policy"> & { inspectionKind: InspectionKind }

/**
 * Returns the scope that each pair key of a Topic's Skill reviews includes, and the scopes of the previous release.
 */
export function toSkillReviewScopes({
	inspectionKind,
	identity,
	formerIdentities,
	policy,
}: ToSkillReviewScopesOptions): Pick<PlanSkillPairsOptions, "scope" | "formerScopes"> {
	const toReviewScope = (reviewIdentity: string): string => evidenceDigest([inspectionKind, reviewIdentity, policy])
	return { scope: toReviewScope(identity), formerScopes: formerIdentities?.map(toReviewScope) }
}

// Recheck supporting reads locally before reusing a review.
export function reusableReviews(files: Map<string, string>) {
	const tools = createSnapshotReadTools(files)
	const checksByRead = new Map<string, boolean>()
	return (answer: SkillAnswers[string]) =>
		(answer.reads ?? []).every((read) => {
			// Memoize shared evidence across the answers that cite it.
			const readKey = evidenceDigest(read)
			const cachedResult = checksByRead.get(readKey)
			if (cachedResult !== undefined) {
				return cachedResult
			}
			// Invalidate any changed tool outcome.
			const tool = tools.find((item) => item.definition.name === read.name)
			const isUnchanged = !!tool && evidenceDigest(tool.run(read.input)) === read.digest
			checksByRead.set(readKey, isUnchanged)
			return isUnchanged
		})
}

async function reviewPairs(options: SkillReviewSession, pairs: SkillPair[], notes: Map<string, InspectionFileNote>) {
	const { pass, review, modelFiles } = options
	const pendingPairs = await restorePairs(options, pairs)
	const groups = groupSkillPairs(pendingPairs, modelFiles, notes)
	// Check Stop before every new group.
	for (const group of groups) {
		if (await shouldStopFindingPass(options)) {
			break
		}
		try {
			await reviewGroup(options, group, notes)
		} catch (error) {
			// Keep only completed work after a closed dispatch.
			const closed = closedInspectionPass(error)
			if (!closed) {
				throw error
			}
			pass.ending = {
				status: closed.reason === "budget" ? "stoppedAtBudget" : "partial",
				riskPlaces: review.pending?.riskPlaces ?? [],
			}
			break
		}
	}
	// Restore the independent architecture evidence after Stop, timeout or an exhausted Budget.
	if (pass.ending && review.pending) {
		pass.ending.riskPlaces = review.pending.riskPlaces
	}
	// Attach verified evidence after the ordinary pass, including after recovery.
	applySkillAnswers(pairs, review.answers, pass.findings)
	if (pairs.some((pair) => !review.answers[pair.key])) {
		review.used.incomplete = true
	}
}

// Save the ordinary result before starting any review. Keep the finding stage open only while work is due.
export async function findThenReview(
	options: FindInspectionFindingsOptions,
	finder: InspectionFinderOptions,
	run: InspectionFinder,
) {
	const prepared = await prepareReview(options, finder)
	if (!prepared) {
		return run(finder)
	}
	// Collect the independent notes and verified package actions.
	const { inspectionKind, packageChangeRead } = options
	const { files, inputs, prompts, scopes: skillReviewScopes, resumed, review } = prepared
	const notes = new Map(Object.entries(review.notes ?? {}))
	const makePairs = () =>
		planSkillPairs({ kind: inspectionKind, ...skillReviewScopes, files, inputs, actions: review.publication?.[0] })
	let pairs: SkillPair[] = []
	let savedEnding = false
	// Capture exactly the action list the package finder independently verified.
	const wrapped = packageChangeRead && {
		...packageChangeRead,
		save: async (...args: Publication) => {
			await packageChangeRead.save(...args)
			review.publication = args
		},
	}
	const savePass: InspectionFinderOptions["savePass"] = async (saved, cost) => {
		if (saved.ending?.status !== "finished") {
			return finder.savePass(saved, cost)
		}
		// Defer the terminal write only when a pair is due.
		savedEnding = true
		pairs = makePairs()
		if (!pairs.length) {
			if (inputs.unknownVersions) {
				saved.skillReview = review
			}
			return finder.savePass(saved, cost)
		}
		// Commit a recoverable boundary without closing the dispatch guard.
		review.pending = saved.ending
		review.revisions = Object.fromEntries(pairs.map((pair) => [pair.publication.revision, pair.reference.commit]))
		const paths = new Set(pairs.map((pair) => pair.path))
		review.notes = Object.fromEntries([...notes].filter(([path]) => paths.has(path)))
		await finder.savePass({ ...saved, skillReview: review, ending: null }, cost)
	}
	// Resume beyond the independent pass after a lost reply.
	const pass = resumed?.pending
		? finder.pass
		: await run({ ...finder, packageChangeRead: wrapped, skillNotes: notes, savePass })
	if (!savedEnding && !review.pending && pass.ending?.status === "finished") {
		await savePass(pass, 0)
	}
	// Leave the independent result unchanged when nothing matched.
	if (!review.pending) {
		return pass
	}
	if (resumed?.pending) {
		pairs = resumePairs(review, makePairs())
	}
	// Keep the dispatch guard open during review.
	pass.skillReview = review
	pass.ending = null
	// Mask only selected source and the runtime files explicitly selected for review.
	const reviewFiles = new Map(options.snapshotFiles)
	for (const pair of pairs) {
		const sourceText = files.get(pair.path)
		if (sourceText !== undefined) {
			reviewFiles.set(pair.path, sourceText)
		}
	}
	const modelFiles = redactInspectionModelFiles({
		inspectionKind: "security",
		selectionFiles: reviewFiles,
		snapshotFiles: reviewFiles,
		repository: options.repository,
	})
	// Explain private server placeholders even if they appear only in a follow-up tool read.
	const placeholderExplanation = await loadServerPlaceholderExplanation(modelFiles.values())
	await reviewPairs(
		{ ...finder, snapshotFiles: reviewFiles, modelFiles, pass, review, prompts, placeholderExplanation },
		pairs,
		notes,
	)
	if (review.publication && packageChangeRead) {
		await packageChangeRead.save(...review.publication)
	}
	// Release temporary inputs once publication is complete.
	pass.ending = pass.ending ?? { ...review.pending, status: review.used.incomplete ? "partial" : "finished" }
	delete review.pending
	delete review.notes
	delete review.revisions
	delete review.publication
	await finder.savePass(pass, 0)
	return pass
}

function resumePairs(review: InspectionSkillReview, all: SkillPair[]): SkillPair[] {
	const pinned = review.revisions ?? {}
	const pairs = all.filter((pair) => Object.hasOwn(pinned, pair.reference.revision))
	// Preserve the original confirmed commit across an unrelated republication.
	for (const pair of pairs) {
		const commit = pinned[pair.reference.revision]
		if (commit) {
			pair.reference = { ...pair.reference, commit }
		}
	}
	// Mark withdrawn revisions incomplete during recovery.
	if (Object.keys(pinned).some((revision) => !pairs.some((pair) => pair.publication.revision === revision))) {
		review.used.incomplete = true
	}

	return pairs
}

async function restorePairs(options: SkillReviewSession, pairs: SkillPair[]): Promise<SkillPair[]> {
	const { pass, prior, review, modelFiles } = options
	const previous =
		options.readMode === "incremental"
			? await priorSkillAnswers(options.pinned?.topicId, prior?.skillAnswers)
			: undefined
	const reusable = reusableReviews(modelFiles)
	let reused = 0
	// Prefer a checkpoint from the current run.
	for (const pair of pairs) {
		const checkpointSkillAnswer = findSkillAnswer(review.answers, pair)
		if (checkpointSkillAnswer) {
			review.answers[pair.key] = checkpointSkillAnswer
			continue
		}
		const answer = findSkillAnswer(previous, pair)
		// Recheck the supporting reads before trusting any prior answer.
		if (pair.unused) {
			review.answers[pair.key] = { outcome: "unused" }
		} else if (answer && reusable(answer)) {
			// Keep the commit that supplied the verified answer across unrelated releases.
			if (answer.commit) {
				pair.reference = { ...pair.reference, commit: answer.commit }
			}
			review.answers[pair.key] = answer
			rememberUse(review, pair)
			reused++
		}
	}
	// Measure reuse separately from code decisions.
	const pendingPairs = pairs.filter((pair) => !review.answers[pair.key])
	pass.usage.skillPairs = pairs.length
	pass.usage.reusedSkillPairs = reused

	return pendingPairs
}

async function prepareReview(options: FindInspectionFindingsOptions, finder: InspectionFinderOptions) {
	const source = options.skillSource
	const resumed = finder.pass.skillReview
	if (!source) {
		return
	}
	// Resolve the snapshot independently of the finder.
	const { inspectionKind, packageChangeRead } = options
	const files = new Map([...options.snapshotFiles, ...source.metadata, ...(packageChangeRead?.metadata ?? [])])
	const inputs = await inspectionSkillInputs({ kind: inspectionKind, files, load: source.load, signal: options.signal })
	if (!resumed && !hasSkillPairs({ inputs, files, scope: "", kind: inspectionKind, preview: true })) {
		// Count missing pins without including private names.
		if (inputs.unknownVersions) {
			finder.pass.skillReview = { answers: {}, used: { skills: [], unknownVersions: inputs.unknownVersions } }
		}
		return
	}
	const prompts = await skillReviewPrompts(
		inspectionKind,
		options.snapshotFiles.keys().some((path) => /\.(svelte|vue)$/.test(path)),
		files.keys().some((path) => path.endsWith(".swift")),
	)
	const skillReviewScopes = toSkillReviewScopes({ ...source, inspectionKind, policy: prompts.policy })
	const review: InspectionSkillReview = resumed ?? {
		answers: {},
		used: { skills: [], unknownVersions: inputs.unknownVersions },
	}

	return { files, inputs, prompts, scopes: skillReviewScopes, resumed, review }
}
