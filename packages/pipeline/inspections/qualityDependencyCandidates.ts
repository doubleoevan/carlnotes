// Quality's Cleanup candidates for dependencies.
// each candidate is a package.json declaration or a direct go.mod require that no file of its workspace imports
import { posix } from "node:path"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReader"
import { findGoModule, isGoPath } from "./goModules"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { type InspectionFindingCandidate, MAX_SUBJECT_CANDIDATES } from "./inspectionStaticChecks"
import { readDependencies } from "./packageDependencies"
import { workspaceForFile } from "./packageManifestPaths"

type QualityInspectionFindingCandidate = InspectionFindingCandidate<"quality">

/**
 * Adds a Cleanup candidate for each declared dependency that no file imports up to the limit of Cleanup candidates.
 */
export function addDependencyCandidates(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	packageFiles: Map<string, string>,
	sourceRead: InspectionSourceRead,
): void {
	if (qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES) {
		return
	}
	// use Tech Stack's workspace and call-site information where a pinned version is available
	const { dependencies } = readDependencies(packageFiles, sourceRead)
	const importsByWorkspace = importedPackages(packageFiles, sourceRead.map, dependencies)

	// compare each package.json's declarations against the imports of its workspace in the snapshot's order
	const manifestsByPath = new Map(
		sourceRead.packageManifests.map((packageManifest) => [packageManifest.path, packageManifest]),
	)
	for (const filePath of packageFiles.keys()) {
		const packageManifest = manifestsByPath.get(filePath)
		if (packageManifest?.manifestKind === "packageJson") {
			const importedPackageNames = importsByWorkspace.get(posix.dirname(filePath)) ?? new Set()
			addPackageJsonCandidates(qualityInspectionFindingCandidates, packageManifest, importedPackageNames)
		}
	}

	// then compare each go.mod's direct requires
	addGoModuleCandidates(qualityInspectionFindingCandidates, packageFiles, sourceRead)
}

// add a Cleanup candidate for each dependency that a package.json declares and no file of its workspace imports.
// stop at the limit of Cleanup candidates
function addPackageJsonCandidates(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	packageManifest: Extract<SourceReaderPackageManifest, { manifestKind: "packageJson" }>,
	importedPackageNames: Set<string>,
): void {
	// read the first 250 declarations of each group and skip a name longer than npm allows
	for (const dependencyGroup of ["dependencies", "devDependencies", "optionalDependencies"]) {
		const groupRequires = packageManifest.requires.filter((packageRequire) => packageRequire.group === dependencyGroup)
		for (const { packageName, line } of groupRequires.slice(0, 250)) {
			if (qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES) {
				return
			}

			// point the reviewer at the declaration's line
			if (!importedPackageNames.has(packageName) && packageName.length <= 214) {
				qualityInspectionFindingCandidates.push({
					subject: "cleanup",
					path: packageManifest.path,
					line,
					checkName: "declaredDependency",
					checkObservation: packageName,
				})
			}
		}
	}
}

// add a Cleanup candidate for each module that a go.mod requires directly and no file of the go.mod's module imports
function addGoModuleCandidates(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	packageFiles: Map<string, string>,
	sourceRead: InspectionSourceRead,
): void {
	const goFiles = sourceRead.map.files.filter((mapFile) => isGoPath(mapFile.path))
	const goFilesByFolder = Map.groupBy(goFiles, (mapFile) => workspaceForFile(packageFiles, mapFile.path))
	for (const goManifest of sourceRead.packageManifests) {
		const moduleFiles = goFilesByFolder.get(posix.dirname(goManifest.path))
		// a module whose files are outside the selection shows no imports at all
		if (goManifest.manifestKind !== "goMod" || !moduleFiles) {
			continue
		}

		// match each import to the module that holds its package. an import names a package inside a module
		const requiredPaths = goManifest.requires.map((goRequire) => goRequire.packageName)
		const importPaths = moduleFiles.flatMap((mapFile) => [...mapFile.unresolved, ...(mapFile.resolvedPackages ?? [])])
		const importedModules = new Set(importPaths.map((importPath) => findGoModule(importPath, requiredPaths)))

		// add a candidate for each direct require that matched no import up to the limit
		for (const { packageName, indirect, line } of goManifest.requires) {
			if (qualityInspectionFindingCandidates.length >= MAX_SUBJECT_CANDIDATES) {
				return
			}
			if (!indirect && !importedModules.has(packageName)) {
				qualityInspectionFindingCandidates.push({
					subject: "cleanup",
					path: goManifest.path,
					line,
					checkName: "declaredDependency",
					checkObservation: packageName,
				})
			}
		}
	}
}

function importedPackages(
	packageFiles: Map<string, string>,
	repositoryMap: InspectionRepositoryMap,
	dependencies: ReturnType<typeof readDependencies>["dependencies"],
): Map<string, Set<string>> {
	// credit a static import only to the package containing its source file
	const specifiersByWorkspace = new Map<string, Set<string>>()
	for (const mapFile of repositoryMap.files.filter(({ path }) => !isGoPath(path))) {
		const workspacePath = workspaceForFile(packageFiles, mapFile.path)
		const importSpecifiers = specifiersByWorkspace.getOrInsertComputed(workspacePath, () => new Set())
		for (const importSpecifier of [...mapFile.unresolved, ...(mapFile.resolvedPackages ?? [])]) {
			importSpecifiers.add(importSpecifier)
		}
	}

	// name the package of each specifier once. thousands of files repeat the same few specifiers
	const importsByWorkspace = new Map<string, Set<string>>()
	for (const [workspacePath, importSpecifiers] of specifiersByWorkspace) {
		importsByWorkspace.set(workspacePath, new Set([...importSpecifiers].flatMap(toImportedPackageNames)))
	}
	// add confirmed package call sites
	for (const dependency of dependencies) {
		if (dependency.packageCallSites.length) {
			const importedPackageNames = importsByWorkspace.getOrInsertComputed(dependency.workspace, () => new Set())
			importedPackageNames.add(dependency.declaredPackageName ?? dependency.packageName)
		}
	}
	return importsByWorkspace
}

// the package that an import uses and the types of the runtime's own modules
function toImportedPackageNames(importSpecifier: string): string[] {
	// treat a subpath import as a use of its package
	const specifierParts = importSpecifier.split("/")
	const packageName = specifierParts.slice(0, importSpecifier.startsWith("@") ? 2 : 1).join("/")
	const isRuntimeModule = importSpecifier === "node" || importSpecifier.startsWith("node:")
	return isRuntimeModule ? ["@types/node", packageName] : [packageName]
}
