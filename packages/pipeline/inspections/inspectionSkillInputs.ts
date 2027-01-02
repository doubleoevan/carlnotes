import type { InspectionKind } from "@carlnotes/contracts/enums"
import { packageSkill, skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { loadInspectionEntries, type PublishedInspectionEntry } from "@carlnotes/db/packageSkills"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { bindJvmCallSites } from "./jvmCallSites"
import { readJvmDependencies } from "./mavenPackageChanges"
import { createNpmPackageFinder } from "./npmManifests"
import { type PackageDependency, readDependencies } from "./packageDependencies"
import { workspaceForFile } from "./packageManifestPaths"
import { toVersionRules } from "./packageVersions"
import { readSnapshotSource } from "./readAvailableSource"
import { swiftImportPaths } from "./swiftCalls"
import { swiftWorkspaceLocks } from "./swiftDependencies"
import { swiftProjectPattern } from "./swiftPaths"

type Dependency = Pick<
	PackageDependency,
	| "ecosystem"
	| "packageName"
	| "installedPackageVersion"
	| "isDeclaredPackageVersion"
	| "declaredPackageName"
	| "workspace"
	| "packageCallSites"
	| "isParentOrBom"
	| "declarationPath"
>
export type SkillBinding = {
	declarationPath?: string
	key: string
	version: string
	workspace: string
	paths: Set<string>
	entries: PublishedInspectionEntry[]
}
export type SkillInputs = {
	bindings: SkillBinding[]
	unknownVersions: number
	references: Map<string, string[]>
	scriptUses?: InspectionSourceRead["scriptUses"]
}
export type InspectionEntryLoader = (
	names: string[],
	kind: InspectionKind,
) => Promise<PublishedInspectionEntry[]> | AsyncIterable<PublishedInspectionEntry>

type LocalInputs = {
	files: Map<string, string>
	source?: InspectionSourceRead
	dependencies?: Dependency[]
	kind: InspectionKind
	load?: InspectionEntryLoader
	signal?: AbortSignal
}

// Resolve local parents and managed versions without probing a remote registry.
async function unavailable() {
	return { packageCoverageReason: "The version is not in the selected files." }
}
async function readLocalDependencies(files: Map<string, string>, packageUsage: InspectionSourceRead) {
	const { dependencies, packageCoverageGaps } = readDependencies(files, packageUsage)
	const jvmDependencies = await readJvmDependencies({
		files,
		packageUsage,
		mavenCentralReader: {
			readVersions: unavailable,
			readRelease: unavailable,
			readJavaRequirement: unavailable,
		},
	})
	bindJvmCallSites({ files, packageUsage, jvmDependencies })
	// Count unresolved versions without exposing private names on the report.
	const unknownVersions =
		jvmDependencies.unknownVersionKeys.size +
		packageCoverageGaps.filter(
			(gap) =>
				(gap.packageName || (gap.filePath && swiftProjectPattern.test(gap.filePath))) &&
				!gap.packageCoverageReason.includes("for compatibility checks") &&
				/version|lockfile|pin|go\.sum/i.test(gap.packageCoverageReason),
		).length
	return { dependencies: [...dependencies, ...jvmDependencies.dependencies.values()], unknownVersions }
}

const scriptPath = /\.(?:[cm]?[jt]sx?|vue|svelte)$/

// Bind imported package paths even when a removed subpath leaves no callable symbol.
function includeImports(files: Map<string, string>, usage: InspectionSourceRead, aliases: Map<string, SkillBinding>) {
	if (!aliases.size) {
		return
	}
	// Check every file that can import an npm package.
	const { findDeclaringWorkspace } = createNpmPackageFinder(files)
	for (const file of usage.map.files) {
		if (!scriptPath.test(file.path)) {
			continue
		}
		// Require the nearest declaring workspace and the complete import scope.
		const workspace = workspaceForFile(files, file.path)
		for (const specifier of [...(file.resolvedPackages ?? []), ...file.unresolved]) {
			// Drop the import subpath while preserving the npm scope.
			const packageName = specifier
				.split("/")
				.slice(0, specifier.startsWith("@") ? 2 : 1)
				.join("/")

			// Tie the file to the Skill of the workspace that declares the package.
			const declaringWorkspace = findDeclaringWorkspace({ workspace, packageName })
			aliases.get(JSON.stringify([declaringWorkspace, packageName]))?.paths.add(file.path)
		}
	}
}

function canonicalKey(dependency: Dependency) {
	const identity = packageSkill.safeParse({ registry: dependency.ecosystem ?? "npm", name: dependency.packageName })
	return identity.success ? skillPackageKey(identity.data) : undefined
}

// Consume each page as it arrives, including a fixture's supplied entries.
async function groupInspectionEntries(
	names: string[],
	kind: InspectionKind,
	load: InspectionEntryLoader,
	signal?: AbortSignal,
) {
	const published = new Map<string, PublishedInspectionEntry[]>()
	if (names.length) {
		for await (const row of await load(names, kind)) {
			signal?.throwIfAborted()
			if (!row.entry.kinds.includes(kind)) {
				continue
			}
			// Preserve entry order within a package across page boundaries.
			const key = skillPackageKey(row.entry)
			const entries = published.get(key) ?? []
			entries.push(row)
			published.set(key, entries)
		}
	}
	return published
}

/** Project verified direct dependencies without changing discovery inputs or candidate selection. */
export async function inspectionSkillInputs({
	files,
	source,
	dependencies,
	kind,
	load = loadInspectionEntries,
	signal,
}: LocalInputs): Promise<SkillInputs> {
	// Give the dependency reader a separate map so its memoized result never replaces the discovery read.
	const usage =
		source ?? (await readSnapshotSource({ snapshotFiles: new Map(files), inspectionKind: "upgrades", signal }))
	const local = dependencies ? { dependencies, unknownVersions: 0 } : await readLocalDependencies(files, usage)
	const { resolved, unknownVersions } = exactDependencies(local, files)
	// Index only entries serving this Inspection kind.
	const names = [...new Set(resolved.map((row) => row.key))]
	const published = await groupInspectionEntries(names, kind, load, signal)
	// Match unqualified Swift uses to one direct dependency in the importing project.
	const swiftPathsByDependency = swiftImportPaths(
		usage,
		resolved.map((row) => row.dependency).filter((row) => row.ecosystem === "swift"),
	)
	const aliases = new Map<string, SkillBinding>()
	const bindings: SkillBinding[] = []
	for (const { dependency, key } of resolved) {
		const matching = published.get(key)
		if (!matching) {
			continue
		}
		// Keep workspace aliases apart from public coordinates.
		const { workspace, installedPackageVersion: version, packageCallSites } = dependency
		const paths = new Set(packageCallSites.map((site) => site.filePath).filter((path) => files.has(path)))
		for (const path of swiftPathsByDependency.get(dependency) ?? []) {
			paths.add(path)
		}
		// Retain the original workspace when several projects use one published Skill.
		const binding = { key, workspace, version, paths, entries: matching, declarationPath: dependency.declarationPath }
		bindings.push(binding)
		if ((dependency.ecosystem ?? "npm") === "npm") {
			aliases.set(JSON.stringify([workspace, dependency.declaredPackageName ?? dependency.packageName]), binding)
		}
	}
	// Follow local uses only after the direct matches are known.
	includeImports(files, usage, aliases)
	const references = localHelpers(usage)
	return { bindings, unknownVersions, references, scriptUses: usage.scriptUses }
}

function localHelpers(usage: InspectionSourceRead) {
	const references = new Map<string, string[]>()
	for (const file of usage.map.files) {
		const uses = usage.scriptUses?.get(file.path)
		// Distinguish runtime helpers from script declarations that supply types alone.
		const helpers = scriptPath.test(file.path)
			? new Set(uses?.helpers ?? file.calls.map((call) => call.path))
			: undefined
		references.set(
			file.path,
			file.references.filter((path) => !helpers || helpers.has(path)),
		)
	}
	// Revisit the caller where it handles a failure from an imported helper.
	for (const [path, uses] of usage.scriptUses ?? []) {
		for (const imported of uses.handled) {
			// Preserve one edge when several calls share the handler.
			const neighbors = references.get(imported)
			if (neighbors && !neighbors.includes(path)) {
				neighbors.push(path)
			}
		}
	}
	return references
}

function exactDependencies(
	local: { dependencies: Dependency[]; unknownVersions: number },
	files: ReadonlyMap<string, string>,
) {
	const swiftLocks = local.dependencies.some((row) => row.ecosystem === "swift")
		? swiftWorkspaceLocks(files)
		: undefined
	let unknownVersions = local.unknownVersions
	const direct = local.dependencies.filter((dependency) => !dependency.isParentOrBom)
	const groups = Map.groupBy(direct, (dependency) =>
		JSON.stringify([dependency.workspace, canonicalKey(dependency), dependency.declaredPackageName]),
	)
	const resolved: { dependency: Dependency; key: string }[] = []
	for (const group of groups.values()) {
		// Reject declarations, split targets, local overrides and unknown pins.
		const first = group[0]
		if (!first) {
			continue
		}
		const key = canonicalKey(first)
		// Use the registry version order and reject conflicting pins.
		const rules = toVersionRules(first.ecosystem ?? "npm")
		if (
			!key ||
			!rules.isStableVersion(first.installedPackageVersion) ||
			// An exact manifest requirement alone does not prove what the project installed.
			(first.ecosystem === "swift" &&
				swiftLocks?.get(first.workspace)?.get(first.packageName)?.version !== first.installedPackageVersion) ||
			group.some(
				(dependency) =>
					dependency.isDeclaredPackageVersion || dependency.installedPackageVersion !== first.installedPackageVersion,
			)
		) {
			// Count one unresolved version per binding.
			unknownVersions++
			continue
		}
		resolved.push({
			key,
			dependency: { ...first, packageCallSites: group.flatMap((dependency) => dependency.packageCallSites) },
		})
	}

	return { unknownVersions, resolved }
}
