// bind each call that the source reader found to the dependency that its nearest package manifest declares
import { posix } from "node:path"
import type { PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageCallSite, SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReader"
import { findGoModule, isGoPath } from "./goModules"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import type { PackageDependency } from "./packageDependencies"
import { workspaceForFile } from "./packageManifestPaths"

// the parts of a read that show which packages a file uses and which packages the file's manifest declares
export type PackageUsage = Pick<
	InspectionSourceRead,
	"packageCallSites" | "incompletePackages" | "unreadPaths" | "packageManifests"
>

type BindPackageCallSitesOptions = {
	files: Map<string, string>
	packageUsage: PackageUsage
	// each workspace's dependencies. bindPackageCallSites fills the call sites of each dependency
	dependencies: Map<string, PackageDependency>
	onUnreadableFile?: (path: string) => void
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
	// attach each call to its dependency if the file's own workspace declares the package
	const requiredModulePaths = toRequiredModulePaths(packageUsage.packageManifests)
	for (const packageCallSite of packageUsage.packageCallSites) {
		const { ecosystem, packageName: importedName, filePath } = packageCallSite
		if (!files.has(filePath)) {
			continue
		}
		// look the package up where the file's workspace declares it
		const workspaceDirectory = workspaceForFile(files, filePath)
		const packageName = toDeclaredName(ecosystem, importedName, requiredModulePaths.get(workspaceDirectory))
		const dependency = dependencies.get(`${workspaceDirectory}:${packageName}`)
		if (dependency) {
			const subpath = packageCallSite.subpath ?? (importedName.slice(packageName.length + 1) || undefined)
			addCall(dependency, { ...packageCallSite, subpath })
		} else if (packageName === "node-fetch") {
			// flag an unresolved fetch dependency
			markPackageIncomplete(dependencies, workspaceDirectory, "node-fetch")
		}
	}

	// mark the packages that a file loads in a way that no call site can show
	for (const { ecosystem, packageName: importedName, filePath } of packageUsage.incompletePackages) {
		if (files.has(filePath)) {
			const workspaceDirectory = workspaceForFile(files, filePath)
			const packageName = toDeclaredName(ecosystem, importedName, requiredModulePaths.get(workspaceDirectory))
			markPackageIncomplete(dependencies, workspaceDirectory, packageName)
		}
	}

	// an unread file may use any package of its workspace or a fetch installation hoisted from a parent
	const workspacesWithUnreadableFiles = new Set<string>()
	// collect the workspace of each unread file and mark a hoisted fetch installation as incomplete
	for (const unreadPath of packageUsage.unreadPaths.filter(canContainPackageCalls)) {
		const workspaceDirectory = workspaceForFile(files, unreadPath)
		if (!isGoPath(unreadPath)) {
			markPackageIncomplete(dependencies, workspaceDirectory, "node-fetch")
		}

		// record the workspace of the unread file and report the file
		workspacesWithUnreadableFiles.add(workspaceDirectory)
		onUnreadableFile?.(unreadPath)
	}
	return workspacesWithUnreadableFiles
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
	return ecosystem === "go" ? (findGoModule(importedName, modulePaths) ?? importedName) : importedName
}

function canContainPackageCalls(path: string): boolean {
	return isGoPath(path) || (/\.[cm]?[jt]sx?$/.test(path) && !/\.d\.[cm]?ts$/.test(path))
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
