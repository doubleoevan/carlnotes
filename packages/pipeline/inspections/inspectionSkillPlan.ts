import { posix } from "node:path"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { type InspectionPackageChange, toEcosystemManifestName } from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionSkillEntry } from "@carlnotes/contracts/inspectionSkills"
import { skillPackageKey } from "@carlnotes/contracts/packageSkills"
import type { PublishedInspectionEntry } from "@carlnotes/db/packageSkills"
import { skillContainsVersion } from "../packageSkills/renderSkillFiles"
import { evidenceDigest, type InspectionFileNote } from "./inspectionFileNotes"
import type { SkillBinding, SkillInputs } from "./inspectionSkillInputs"
import { toVersionRules } from "./packageVersions"

export type SkillPair = {
	receivers?: import("@carlnotes/contracts/sourceReader").ScriptUses["receivers"]
	shared?: SkillPair[]
	key: string
	// the keys that the previous release gave to the same pair
	formerPairKeys?: string[]
	path: string
	target?: string
	publication: PublishedInspectionEntry
	reference: InspectionSkillEntry
	actions: InspectionPackageChange[]
	unused: boolean
}
export type ReviewFile = { path: string; text: string; pairs: SkillPair[]; note?: InspectionFileNote }
export type ReviewGroup = { files: ReviewFile[]; pairs: SkillPair[]; bytes: number }
export type PlanSkillPairsOptions = {
	inputs: SkillInputs
	files: ReadonlyMap<string, string>
	kind: InspectionKind
	scope: string
	formerScopes?: string[]
	actions?: InspectionPackageChange[]
	preview?: boolean
	notes?: ReadonlyMap<string, InspectionFileNote>
}

export function entryApplies(
	row: PublishedInspectionEntry,
	binding: SkillBinding,
	kind: InspectionKind,
	target?: string,
) {
	const { entry } = row
	if (!entry.kinds.includes(kind) || skillPackageKey(entry) !== binding.key) {
		return false
	}
	// Check the interval with the package registry’s ordering.
	const rules = toVersionRules(entry.registry)
	const [first, last] = entry.range.slice(2).split(" <")
	if (
		!first ||
		!last ||
		!entry.range.startsWith(">=") ||
		// Require a verified release inside the interval.
		!skillContainsVersion(entry, entry.checkedThrough) ||
		!rules.isStableVersion(binding.version)
	) {
		return false
	}
	// Include intermediate releases even if the target is beyond the interval.
	if (!target) {
		return skillContainsVersion(entry, binding.version)
	}
	// Require an actual crossing by the chosen target.
	return (
		kind === "upgrades" &&
		rules.isStableVersion(target) &&
		rules.compareVersions(binding.version, first) < 0 &&
		rules.compareVersions(first, target) <= 0
	)
}

function crossingTargets(
	binding: SkillBinding,
	row: PublishedInspectionEntry,
	options: PlanSkillPairsOptions,
): Map<string | undefined, InspectionPackageChange[]> {
	const targets = new Map<string | undefined, InspectionPackageChange[]>()
	if (entryApplies(row, binding, options.kind)) {
		targets.set(undefined, [])
		return targets
	}
	// Keep future entries out of all other kinds.
	if (options.kind !== "upgrades") {
		return targets
	}
	// Preview possible crossings locally until verified actions supply their actual targets.
	if (options.preview && entryApplies(row, binding, options.kind, row.entry.checkedThrough)) {
		targets.set(row.entry.checkedThrough, [])
	}
	for (const action of options.actions ?? []) {
		if (!actionMatches(action, binding, row)) {
			continue
		}
		// Attach a site to the action that crosses its own target.
		const target = action.targetPackageVersion
		if (target && entryApplies(row, binding, "upgrades", target)) {
			// Index only the actions that cross this version.
			const actions = targets.get(target) ?? []
			actions.push(action)
			targets.set(target, actions)
		}
	}
	return targets
}

const runtimeFile =
	/(^|\/)(Dockerfile(?:\..*)?|\.nvmrc|package\.json|tsconfig(?:\..*)?\.json|\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci.yml)$/i

function usePaths(
	binding: SkillBinding,
	row: PublishedInspectionEntry,
	{ files, inputs }: PlanSkillPairsOptions,
): Set<string> {
	const paths = new Set([...binding.paths].filter((path) => files.has(path)))
	if (row.runtime) {
		// Include the Swift tools version only from the declaring manifest.
		if (row.entry.registry === "swift" && binding.declarationPath && files.has(binding.declarationPath)) {
			paths.add(binding.declarationPath)
		}
		for (const path of files.keys().filter((item) => runtimeMatches(binding, item))) {
			paths.add(path)
		}
		return paths
	}
	// Follow uses of local helpers even if the importer has no lead.
	if (!row.removedNames?.length) {
		const helpers = [...paths].flatMap((path) => inputs.references.get(path) ?? [])
		for (const helper of helpers) {
			// Ignore references outside the pinned selection.
			if (files.has(helper)) {
				paths.add(helper)
			}
		}
	}
	return paths
}

function reviewPaths(
	binding: SkillBinding,
	publication: PublishedInspectionEntry,
	options: PlanSkillPairsOptions,
	target: string | undefined,
) {
	const { files } = options
	const paths = usePaths(binding, publication, options)
	// Review an otherwise unused direct dependency at its own declaration for a crossed release.
	if (target && !paths.size) {
		const declaration =
			binding.declarationPath ?? posix.join(binding.workspace, toEcosystemManifestName(publication.entry.registry))
		// Keep the fallback inside the selected workspace.
		if (files.has(declaration)) {
			paths.add(declaration)
		}
	}
	return paths
}

function canProveAbsence(text: string, row: PublishedInspectionEntry) {
	// Leave ambiguous computed and escaped names for the model.
	if (!row.removedNames?.length || /\\[ux]|\[\s*[\w$]+\s*\]|\+\s*["']/.test(text)) {
		return false
	}
	return row.removedNames.every((name) => name.length > 0 && !text.includes(name))
}

type ApplicableEntry = {
	binding: SkillBinding
	publication: PublishedInspectionEntry
	target: string | undefined
	actions: InspectionPackageChange[]
	paths: Set<string>
}

// Check for work before building hashes or loading any review prompt.
function* applicableEntries(options: PlanSkillPairsOptions): Generator<ApplicableEntry> {
	for (const binding of options.inputs.bindings) {
		for (const publication of binding.entries) {
			for (const [target, actions] of crossingTargets(binding, publication, options)) {
				const paths = reviewPaths(binding, publication, options, target)
				// Charge only entries with an eligible use or declaration.
				if (paths.size) {
					yield { binding, publication, target, actions, paths }
				}
			}
		}
	}
}

export function hasSkillPairs(options: PlanSkillPairsOptions): boolean {
	return !applicableEntries(options).next().done
}

export function planSkillPairs(options: PlanSkillPairsOptions): SkillPair[] {
	const { inputs, files, scope, formerScopes, kind } = options
	const pairs = new Map<string, SkillPair>()
	const hashes = new Map<string, string>()
	const helperHashes = new Map<string, string[][]>()
	// Hash a source file once across all its entries.
	function fileHash(path: string) {
		const hash = hashes.get(path) ?? evidenceDigest(files.get(path))
		hashes.set(path, hash)
		return hash
	}
	// Build one checkpoint per selected use.
	for (const { binding, publication, target, actions, paths } of applicableEntries(options)) {
		// Preserve the pinned public fields and exclude programs.
		const { entry, revision, topicId, commit, slug } = publication
		const { registry, name: packageName, id, api, range, source, why, fix } = entry
		const reference = {
			registry,
			packageName,
			id,
			api,
			range,
			source,
			why,
			fix,
			revision,
			commit,
			skillName: slug,
			skillTopicId: topicId,
			installedPackageVersion: binding.version,
		}
		// Pin the exact text used for each decision.
		for (const path of paths) {
			const sourceText = files.get(path) ?? ""
			// Include helper changes and binding changes but ignore unrelated republications.
			const dependencies =
				helperHashes.get(path) ??
				(inputs.references.get(path) ?? [])
					.filter((helperPath) => files.has(helperPath))
					.map((helperPath) => [helperPath, fileHash(helperPath)])
			helperHashes.set(path, dependencies)
			const pairKeyParts = [
				kind,
				binding.key,
				binding.workspace,
				binding.version,
				topicId,
				revision,
				target,
				path,
				fileHash(path),
				dependencies,
			]
			const pairKey = evidenceDigest([scope, ...pairKeyParts])
			pairs.set(pairKey, {
				receivers: inputs.scriptUses?.get(path)?.receivers,
				key: pairKey,
				formerPairKeys: formerScopes?.map((formerScope) => evidenceDigest([formerScope, ...pairKeyParts])),
				path,
				target,
				actions,
				reference,
				publication,
				unused: canProveAbsence(sourceText, publication),
			})
		}
	}
	// Visit the newest entries first.
	return [...pairs.values()].sort(
		(firstPair, secondPair) =>
			secondPair.publication.createdAt - firstPair.publication.createdAt ||
			firstPair.path.localeCompare(secondPair.path) ||
			firstPair.reference.id.localeCompare(secondPair.reference.id),
	)
}

// Bound the advice separately from the file and answer limits.
const MAX_REVIEW_ENTRIES = 128

// Pack matching files without duplicating their common advice.
export function groupSkillPairs(
	pairs: SkillPair[],
	files: ReadonlyMap<string, string>,
	notes?: ReadonlyMap<string, InspectionFileNote>,
) {
	const groups: ReviewGroup[] = []
	const groupsByEntries = new Map<string, ReviewGroup>()
	for (const [path, allUses] of Map.groupBy(
		pairs.filter((pair) => !pair.unused),
		(pair) => pair.path,
	)) {
		const text = files.get(path)
		if (text === undefined) {
			continue
		}
		// Collapse shared helpers reached from multiple workspaces only for an identical version and target.
		const uses: SkillPair[] = []
		const pairsByVersion = Map.groupBy(allUses, (pair) =>
			JSON.stringify([pair.reference.revision, pair.reference.installedPackageVersion, pair.target]),
		)
		for (const matchingPairs of pairsByVersion.values()) {
			const firstPair = matchingPairs[0]
			if (firstPair) {
				uses.push({ ...firstPair, shared: matchingPairs.slice(1) })
			}
		}
		// Account for the common source and its available note once.
		const note = notes?.get(path)
		const fileBytes = Buffer.byteLength(text) + Buffer.byteLength(JSON.stringify(note ?? {}))
		for (let start = 0; start < uses.length; start += MAX_REVIEW_ENTRIES) {
			const batchPairs = uses.slice(start, start + MAX_REVIEW_ENTRIES)
			const groupKey = JSON.stringify(
				batchPairs.map((pair) => [pair.reference.revision, pair.target, pair.reference.installedPackageVersion]),
			)
			// Start another request before the group exceeds a limit.
			let group = groupsByEntries.get(groupKey)
			if (
				!group ||
				group.files.length >= 12 ||
				group.bytes + fileBytes > 144000 ||
				group.pairs.length + batchPairs.length > 720
			) {
				// Record this group for the next file with the same entries.
				group = { files: [], pairs: [], bytes: 0 }
				groups.push(group)
				groupsByEntries.set(groupKey, group)
			}
			// Charge each file once in its group.
			group.files.push({ path, text, pairs: batchPairs, note })
			group.bytes += fileBytes
			group.pairs.push(...batchPairs)
		}
	}
	return groups
}

function actionMatches(action: InspectionPackageChange, binding: SkillBinding, row: PublishedInspectionEntry): boolean {
	// Require a verified action and an exact installation.
	if (!action.inspectionFindingFingerprint || !action.packageChangeActionId || action.isDeclaredPackageVersion) {
		return false
	}
	// Exclude replacements with a different package or built-in API.
	if (action.replacementPackageName || action.replacementBuiltInApiName) {
		return false
	}

	// Match the installed package in the same workspace.
	if (
		action.packageName !== row.entry.name ||
		(action.ecosystem ?? "npm") !== row.entry.registry ||
		action.installedPackageVersion !== binding.version ||
		!action.declaringWorkspacePaths.includes(binding.workspace)
	) {
		return false
	}

	return true
}
// Include root settings and the selected workspace only.
function runtimeMatches(binding: SkillBinding, path: string): boolean {
	const folder = posix.dirname(path)
	// Accept shared configuration or the owning workspace.
	return (
		runtimeFile.test(path) &&
		(folder === "." ||
			folder === binding.workspace ||
			path.startsWith(".github/workflows/") ||
			path.startsWith(`${binding.workspace}/`))
	)
}
