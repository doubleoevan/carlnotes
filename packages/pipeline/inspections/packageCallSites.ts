// bind each call that the source reader found to the dependency that a package manifest declares for the calling file
import { posix } from "node:path"
import type { PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageCallSite } from "@carlnotes/contracts/sourceReader"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { findGoModule, isGoPath } from "./goModules"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { createNpmPackageFinder } from "./npmManifests"
import type { PackageDependency } from "./packageDependencies"
import {
	findPythonManifestPaths,
	isRustPath,
	pythonManifestPathsByProject,
	pythonProjectDirectory,
	workspaceForFile,
} from "./packageManifestPaths"
import { distributionForImport } from "./pythonProjects"

// the parts of a read that show which packages a file uses and which packages the file's manifest declares
export type PackageUsage = Pick<
	InspectionSourceRead,
	"map" | "packageCallSites" | "incompletePackages" | "unreadPaths" | "packageManifests"
>

type BindPackageCallSitesOptions = {
	files: Map<string, string>
	packageUsage: PackageUsage
	// each workspace's dependencies. bindPackageCallSites fills the call sites of each dependency
	dependencies: Map<string, PackageDependency>
	onUnreadableFile?: (path: string) => void
}

// the ecosystems with a module of their own for their package uses, such as dotnetCallSites.ts for NuGet
const SEPARATELY_BOUND_ECOSYSTEMS: PackageEcosystem[] = ["maven", "composer", "nuget", "rubygems", "swift", "cocoapods"]

// the ecosystems whose packages have the ecosystem at the start of their key
const PREFIXED_ECOSYSTEMS: (PackageEcosystem | undefined)[] = [
	"pypi",
	"cargo",
	"composer",
	"nuget",
	"rubygems",
	"swift",
	"cocoapods",
]

/**
 * Returns the key of a workspace's dependency. The key of a crate, a gem, a Composer or NuGet package or a Python
 * distribution starts with its ecosystem, so it stays apart from an npm package or a Go module of the same name in the
 * same folder.
 */
export function toWorkspacePackageKey({
	ecosystem,
	workspace,
	packageName,
}: Pick<PackageDependency, "ecosystem" | "workspace" | "packageName">): string {
	const ecosystemPrefix = PREFIXED_ECOSYSTEMS.includes(ecosystem) ? `${ecosystem}:` : ""
	return `${ecosystemPrefix}${workspace}:${packageName}`
}

/**
 * Maps calls to dependencies and returns the workspaces with unreadable source files.
 */
export function bindPackageCallSites({
	files,
	packageUsage,
	dependencies,
	onUnreadableFile,
}: BindPackageCallSitesOptions): Set<string> {
	// attach each call to its dependency if a workspace declares the package for the file
	const workspace = workspaceResolver(files)
	const { findDeclaringWorkspace, listImportablePackages } = createNpmPackageFinder(files)
	const requiredModulePaths = toRequiredModulePaths(packageUsage.packageManifests)
	// Bind verified uses to the declaring project.
	for (const packageCallSite of packageUsage.packageCallSites) {
		const { ecosystem, packageName: importedName, filePath } = packageCallSite
		if (SEPARATELY_BOUND_ECOSYSTEMS.includes(ecosystem) || !files.has(filePath)) {
			continue
		}
		// find the file's workspace, and the declared name of the imported package
		const workspaceDirectory = workspace(filePath)
		const packageName = toDeclaredName(ecosystem, importedName, requiredModulePaths.get(workspaceDirectory))
		// a workspace above the file's workspace can declare an npm package
		const declaringWorkspace =
			(ecosystem === "npm" && findDeclaringWorkspace({ workspace: workspaceDirectory, packageName })) ||
			workspaceDirectory
		const dependency = dependencies.get(
			toWorkspacePackageKey({ ecosystem, workspace: declaringWorkspace, packageName }),
		)
		// Attach the call only to the dependency of the declaring workspace.
		if (dependency) {
			attachCall(dependency, packageCallSite, packageName)
		} else if (packageName === "node-fetch") {
			markPackageIncomplete(dependencies, workspaceDirectory, "node-fetch")
		}
	}

	// mark the packages that a file loads in a way that no call site can show
	recordIncompleteCalls({ files, packageUsage, dependencies }, workspace, requiredModulePaths)

	// an unread file may use any package of its workspace or a fetch installation hoisted from a parent
	const workspacesWithUnreadableFiles = new Set<string>()
	// collect the workspace of each unread file and mark a hoisted fetch installation as incomplete
	for (const unreadPath of packageUsage.unreadPaths.filter(canContainPackageCalls)) {
		const workspaceDirectory = workspace(unreadPath)
		if (!isGoPath(unreadPath) && !isRustPath(unreadPath)) {
			markPackageIncomplete(dependencies, workspaceDirectory, "node-fetch")
		}

		// record the workspace of the unread file and report the file
		workspacesWithUnreadableFiles.add(workspaceDirectory)
		onUnreadableFile?.(unreadPath)
	}

	// mark every package that an unread script can import, also from the workspaces above the script
	const workspacesWithUnreadScripts = new Set(packageUsage.unreadPaths.filter(isScriptPath).map(workspace))
	for (const importablePackage of listImportablePackages(workspacesWithUnreadScripts)) {
		markDependencyIncomplete(dependencies, { ecosystem: "npm", ...importablePackage })
	}
	return workspacesWithUnreadableFiles
}

// Resolve Python roots independently of npm and Go folders.
function workspaceResolver(files: Map<string, string>): (path: string) => string {
	const projects = pythonManifestPathsByProject(files.keys())
	const roots = new Map<string, string>()
	return (path) => {
		if (!path.endsWith(".py")) {
			return workspaceForFile(files, path)
		}
		// Resolve sibling calls once for the same directory.
		return roots.getOrInsertComputed(posix.dirname(path), () => {
			const declaration = findPythonManifestPaths(path, projects)[0]
			return declaration ? pythonProjectDirectory(declaration) : workspaceForFile(files, path)
		})
	}
}

function recordIncompleteCalls(
	{ files, packageUsage, dependencies }: BindPackageCallSitesOptions,
	workspace: (path: string) => string,
	requiredModulePaths: Map<string, string[]>,
): void {
	for (const { ecosystem, packageName: importedName, filePath } of packageUsage.incompletePackages) {
		if (files.has(filePath) && !SEPARATELY_BOUND_ECOSYSTEMS.includes(ecosystem)) {
			const workspaceDirectory = workspace(filePath)
			const packageName = toDeclaredName(ecosystem, importedName, requiredModulePaths.get(workspaceDirectory))
			// Mark only the matching ecosystem's evidence as incomplete. Neither a distribution nor a crate is hoisted.
			if (ecosystem === "pypi" || ecosystem === "cargo") {
				markDependencyIncomplete(dependencies, { ecosystem, workspace: workspaceDirectory, packageName })
			} else {
				// Retain the existing parent lookup for hoisted dependencies.
				markPackageIncomplete(dependencies, workspaceDirectory, packageName)
			}
		}
	}
}

// the module paths that each go.mod requires, indirect requirements included.
// a nested module can hold an import that its parent's path also fits
function toRequiredModulePaths(packageManifests: SourceReaderPackageManifest[]): Map<string, string[]> {
	const requiredModulePaths = new Map<string, string[]>()
	for (const packageManifest of packageManifests) {
		// key each go.mod by its folder
		if (packageManifest.manifestKind === "goMod") {
			const modulePaths = packageManifest.requires.map(({ packageName }) => packageName)
			requiredModulePaths.set(posix.dirname(packageManifest.path), modulePaths)
		}
	}
	return requiredModulePaths
}

// a Go file imports a package by its whole path. go.mod declares the module that holds the package
function toDeclaredName(ecosystem: PackageEcosystem, importedName: string, modulePaths: string[] = []): string {
	if (ecosystem === "pypi") {
		return distributionForImport(importedName)
	}
	return ecosystem === "go" ? (findGoModule(importedName, modulePaths) ?? importedName) : importedName
}

function canContainPackageCalls(path: string): boolean {
	return /\.py$/i.test(path) || isGoPath(path) || isRustPath(path) || isScriptPath(path)
}

// checks whether a file can import an npm package. a declaration file imports nothing that runs
function isScriptPath(filePath: string): boolean {
	return /\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(filePath) && !/\.d\.[cm]?ts$/.test(filePath)
}

// marks the call coverage of a workspace's dependency as incomplete, if the workspace has the dependency
function markDependencyIncomplete(
	dependencies: Map<string, PackageDependency>,
	workspacePackage: Parameters<typeof toWorkspacePackageKey>[0],
): void {
	const dependency = dependencies.get(toWorkspacePackageKey(workspacePackage))
	if (dependency) {
		dependency.isPackageCallCoverageIncomplete = true
	}
}

// An undeclared import might resolve to a hoisted package. Keep the call out of the parent's evidence.
function markPackageIncomplete(dependencies: Map<string, PackageDependency>, workspace: string, name: string): void {
	for (let directory = workspace; ; directory = posix.dirname(directory)) {
		// look for the dependency in each parent
		const dependency = dependencies.get(directory.concat(":", name))
		if (dependency) {
			// mark its call sites incomplete
			dependency.isPackageCallCoverageIncomplete = true
			return
		}
		// stop at the workspace root
		if (directory === ".") {
			return
		}
	}
}

function attachCall(dependency: PackageDependency, site: SourceReaderPackageCallSite, packageName: string): void {
	if (site.ecosystem === "pypi") {
		addCall(dependency, site)
		return
	}
	const subpath = site.subpath ?? (site.packageName.slice(packageName.length + 1) || undefined)
	addCall(dependency, { ...site, subpath })
}

function addCall(
	dependency: PackageDependency,
	{ subpath, filePath, symbolName, line, api, simpleFetch, callsOnLine }: SourceReaderPackageCallSite,
): void {
	// Keep independently verified sites even when a comparison on this line is ambiguous.
	dependency.packageCallSites.push({ subpath, filePath, symbolName, line, api, simpleFetch })
	const sample = dependency.review?.packageReplacementBenchmark
	// a benchmark's line number cannot tell apart the calls that share one line
	if (
		sample?.benchmarkCallSiteFilePath === filePath &&
		sample.benchmarkCallSiteLineNumber === line &&
		callsOnLine !== 1
	) {
		// flag the benchmark site
		dependency.isBenchmarkCallSiteAmbiguous = true
	}
}
