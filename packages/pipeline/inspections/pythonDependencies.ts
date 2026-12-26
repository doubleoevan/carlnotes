// Resolve direct Python dependencies only from the pinned workspace's own declarations and locks.
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import type { PackageDependency } from "./packageDependencies"
import { pythonManifestPathsByProject } from "./packageManifestPaths"
import { collectPythonPins, type PythonPin } from "./pythonLockfiles"
import { distributionName, type PythonDeclaration, type PythonProject, readPythonProject } from "./pythonProjects"
import {
	comparePythonVersions,
	isStablePythonVersion,
	pythonMarkerApplies,
	pythonRuntimeBoundaries,
	satisfiesPython,
} from "./pythonVersions"

function matchesGroup(declaration: PythonDeclaration, pin: PythonPin): boolean {
	if (!pin.groups?.length) {
		return true
	}
	if (pin.manager === "pipenv") {
		return !declaration.group.endsWith("packages") || pin.groups.includes(declaration.group)
	}
	// Choose the Poetry group named by the declaration.
	const group =
		declaration.group.match(/\.group\.([^.]+)\./)?.[1] ??
		(declaration.group.endsWith("dev-dependencies") ? "dev" : "main")
	return pin.groups.includes(group)
}

function findInstalledVersion(applicable: PythonDeclaration[], candidates: PythonPin[]): string | undefined {
	const exact = applicable.flatMap(
		(row) => row.range.match(/^(?:==|=)?\s*(\d+(?:\.\d+)*(?:\.post\d+)?)$/)?.slice(1) ?? [],
	)
	const versions = new Set([...exact, ...candidates.map((pin) => pin.version)])
	const version = [...versions][0]
	// Require all constraints to agree on one stable public release.
	return versions.size === 1 &&
		version &&
		isStablePythonVersion(version) &&
		applicable.every((row) => satisfiesPython(version, row.range))
		? version
		: undefined
}
// Reject any unverified runtime or source.
function shouldRejectPythonPin(pin: PythonPin, pythonVersion?: string): boolean {
	return (
		pin.isUnverifiedPin ||
		pythonMarkerApplies(pin.marker, pythonVersion) === undefined ||
		// reject pins that exclude the selected interpreter
		!!(
			pin.pythonVersionRange &&
			pin.pythonVersionRange !== "*" &&
			(!pythonVersion || !satisfiesPython(pythonVersion, pin.pythonVersionRange))
		)
	)
}

function getPackageManager(declaration: PythonDeclaration, pin?: PythonPin): PythonPin["manager"] | "pip" {
	if (pin) {
		return pin.manager
	}
	// Infer tooling only from the direct declaration.
	return declaration.group.startsWith("tool.poetry")
		? "poetry"
		: declaration.group.endsWith("packages")
			? "pipenv"
			: "pip"
}
// Apply the Poetry interpreter range independently of the optional environment marker.
function declarationApplies(row: PythonDeclaration, pythonVersion: string | undefined): boolean | undefined {
	if (row.pythonVersionRange && row.pythonVersionRange !== "*") {
		if (!pythonVersion) {
			return
		}
		// Discard a proven mismatch without treating it as missing evidence.
		if (!satisfiesPython(pythonVersion, row.pythonVersionRange)) {
			return false
		}
	}
	return pythonMarkerApplies(row.marker, pythonVersion)
}

function applicableDeclarations(
	rows: PythonDeclaration[],
	pythonVersion: string | undefined,
	gaps: PackageCoverageGap[],
	packageName: string,
): PythonDeclaration[] {
	if (rows.some((row) => declarationApplies(row, pythonVersion) === undefined)) {
		gaps.push({
			packageName,
			filePath: rows[0]?.filePath,
			packageCoverageReason: "Carl couldn’t tell whether the project meets this dependency’s environment condition.",
		})
		return []
	}
	return rows.filter((row) => declarationApplies(row, pythonVersion) === true)
}
// Extract only explicit Python version conditions.
function addMarkerBoundaries(
	{ marker = "", pythonVersionRange = "" }: PythonDeclaration | PythonPin,
	versions: Set<string>,
): void {
	// Include the lower and upper boundaries of the original Poetry range, including caret constraints.
	for (const boundary of pythonRuntimeBoundaries(pythonVersionRange)) {
		versions.add(boundary)
	}
	for (const match of marker.matchAll(/python_(full_)?version\s*(==|!=|>=|<=|>|<|~=)\s*['"](\d+\.\d+(?:\.\d+)?)/g)) {
		const boundary = match[3]
		if (!boundary) {
			continue
		}
		// Test the boundary and its first neighbor where the predicate changes.
		versions.add(boundary)
		if ([">", "<=", "==", "!="].includes(match[2] ?? "")) {
			const [major, minor, patch] = boundary.split(".").map(Number)
			versions.add(match[1] ? [major, minor, (patch ?? 0) + 1].join(".") : [major, (minor ?? 0) + 1].join("."))
		}
		// Bound the number of distinct runtime probes.
		if (versions.size > 32) {
			return
		}
	}
}
// Test the minimum of each branch and every explicit Python marker boundary.
function supportedRuntimes(
	range: string | undefined,
	rows: PythonDeclaration[],
	pins: PythonPin[],
): (string | undefined)[] {
	if (!range) {
		return [undefined]
	}
	// Start with the lower bounds that the project declares.
	const versions = new Set<string>()
	for (const match of range.matchAll(/(?:^|,|\|\|)\s*(?:(>=|>|==|~=|\^|~)\s*)?(\d+\.\d+(?:\.\d+)?)/g)) {
		const lowerBoundVersion = match[2]
		if (lowerBoundVersion && match[1] === ">") {
			// Probe the first allowed patch as well as the next minor series.
			for (const version of pythonRuntimeBoundaries(lowerBoundVersion)) {
				versions.add(version)
			}
		} else if (lowerBoundVersion) {
			versions.add(lowerBoundVersion)
		}
	}
	// Require a known minimum before evaluating markers.
	if (!versions.size) {
		return [undefined]
	}
	// Include the next runtime for an exclusive lower bound or an inclusive upper bound.
	for (const row of [...rows, ...pins]) {
		addMarkerBoundaries(row, versions)
		if (versions.size > 32) {
			return [undefined]
		}
	}
	// Keep only explicitly supported runtimes in ascending order.
	const supported = [...versions].filter((version) => satisfiesPython(version, range)).sort(comparePythonVersions)
	return supported.length ? supported : [undefined]
}

function resolvePythonDependency(
	project: PythonProject,
	workspace: string,
	packageName: string,
	rows: PythonDeclaration[],
	pins: PythonPin[],
	pythonVersion: string | undefined,
	gaps: PackageCoverageGap[],
): PackageDependency | undefined {
	const applicable = applicableDeclarations(rows, pythonVersion, gaps, packageName)
	const direct = applicable.find((row) => !row.isConstraint)
	// Skip constraints without a matching direct dependency.
	if (!direct) {
		return
	}
	const filePath = direct.filePath
	const candidates = pins.filter(
		(pin) => matchesGroup(direct, pin) && pythonMarkerApplies(pin.marker, pythonVersion) !== false,
	)
	// Reject ambiguous sources, markers and incompatible locked versions.
	if (candidates.some((pin) => shouldRejectPythonPin(pin, pythonVersion))) {
		gaps.push({
			packageName,
			filePath,
			packageCoverageReason: "Carl couldn’t verify the package source or Python environment in the lockfile.",
		})
		return
	}
	// Reject pins that disagree with the declared ranges.
	const installedPackageVersion = findInstalledVersion(applicable, candidates)
	if (!installedPackageVersion) {
		// Record ambiguity instead of choosing the newest pin.
		gaps.push({
			packageName,
			filePath,
			packageCoverageReason:
				"Couldn’t verify a single installed package version against its declarations and constraints.",
		})
		return
	}
	// Retain the exact declaration and the repository's check commands.
	const packageManager = getPackageManager(direct, candidates[0])
	return {
		ecosystem: "pypi",
		packageName,
		declaredPackageName: direct.name,
		workspace,
		installedPackageVersion,
		// Keep location and verification guidance alongside the pin.
		declarationPath: filePath,
		declarationLine: direct.line,
		hasPythonLock: candidates.length > 0,
		pythonVersion,
		// Test every supported environment of the installed version, including other branches of the same lock.
		coversPythonRuntimes:
			project.pythonVersionRange && pythonVersion
				? runtimeCoverage(project.pythonVersionRange, rows, pins, installedPackageVersion)
				: undefined,
		node: null,
		packageManager,
		peers: {},
		workspaceCheckCommands: project.commands,
		// Require independent registry proof for private Python projects.
		hasPublicPackageArchive: false,
		packageCallSites: [],
	}
}

// Check the proposed release at every change in project, lock, declaration and release conditions.
function runtimeCoverage(
	range: string,
	rows: PythonDeclaration[],
	pins: PythonPin[],
	installed: string,
): (requiresPython: string) => boolean {
	const projectBounds = pythonRuntimeBoundaries(range)
	for (const item of [...rows, ...pins]) {
		addMarkerBoundaries(item, projectBounds)
	}
	return (requiresPython: string): boolean => {
		// Reject oversized constraints instead of relying on a partial check.
		const probes = projectBounds.union(pythonRuntimeBoundaries(requiresPython))
		if (probes.size > 64) {
			return false
		}
		for (const pythonVersion of probes) {
			if (!satisfiesPython(pythonVersion, range) || satisfiesPython(pythonVersion, requiresPython)) {
				continue
			}
			// A runtime on a separate lock branch does not constrain this pin.
			const active = rows.filter((row) => declarationApplies(row, pythonVersion) !== false)
			const direct = active.find((row) => !row.isConstraint)
			if (!direct) {
				continue
			}
			const applicable = pins.filter(
				(pin) => matchesGroup(direct, pin) && pythonMarkerApplies(pin.marker, pythonVersion) !== false,
			)
			if (!applicable.length || applicable.some((pin) => pin.version === installed)) {
				return false
			}
		}
		return true
	}
}

export function readPythonDependencies(
	files: ReadonlyMap<string, string>,
	packageManifests: SourceReaderPackageManifest[],
	gaps: PackageCoverageGap[],
): PackageDependency[] {
	const manifests = new Map(packageManifests.map((manifest) => [manifest.path, manifest]))
	const dependencies: PackageDependency[] = []
	for (const [workspace, paths] of pythonManifestPathsByProject(files.keys())) {
		const project = readPythonProject(paths, files, manifests, gaps)
		if (project.hasUnverifiedSources) {
			continue
		}
		// Keep corrupt lockfiles visible without suppressing independent declarations.
		const pins = collectPythonPins(workspace, files, gaps)
		// Resolve only declarations applicable to the project's supported Python runtime.
		const byName = Map.groupBy(project.declarations, (row) => distributionName(row.name))
		// Require a direct declaration in an applicable environment.
		for (const [packageName, rows] of byName) {
			const candidates = pins.get(packageName) ?? []
			const resolved = new Set<string>()
			// Keep separate installed versions when the lock splits by Python runtime.
			for (const pythonVersion of supportedRuntimes(project.pythonVersionRange, rows, candidates)) {
				const dependency = resolvePythonDependency(
					project,
					workspace,
					packageName,
					rows,
					candidates,
					pythonVersion,
					gaps,
				)
				// Keep a single proposal for the pin and test releases across its entire runtime range.
				if (dependency && !resolved.has(dependency.installedPackageVersion)) {
					resolved.add(dependency.installedPackageVersion)
					dependencies.push(dependency)
				}
			}
		}
	}
	// Return every supported pin across the selected workspaces.
	return dependencies
}
