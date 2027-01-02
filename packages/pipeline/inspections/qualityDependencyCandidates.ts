// Quality's Cleanup candidates for dependencies.
// Find unreferenced direct dependencies in JavaScript, Go, Python and Rust projects.
import { posix } from "node:path"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { findGoModule, isGoPath } from "./goModules"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { createNpmPackageFinder } from "./npmManifests"
import { readDependencies } from "./packageDependencies"
import {
	findPythonManifestPaths,
	pythonManifestPathsByProject,
	pythonProjectDirectory,
	workspaceForFile,
} from "./packageManifestPaths"
import { distributionForImport } from "./pythonProjects"
import type { QualityFileFacts } from "./qualityFileFacts"
import { isTraceableRustPackage } from "./rustPackageFacts"

type QualityInspectionFindingCandidate = InspectionFindingCandidate<"quality">

/**
 * Adds a Cleanup candidate for each declared dependency that no file imports up to the limit of Cleanup candidates.
 */
export function addDependencyCandidates(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	{ packageFiles, hasUnknownPythonLoader, rustPackagesByFolder }: QualityFileFacts,
	sourceRead: InspectionSourceRead,
	candidateLimit: number,
): void {
	if (qualityInspectionFindingCandidates.length >= candidateLimit) {
		return
	}
	// use Tech Stack's workspace and call-site information where a pinned version is available. collect the garbage of
	// each step that visits every path
	const collectMemory = createMemoryCollection()
	const { dependencies } = readDependencies(packageFiles, sourceRead)
	collectMemory()
	const importedPackageNamesByWorkspace = importedPackages(packageFiles, sourceRead.map, dependencies)
	collectMemory()

	// compare each package.json's declarations against the imports of its workspace in the snapshot's order
	const manifestsByPath = new Map(
		sourceRead.packageManifests.map((packageManifest) => [packageManifest.path, packageManifest]),
	)
	for (const filePath of packageFiles.keys()) {
		const packageManifest = manifestsByPath.get(filePath)
		if (packageManifest?.manifestKind === "packageJson") {
			const importedPackageNames = importedPackageNamesByWorkspace.get(posix.dirname(filePath)) ?? new Set()
			addPackageJsonCandidates(
				qualityInspectionFindingCandidates,
				packageManifest,
				importedPackageNames,
				candidateLimit,
			)
		}
	}

	// Compare imports within the owning Python project, retaining aliases and initializer uses.
	if (!hasUnknownPythonLoader && !sourceRead.unreadPaths.length) {
		addPythonDependencies(qualityInspectionFindingCandidates, packageFiles, sourceRead, dependencies, candidateLimit)
	}

	// then compare each go.mod's direct requires and each Cargo.toml's declarations
	addGoModuleCandidates(qualityInspectionFindingCandidates, packageFiles, sourceRead, candidateLimit)
	addCargoCandidates(qualityInspectionFindingCandidates, rustPackagesByFolder, sourceRead, candidateLimit)
}

// add a Cleanup candidate for each crate that a Cargo.toml declares and no file of its package names.
// a package is checked only if the map holds its every file with every import resolved and no unknown package use
function addCargoCandidates(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	rustPackagesByFolder: QualityFileFacts["rustPackagesByFolder"],
	sourceRead: InspectionSourceRead,
	candidateLimit: number,
): void {
	for (const cargoManifest of sourceRead.packageManifests) {
		const rustPackage = rustPackagesByFolder.get(posix.dirname(cargoManifest.path))
		const isEveryCrateUseKnown = isTraceableRustPackage(rustPackage) && !rustPackage.hasUnknownPackageUse
		if (cargoManifest.manifestKind !== "cargo" || !isEveryCrateUseKnown) {
			continue
		}

		// a crate can exist only to link a library or to turn features on. an inherited crate that the workspace root
		// does not declare has no known name. the code that uses a dev-dependency can be an example, which no inspection
		// reads, or a doc test, which is a comment
		const requiresWithVisibleUse = cargoManifest.requires.filter(
			({ packageName, group, source, isOptional, hasFeatures }) =>
				!(isOptional || hasFeatures || packageName.endsWith("-sys")) &&
				source !== "unresolved" &&
				group !== "dev-dependencies",
		)
		for (const { packageName, codeName, line } of requiresWithVisibleUse) {
			if (qualityInspectionFindingCandidates.length >= candidateLimit) {
				return
			}
			if (!rustPackage.usedCodeNames.has(codeName)) {
				qualityInspectionFindingCandidates.push({
					subject: "cleanup",
					path: cargoManifest.path,
					line,
					checkName: "declaredDependency",
					checkObservation: packageName,
				})
			}
		}
	}
}

// recognize common standard library roots when checking for unmapped third-party imports
const pythonStandardImports = new Set(
	[
		"__future__",
		"abc",
		"argparse",
		"asyncio",
		"base64",
		"collections",
		"concurrent",
		"contextlib",
		"copy",
		"csv",
		"dataclasses",
		"datetime",
		"decimal",
		"enum",
		"functools",
		"hashlib",
		"http",
		"importlib",
		"io",
		"itertools",
		"json",
		"logging",
		"math",
		"os",
		"pathlib",
		"random",
		"re",
		"shutil",
		"socket",
		"sqlite3",
		"subprocess",
		"sys",
		"tempfile",
		"threading",
		"time",
		"tomllib",
		"types",
		"typing",
		"unittest",
		"urllib",
		"uuid",
		"warnings",
		"zoneinfo",
	].map(distributionForImport),
)

function pythonImports(
	packageFiles: Map<string, string>,
	sourceRead: InspectionSourceRead,
	dependencies: ReturnType<typeof readDependencies>["dependencies"],
): Map<string, Set<string>> {
	const projects = pythonManifestPathsByProject(packageFiles.keys())
	const used = new Map<string, Set<string>>()
	// Collect only imports from selected Python files.
	for (const file of sourceRead.map.files) {
		if (!file.path.endsWith(".py")) {
			continue
		}
		const root = findPythonManifestPaths(file.path, projects)[0]
		if (!root) {
			continue
		}
		// Normalize the import root to the distribution declared in this project.
		const names = used.getOrInsertComputed(pythonProjectDirectory(root), () => new Set<string>())
		for (const name of file.resolvedPackages ?? []) {
			names.add(distributionForImport(name.split(".")[0] ?? name))
		}
	}
	// an unknown import may be an alias or namespace supplied by any distribution in that project
	const declared = Map.groupBy(
		dependencies.filter(({ ecosystem }) => ecosystem === "pypi"),
		(dependency) => dependency.workspace,
	)
	// do not infer nonuse from an incomplete import-to-distribution mapping
	for (const [workspace, names] of used) {
		const packages = new Set(declared.get(workspace)?.map((dependency) => dependency.packageName))
		if (!names.difference(pythonStandardImports).isSubsetOf(packages)) {
			used.delete(workspace)
		}
	}
	return used
}

// report only declared distributions whose own project has no matching use
function addPythonDependencies(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	packageFiles: Map<string, string>,
	sourceRead: InspectionSourceRead,
	dependencies: ReturnType<typeof readDependencies>["dependencies"],
	candidateLimit: number,
): void {
	// limit cleanup to projects with a complete mapping of imports to distributions
	const used = pythonImports(packageFiles, sourceRead, dependencies)
	// stop at the shared per-subject limit
	for (const dependency of dependencies) {
		if (qualityInspectionFindingCandidates.length >= candidateLimit) {
			break
		}
		// Require complete use evidence and a known declaration.
		const { declarationPath, declarationLine, packageName, workspace } = dependency
		const imports = used.get(workspace)
		if (
			dependency.ecosystem !== "pypi" ||
			// Withhold claims without a declaration and complete usage.
			!imports ||
			!declarationPath ||
			!declarationLine ||
			dependency.isPackageCallCoverageIncomplete
		) {
			continue
		}
		// Exclude tooling that may have no Python import.
		if (
			!imports.has(packageName) &&
			!dependency.packageCallSites.length &&
			!/^(?:pytest|uvicorn|black|ruff|mypy|gunicorn|asyncpg|setuptools)(?:-|$)/.test(packageName)
		) {
			// Report the original declaration to the finder.
			qualityInspectionFindingCandidates.push({
				subject: "cleanup",
				path: declarationPath,
				line: declarationLine,
				checkName: "declaredDependency",
				checkObservation: packageName,
			})
		}
	}
}

// add a Cleanup candidate for each dependency that a package.json declares and no file of its workspace imports.
// stop at the limit of Cleanup candidates
function addPackageJsonCandidates(
	qualityInspectionFindingCandidates: QualityInspectionFindingCandidate[],
	packageManifest: Extract<SourceReaderPackageManifest, { manifestKind: "packageJson" }>,
	importedPackageNames: Set<string>,
	candidateLimit: number,
): void {
	// read the first 250 declarations of each group and skip a name longer than npm allows
	for (const dependencyGroup of ["dependencies", "devDependencies", "optionalDependencies"]) {
		const groupRequires = packageManifest.requires.filter((packageRequire) => packageRequire.group === dependencyGroup)
		for (const { packageName, line } of groupRequires.slice(0, 250)) {
			if (qualityInspectionFindingCandidates.length >= candidateLimit) {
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
	candidateLimit: number,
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
			if (qualityInspectionFindingCandidates.length >= candidateLimit) {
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
	// credit each package to the workspace that declares the package, which can be above the importing workspace
	const importedPackageNamesByWorkspace = new Map<string, Set<string>>()
	const { findDeclaringWorkspace } = createNpmPackageFinder(packageFiles)
	for (const [workspacePath, importSpecifiers] of collectImportSpecifiers(packageFiles, repositoryMap)) {
		// name the package of each specifier once. thousands of files repeat the same few specifiers
		for (const packageName of [...importSpecifiers].flatMap(toImportedPackageNames)) {
			const declaringWorkspace = findDeclaringWorkspace({ workspace: workspacePath, packageName })
			if (declaringWorkspace) {
				importedPackageNamesByWorkspace.getOrInsertComputed(declaringWorkspace, () => new Set()).add(packageName)
			}
		}
	}

	// add confirmed package call sites
	for (const dependency of dependencies) {
		if (dependency.packageCallSites.length) {
			const importedPackageNames = importedPackageNamesByWorkspace.getOrInsertComputed(
				dependency.workspace,
				() => new Set(),
			)
			importedPackageNames.add(dependency.declaredPackageName ?? dependency.packageName)
		}
	}
	return importedPackageNamesByWorkspace
}

// returns the import specifiers of each workspace's files, by workspace path
function collectImportSpecifiers(
	packageFiles: Map<string, string>,
	repositoryMap: InspectionRepositoryMap,
): Map<string, Set<string>> {
	const specifiersByWorkspace = new Map<string, Set<string>>()
	for (const mapFile of repositoryMap.files.filter(({ path }) => !isGoPath(path))) {
		// skip a file that imports no package. the search for its workspace tries every folder above the file
		const fileSpecifiers = [...mapFile.unresolved, ...(mapFile.resolvedPackages ?? [])]
		if (!fileSpecifiers.length) {
			continue
		}

		// add the file's specifiers to its workspace
		const workspacePath = workspaceForFile(packageFiles, mapFile.path)
		const importSpecifiers = specifiersByWorkspace.getOrInsertComputed(workspacePath, () => new Set())
		for (const importSpecifier of fileSpecifiers) {
			importSpecifiers.add(importSpecifier)
		}
	}
	return specifiersByWorkspace
}

// the package that an import uses and the types of the runtime's own modules
function toImportedPackageNames(importSpecifier: string): string[] {
	// treat a subpath import as a use of its package
	const specifierParts = importSpecifier.split("/")
	const packageName = specifierParts.slice(0, importSpecifier.startsWith("@") ? 2 : 1).join("/")
	const isRuntimeModule = importSpecifier === "node" || importSpecifier.startsWith("node:")
	return isRuntimeModule ? ["@types/node", packageName] : [packageName]
}
