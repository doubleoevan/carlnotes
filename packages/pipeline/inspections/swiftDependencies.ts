import { posix } from "node:path"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { swiftRepository, swiftVersion } from "@carlnotes/contracts/swiftPackage"
import type { PackageUsage } from "./packageCallSites"
import type { PackageDependency } from "./packageDependencies"
import { comparePodVersions, podVersion } from "./packageVersions"
import { bindSwiftCalls } from "./swiftCalls"
import { swiftProjectPattern, swiftWorkspace } from "./swiftPaths"
import { mergeSwiftPins, readSwiftPins, type SwiftPins, swiftLockFolder } from "./swiftPins"

type Manifest = Extract<SourceReaderPackageManifest, { manifestKind: "swift" | "xcode" }>
type Requirement = Extract<Manifest, { manifestKind: "swift" }>["package"]["dependencies"][number]["requirement"]

// Consider a constraint only after the lock has established the installed version.
function matchesRequirement(version: string, requirement: Requirement): boolean {
	if (requirement === "unknown" || "branch" in requirement || "revision" in requirement) {
		return false
	}
	if ("exact" in requirement) {
		return swiftVersion(requirement.exact) === version
	}
	if ("range" in requirement) {
		// Check both ends of a declared version range.
		const [min, max, inclusive] = requirement.range
		return (
			!!swiftVersion(min) &&
			!!swiftVersion(max) &&
			Bun.semver.order(version, min) >= 0 &&
			Bun.semver.order(version, max) < (inclusive ? 1 : 0)
		)
	}
	// SwiftPM advances the indicated component even below version one.
	const upToNextMinor = "upToNextMinor" in requirement
	const minimum = swiftVersion(upToNextMinor ? requirement.upToNextMinor : requirement.upToNextMajor)
	if (!minimum || Bun.semver.order(version, minimum) < 0) {
		return false
	}
	const [major, minor] = minimum.split(".")
	return version.startsWith(upToNextMinor ? major + "." + minor + "." : major + ".")
}

function installedVersion(
	requirement: Requirement,
	pin: { version: string } | undefined,
	hasWorkspaceLock: boolean,
): string | undefined {
	if (hasWorkspaceLock) {
		return pin?.version
	}
	return typeof requirement === "object" && "exact" in requirement ? swiftVersion(requirement.exact) : undefined
}

function projectDependencies(
	manifest: Manifest,
	locks: Map<string, SwiftPins | null>,
	gaps: PackageCoverageGap[],
): PackageDependency[] {
	const workspace = swiftWorkspace(manifest.path)
	const pins = locks.get(workspace)
	if (pins === null) {
		return []
	}
	// Use the project's declared constraints for the selected lock.
	const rows = manifest.manifestKind === "swift" ? manifest.package.dependencies : manifest.project.packages
	const dependencies: PackageDependency[] = []
	if (manifest.manifestKind === "swift" && manifest.package.hasUnknownParts) {
		gaps.push({
			filePath: manifest.path,
			packageCoverageReason:
				"Computed Swift package declarations could not be resolved without executing the manifest.",
		})
	}
	for (const { source, line, requirement } of rows) {
		if ("folder" in source) {
			continue
		}
		// Compare the complete repository with the pin.
		const { name, pin, installed } = resolveSource(source, requirement, pins)
		if (!name || !installed || !matchesRequirement(installed, requirement)) {
			gaps.push({
				filePath: manifest.path,
				packageCoverageReason: "A Swift dependency has no compatible release pin at its declared repository.",
			})
			continue
		}
		dependencies.push({
			...swiftDependency("swift", name, installed, workspace, manifest.path, line),
			lockCommit: pin?.revision,
		})
	}
	return dependencies
}

function swiftDependency(
	ecosystem: "swift" | "cocoapods",
	packageName: string,
	installedPackageVersion: string,
	workspace: string,
	declarationPath: string,
	declarationLine: number,
): PackageDependency {
	return {
		ecosystem,
		packageName,
		installedPackageVersion,
		workspace,
		declarationPath,
		declarationLine,
		packageCallSites: [],
		node: null,
		peers: {},
		packageManager: ecosystem,
		hasPublicPackageArchive: false,
		workspaceCheckCommands: [],
	}
}

// Read only installed versions. A constraint in DEPENDENCIES is never a pin.
function podVersions(lock: string) {
	const rows = lock.split(/^PODS:[ \t]*$/m)[1]?.split(/^[A-Z][A-Z ]+:/m)[0] ?? ""
	return new Map([...rows.matchAll(/^ {2}- ([\w./+-]+) \(([^)]+)\):?\s*$/gm)].map((match) => [match[1], match[2]]))
}

// Keep local overrides and private spec indexes out of trunk lookups.
function nonPublicPods(lock: string) {
	const section = lock.split(/^EXTERNAL SOURCES:[ \t]*$/m)[1]?.split(/^[A-Z][A-Z ]+:/m)[0] ?? ""
	const names = new Set([...section.matchAll(/^ {2}["']?([\w.+-]+)["']?:/gm)].map((row) => row[1]))
	const indexes = lock.split(/^SPEC REPOS:[ \t]*$/m)[1]?.split(/^[A-Z][A-Z ]+:/m)[0] ?? ""
	let isPublic = false
	for (const line of indexes.split("\n")) {
		// Accept the official Git and CDN sources.
		const index = /^ {2}(\S.*):\s*$/.exec(line)?.[1]
		if (index) {
			isPublic = /^(?:trunk|https:\/\/(?:cdn\.cocoapods\.org|github\.com\/CocoaPods\/Specs(?:\.git)?)\/?)$/.test(index)
		} else if (!isPublic && line.trim().startsWith("- ")) {
			// Exclude the root pod even when the declaration names a subspec.
			names.add(line.trim().slice(2).replace(/["']/g, "").split("/")[0])
		}
	}
	return names
}

function podDependencies(
	{ path: filePath, pods, isIncomplete }: Extract<SourceReaderPackageManifest, { manifestKind: "podfile" }>,
	files: Map<string, string>,
	gaps: PackageCoverageGap[],
): PackageDependency[] {
	const workspace = posix.dirname(filePath)
	const lock = files.get(posix.join(workspace, "Podfile.lock"))
	const versions = podVersions(lock ?? "")
	const excluded = nonPublicPods(lock ?? "")
	const dependencies: PackageDependency[] = []
	for (const { name, requirements, line } of pods) {
		// Require a matching lock entry when a lock exists.
		const pin = lock === undefined ? requirements[0]?.replace(/^=\s*/, "") : versions.get(name)
		const version = pin && podVersion(pin)
		// Check the source and each constraint before accepting the pin.
		if (
			!/^[\w+-][\w.+-]*(?:\/[\w+-][\w.+-]*)*$/.test(name) ||
			name.includes("..") ||
			excluded.has(name.split("/")[0]) ||
			!version ||
			// Enforce every version bound.
			!requirements.every((requirement) => satisfiesPod(version, requirement))
		) {
			isIncomplete = true
			continue
		}
		// Retain the original subspec and line.
		dependencies.push(swiftDependency("cocoapods", name, version, workspace, filePath, line))
	}
	if (isIncomplete) {
		gaps.push({
			filePath,
			packageCoverageReason: "A pod lacks a verified public release or literal declaration.",
		})
	}
	return dependencies
}

// Advance the next-to-last component for pessimistic requirements, including 0.x.
function satisfiesPod(version: string, requirement: string) {
	const match = /^(~>|>=?|<=?|=)?\s*(\d+(?:\.\d+){0,2})$/.exec(requirement.trim())
	if (!match) {
		return false
	}
	// Normalize an abbreviated bound only for comparison.
	const [, operator, limit] = match
	const parts = limit!.split(".")
	const minimum = podVersion(parts.length === 1 ? limit + ".0" : limit!)
	if (!minimum) {
		return false
	}
	// Compare complete versions without changing the spelling used for registry lookups.
	const order = comparePodVersions(version, minimum)
	if (operator === "~>") {
		const upper = parts.length === 3 ? parts[0] + "." + (Number(parts[1]) + 1) + ".0" : Number(parts[0]) + 1 + ".0.0"
		return order >= 0 && comparePodVersions(version, upper) < 0
	}
	// Test explicit bounds before an exact version.
	if (operator === "<" || operator === "<=") {
		return order < 0 || (order === 0 && operator === "<=")
	}
	if (operator === ">" || operator === ">=") {
		return order > 0 || (order === 0 && operator === ">=")
	}
	return order === 0
}

// Keep conflicting pins and unreadable workspace locks from falling back to a manifest version.
function addWorkspaceLock(
	locks: Map<string, SwiftPins | null>,
	filePath: string,
	text: string,
	gaps: PackageCoverageGap[],
) {
	const pins = readSwiftPins(text)
	const folder = swiftLockFolder(filePath)
	if (!pins) {
		locks.set(folder, null)
		gaps.push({ filePath, packageCoverageReason: "Unreadable Swift package lock." })
		return
	}
	// Merge the packages of Xcode workspaces in this folder.
	const current = locks.getOrInsertComputed(folder, () => new Map())
	if (current) {
		mergeSwiftPins(current, pins)
	}
}

// Use the same conflicting-pin policy for entry reviews and Tech Stack.
export function swiftWorkspaceLocks(files: ReadonlyMap<string, string>, gaps: PackageCoverageGap[] = []) {
	const locks = new Map<string, SwiftPins | null>()
	// Group each selected lock by its SwiftPM or Xcode workspace.
	for (const [path, text] of files) {
		if (posix.basename(path) === "Package.resolved") {
			addWorkspaceLock(locks, path, text, gaps)
		}
	}
	return locks
}

export function readSwiftDependencies(
	files: Map<string, string>,
	usage: PackageUsage,
	gaps: PackageCoverageGap[],
): PackageDependency[] {
	const locks = swiftWorkspaceLocks(files, gaps)
	const dependencies: PackageDependency[] = []
	const manifests = new Map(usage.packageManifests.map((manifest) => [manifest.path, manifest]))
	for (const filePath of files.keys()) {
		// Keep other readable projects when a manifest has no literal declaration.
		if ((swiftProjectPattern.test(filePath) || posix.basename(filePath) === "Podfile") && !manifests.has(filePath)) {
			gaps.push({ filePath, packageCoverageReason: "Could not read the Swift project." })
		}
	}
	// Join declared constraints to the selected lock.
	for (const manifest of manifests.values()) {
		if (manifest.manifestKind === "podfile") {
			dependencies.push(...podDependencies(manifest, files, gaps))
		} else if (manifest.manifestKind === "swift" || manifest.manifestKind === "xcode") {
			dependencies.push(...projectDependencies(manifest, locks, gaps))
		}
	}
	// Resolve mixed projects together after the public podspecs establish their modules.
	if (!dependencies.some((row) => row.ecosystem === "cocoapods")) {
		bindSwiftCalls(usage, dependencies, gaps)
	}
	return dependencies
}

// Match a manifest dependency to the exact remote before applying its requirement.
function resolveSource(
	source:
		| Extract<Manifest, { manifestKind: "swift" }>["package"]["dependencies"][number]["source"]
		| Extract<Manifest, { manifestKind: "xcode" }>["project"]["packages"][number]["source"],
	requirement: Requirement,
	pins: SwiftPins | undefined,
) {
	const name = "repository" in source ? swiftRepository(source.repository) : undefined
	const pin = name ? pins?.get(name) : undefined
	const installed = installedVersion(requirement, pin, pins !== undefined)
	// Return an absent version for a branch or an ambiguous lock.
	return { name, pin, installed }
}
