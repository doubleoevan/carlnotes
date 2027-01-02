// Resolve declarations within the nearest workspace of the same ecosystem.
import { posix } from "node:path"
import { findDotnetProjectPath, isDotnetBuildFile, isDotnetProject, listDotnetCandidates } from "./dotnetManifestPaths"
import { findNearestFile, listFolderChain, listFoldersAbove, listProjectFolders } from "./folderChain"
import { isGoPath } from "./goModules"
import { isCsharpPath, isPhpPath, sharedExclusion, toFileSizeLimitBytes } from "./inspectionFileRules"
import { hasNpmLockfile, isNpmPackageFile } from "./npmManifests"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { isGemManifest, isRubySourcePath, listGemManifestPaths } from "./rubyFilePaths"
import { swiftProjectPattern } from "./swiftPaths"

// pom.xml names the build file of a Maven module or a Gradle project, whose own file is one of three. a .NET project
// file has the name of its project. Gemfile names each file that declares gems, a gemspec among them
type PackageManifestName =
	| "package.json"
	| "go.mod"
	| "pyproject.toml"
	| "Cargo.toml"
	| "pom.xml"
	| "composer.json"
	| "*.csproj"
	| "Gemfile"
	| "Package.swift"

export const pythonLockfileNames = ["uv.lock", "poetry.lock", "Pipfile.lock"]

// The files that name a Rust toolchain. rustup reads the first one if a folder holds both.
export const rustToolchainFileNames = ["rust-toolchain", "rust-toolchain.toml"]

// the build files that declare the packages of a Maven module or a Gradle project, Maven's first
const JVM_MANIFEST_NAMES = ["pom.xml", "build.gradle", "build.gradle.kts"]
// a folder gives these files to every Maven module and Gradle project below it. they are a parent or root build file,
// the settings file, the Gradle properties and the version catalog
const JVM_INHERITED_FILE_PATHS = [
	...JVM_MANIFEST_NAMES,
	"settings.gradle",
	"settings.gradle.kts",
	"gradle.properties",
	"gradle/libs.versions.toml",
]
// the lock, the properties and the catalog, which name a build's versions beside its build script
const GRADLE_METADATA_PATTERN = /(?:^|\/)(?:gradle\.lockfile|gradle\.properties|gradle\/libs\.versions\.toml)$/

// Keep conventional constraints available for -c includes without treating them as direct dependencies.
export function isPythonConstraints(path: string): boolean {
	return /(?:^|\/)constraints(?:[-_.][^/]+)?\.(?:txt|in)$/.test(path)
}

export function isPythonManifest(path: string): boolean {
	return (
		!isPythonConstraints(path) &&
		/(?:^|\/)(?:pyproject\.toml|Pipfile|requirements(?:[-_.][^/]+)?\.(?:txt|in)|requirements\/[^/]+\.(?:txt|in))$/.test(
			path,
		)
	)
}

// Retain constraint files as evidence even when they declare no direct dependency.
export function isPythonDeclarationFile(path: string): boolean {
	return isPythonConstraints(path) || isPythonManifest(path)
}

export function isPythonPackageFile(path: string): boolean {
	return isPythonDeclarationFile(path) || pythonLockfileNames.includes(posix.basename(path))
}

/**
 * Checks whether a path names Java or Kotlin source, a Kotlin script among it.
 */
export function isJvmPath(filePath: string): boolean {
	return /\.(?:java|kts?)$/.test(filePath)
}

/**
 * Checks whether a path names a build file, a settings file or a script plugin of Gradle, in either DSL.
 */
export function isGradleScript(filePath: string): boolean {
	return /\.gradle(?:\.kts)?$/.test(filePath)
}

/**
 * Checks whether a path names the Java or Kotlin source that a build file governs. A Gradle script is a build file.
 */
export function isJvmSourcePath(filePath: string): boolean {
	return isJvmPath(filePath) && !isGradleScript(filePath)
}

/**
 * Checks whether a path names the build file that declares the packages of a Maven module or a Gradle project.
 */
export function isJvmManifest(path: string): boolean {
	return JVM_MANIFEST_NAMES.includes(posix.basename(path))
}

/**
 * Checks whether a path names a Maven or Gradle file that Tech Stack reads.
 */
export function isJvmBuildFile(path: string): boolean {
	return isJvmManifest(path) || /(?:^|\/)settings\.gradle(?:\.kts)?$/.test(path) || GRADLE_METADATA_PATTERN.test(path)
}

/**
 * Checks whether a path names the wrapper script that runs a repository's own Maven or Gradle version.
 */
export function isBuildWrapper(path: string): boolean {
	return /(?:^|\/)(?:mvnw|gradlew)$/.test(path)
}

/**
 * Returns the folder of the build that a Gradle lock, properties file or version catalog belongs to, or undefined.
 */
export function gradleMetadataFolder(path: string): string | undefined {
	if (!GRADLE_METADATA_PATTERN.test(path)) {
		return undefined
	}
	// the catalog sits in the gradle folder of its build
	const folder = posix.dirname(path)
	return posix.basename(path) === "libs.versions.toml" ? posix.dirname(folder) : folder
}

/** Associate requirements in a requirements directory with the containing project. */
export function pythonProjectDirectory(path: string): string {
	const folder = posix.dirname(path)
	return posix.basename(folder) === "requirements" && /\.(?:txt|in)$/.test(path) ? posix.dirname(folder) : folder
}

/** Index all declarations once so each source file visits only its ancestors. */
export function pythonManifestPathsByProject(paths: Iterable<string>): Map<string, string[]> {
	return Map.groupBy([...paths].filter(isPythonManifest), pythonProjectDirectory)
}

/**
 * Returns the declarations of the closest Python project that contains this file.
 */
export function findPythonManifestPaths(path: string, projects: ReadonlyMap<string, string[]>): string[] {
	if (!/\.py$/i.test(path)) {
		return []
	}
	// Never borrow from siblings or walk past an unreadable manifest.
	for (const folder of listFolderChain(posix.dirname(path))) {
		const declarations = projects.get(folder)
		if (declarations) {
			return declarations
		}
	}
	return []
}

/**
 * Checks whether a path names a manifest that Tech Stack reads packages from.
 */
export function isPackageManifestPath(path: string): boolean {
	// a language with several manifests or with free names for them has a check of its own
	return (
		isPythonManifest(path) ||
		isJvmManifest(path) ||
		isDotnetProject(path) ||
		swiftProjectPattern.test(path) ||
		/(?:^|\/)Podfile$/.test(path) ||
		// Retain Ruby and conventional package names.
		isGemManifest(path) ||
		/(?:^|\/)(?:package\.json|go\.mod|Cargo\.toml|composer\.json)$/.test(path)
	)
}

/**
 * Checks whether a path names a Cargo manifest.
 */
export function isCargoManifest(path: string): boolean {
	return /(?:^|\/)Cargo\.toml$/.test(path)
}

/**
 * Checks whether a path names a Rust source file.
 */
export function isRustPath(path: string): boolean {
	return /\.rs$/i.test(path)
}

/**
 * Checks whether a path names a Composer manifest.
 */
export function isComposerManifest(filePath: string): boolean {
	return /(?:^|\/)composer\.json$/.test(filePath)
}

/**
 * Checks whether a path names a manifest that governs the source files of the folders below it, even if a folder
 * between them is a workspace member. A root package.json or go.mod governs no member.
 */
export function isInheritedManifest(filePath: string): boolean {
	return (
		swiftProjectPattern.test(filePath) ||
		/(?:^|\/)Podfile$/.test(filePath) ||
		[isPythonManifest, isCargoManifest, isJvmBuildFile, isComposerManifest, isDotnetBuildFile, isGemManifest].some(
			(isManifest) => isManifest(filePath),
		)
	)
}

/**
 * Returns the manifest of a source file's language, or undefined for a language that Tech Stack does not read.
 */
export function toPackageManifestName(filePath: string): PackageManifestName | undefined {
	if (filePath.endsWith(".swift")) {
		return "Package.swift"
	}

	if (/\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(filePath)) {
		return "package.json"
	}
	// Apply the Python project search to source modules.
	if (/\.py$/i.test(filePath)) {
		return "pyproject.toml"
	}
	if (isRustPath(filePath)) {
		return "Cargo.toml"
	}
	// Read a Gradle script as a build file and never as the source that a build file governs.
	if (isJvmSourcePath(filePath)) {
		return "pom.xml"
	}
	// Return the manifest of each remaining language.
	if (isPhpPath(filePath)) {
		return "composer.json"
	}
	if (isCsharpPath(filePath)) {
		return "*.csproj"
	}
	// Return the Gemfile for Ruby code. A gemspec, a template and the code below fastlane have none.
	if (isRubySourcePath(filePath)) {
		return "Gemfile"
	}
	return isGoPath(filePath) ? "go.mod" : undefined
}

/**
 * Finds the manifest that a source file belongs to in the file's own folder or the nearest folder above.
 */
export function findPackageManifestPath(
	filePath: string,
	manifestPaths: ReadonlySet<string>,
	projects = pythonManifestPathsByProject(manifestPaths),
): string | undefined {
	if (/\.py$/i.test(filePath)) {
		return findPythonManifestPaths(filePath, projects)[0]
	}

	// leave out a file whose language has no manifest
	const manifestName = toPackageManifestName(filePath)
	if (!manifestName) {
		return undefined
	}

	// a .NET project file and a gemspec have a name of their own
	if (manifestName === "Package.swift") {
		return listSwiftProjects([filePath], manifestPaths)[0]
	}
	if (manifestName === "*.csproj") {
		return findDotnetProjectPath(filePath, manifestPaths)
	}
	// Recognize Ruby package declarations.
	if (manifestName === "Gemfile") {
		return findNearestFile(filePath, manifestPaths, isGemManifest)
	}

	// use the nearest folder with a manifest of the file's language if any folder has that manifest
	const workspaceFolder = workspaceForFile(manifestPaths, filePath)
	const manifestNames = manifestName === "pom.xml" ? JVM_MANIFEST_NAMES : [manifestName]
	return manifestNames
		.map((languageManifestName) => posix.join(workspaceFolder, languageManifestName))
		.find((manifestPath) => manifestPaths.has(manifestPath))
}

/**
 * Finds the folder of the nearest manifest for a Go, Rust, Java, Kotlin, PHP, C# or npm file. An invalid manifest is a
 * boundary too.
 */
export function workspaceForFile(files: ReadonlySet<string> | ReadonlyMap<string, string>, path: string): string {
	if (isCsharpPath(path)) {
		return posix.dirname(findDotnetProjectPath(path, files) ?? ".")
	}

	// take the manifest names of the file's language. a Maven or a Gradle build file governs a Java or Kotlin file
	const manifestNames = isJvmPath(path) ? JVM_MANIFEST_NAMES : [toSingleManifestName(path)]

	// find the nearest folder that holds one of them
	const holdsManifest = (folder: string): boolean =>
		manifestNames.some((manifestName) => files.has(posix.join(folder, manifestName)))
	return listFolderChain(posix.dirname(path)).find(holdsManifest) ?? "."
}

// the manifest of a file whose language has one manifest name
function toSingleManifestName(filePath: string): PackageManifestName {
	if (isGoPath(filePath)) {
		return "go.mod"
	}
	if (isRustPath(filePath)) {
		return "Cargo.toml"
	}

	// give a file of any other language to an npm workspace
	return isPhpPath(filePath) ? "composer.json" : "package.json"
}

// a Cargo member inherits from its workspace root, which can be the Cargo.toml of any folder above the member
function listCargoRootCandidates(selectedPaths: string[]): string[] {
	const rustFolders = selectedPaths.filter(isRustPath).map((selectedPath) => posix.dirname(selectedPath))
	return [...listFoldersAbove(rustFolders)].map((outerFolder) => posix.join(outerFolder, "Cargo.toml"))
}

// lists the package.json files that the picked scripts need: each package.json up to the npm project's lockfile, and
// the root package.json, which can name the runtime
function listNpmCandidates(selectedPaths: string[], treeEntries: RepositoryTreeEntry[]): string[] {
	const scriptPaths = selectedPaths.filter((selectedPath) => toPackageManifestName(selectedPath) === "package.json")
	if (!scriptPaths.length) {
		return []
	}

	// list each folder of the scripts' npm projects once. the folder with the lockfile is the last one
	const npmPackageFilePaths = new Set(treeEntries.map((treeEntry) => treeEntry.path).filter(isNpmPackageFile))
	const scriptFolders = scriptPaths.map((scriptPath) => posix.dirname(scriptPath))
	const projectFolders = listFoldersAbove(scriptFolders, (folderPath) =>
		hasNpmLockfile(npmPackageFilePaths, folderPath),
	)
	return [...new Set([".", ...projectFolders])].map((folderPath) => posix.join(folderPath, "package.json"))
}

/**
 * Lists the composer.json files whose packages the PHP files of a folder can use, nearest first. A nested composer.json
 * with no lock, such as a Laravel module's, shares the packages of each one above it up to the first with a lock.
 */
export function listComposerManifestPaths(
	fileFolder: string,
	filePaths: ReadonlySet<string> | ReadonlyMap<string, string>,
): string[] {
	const projectFolders = listProjectFolders({
		fileFolder,
		hasManifest: (projectFolder) => filePaths.has(posix.join(projectFolder, "composer.json")),
		hasLock: (projectFolder) => filePaths.has(posix.join(projectFolder, "composer.lock")),
	})
	return projectFolders.map((projectFolder) => posix.join(projectFolder, "composer.json"))
}

// a PHP file reads the composer.json files of its project, which can sit above a picked folder
function listComposerCandidates(selectedPaths: string[], treeEntries: RepositoryTreeEntry[]): string[] {
	const phpFolders = new Set(selectedPaths.filter(isPhpPath).map((selectedPath) => posix.dirname(selectedPath)))
	const composerPaths = new Set(
		treeEntries
			.map((treeEntry) => treeEntry.path)
			.filter((filePath) => /(?:^|\/)composer\.(?:json|lock)$/.test(filePath)),
	)
	return [...phpFolders].flatMap((phpFolder) => listComposerManifestPaths(phpFolder, composerPaths))
}

/**
 * Returns the manifests that the selected files need from the folders above, so a picked folder keeps its inherited
 * packages. A Rust file needs each `Cargo.toml` above it, because each `Cargo.toml` can be the workspace root. A script
 * needs each `package.json` up to the nearest lockfile.
 */
export function findRootManifestPaths(selectedPaths: string[], treeEntries: RepositoryTreeEntry[]): string[] {
	// Keep unread manifests as ownership boundaries without fetching excluded paths.
	const entries = new Map(
		treeEntries
			.filter(({ path }) => isPackageManifestPath(path) || isJvmBuildFile(path) || isDotnetBuildFile(path))
			.map((treeEntry) => [treeEntry.path, treeEntry]),
	)
	const manifestPaths = new Set(entries.keys())
	const rootManifestPaths = new Set([
		...listSwiftProjects(selectedPaths, manifestPaths),
		...listCargoRootCandidates(selectedPaths),
		...listNpmCandidates(selectedPaths, treeEntries),
		...listComposerCandidates(selectedPaths, treeEntries),
		...listDotnetCandidates(selectedPaths, manifestPaths),
		...listGemManifestPaths(
			selectedPaths,
			treeEntries.map((treeEntry) => treeEntry.path),
		),
	])
	const projects = pythonManifestPathsByProject(manifestPaths)
	const rootDeclarations = projects.get(".")
	let hasRootPython = false

	// add the root's manifest for a Python or Go file only if the manifest governs the file
	for (const selectedPath of selectedPaths) {
		const manifestName = toPackageManifestName(selectedPath)

		// remember whether a file uses the root's Python declarations, which are added after the loop
		if (manifestName === "pyproject.toml") {
			hasRootPython ||= !!rootDeclarations && findPythonManifestPaths(selectedPath, projects) === rootDeclarations
		}

		// add the root go.mod for a file without a nested go.mod above it
		if (manifestName === "go.mod" && findPackageManifestPath(selectedPath, manifestPaths, projects) === manifestName) {
			rootManifestPaths.add(manifestName)
		}
	}

	// a Maven parent and a Gradle root build govern the modules and projects below their folders
	for (const inheritedPath of findJvmInheritedPaths(selectedPaths, manifestPaths)) {
		rootManifestPaths.add(inheritedPath)
	}

	// Include the root declarations once even when many modules share the same project.
	if (hasRootPython) {
		for (const path of rootDeclarations ?? []) {
			rootManifestPaths.add(path)
		}
	}
	// keep the root manifests that the tree holds at a size that an Inspection reads
	return [...rootManifestPaths].filter((name) => {
		const entry = entries.get(name)
		return entry && entry.size <= toFileSizeLimitBytes(entry.path) && !sharedExclusion(entry)
	})
}

// list the Maven and Gradle files that the tree holds in the folder of each selected Java or Kotlin file and in every
// folder above it
function findJvmInheritedPaths(selectedPaths: string[], buildFilePaths: ReadonlySet<string>): string[] {
	// collect each source folder and the folders above it once
	const jvmFolders = new Set<string>()
	for (const selectedPath of selectedPaths.filter((path) => toPackageManifestName(path) === "pom.xml")) {
		for (const folder of listFolderChain(posix.dirname(selectedPath))) {
			// an earlier file added this folder and every folder above it
			if (jvmFolders.has(folder)) {
				break
			}
			jvmFolders.add(folder)
		}
	}

	// keep the files that the tree holds
	return [...jvmFolders].flatMap((jvmFolder) =>
		JVM_INHERITED_FILE_PATHS.map((inheritedFilePath) => posix.join(jvmFolder, inheritedFilePath)).filter(
			(inheritedPath) => buildFilePaths.has(inheritedPath),
		),
	)
}

// Index each project once. Xcode keeps the project file one level below its source root.
const swiftProjects = new WeakMap<object, Map<string, string[]>>()
function listSwiftProjects(paths: string[], manifests: ReadonlySet<string> | ReadonlyMap<string, string>): string[] {
	const folders = new Set(
		paths.filter((path) => path.endsWith(".swift")).flatMap((path) => listFolderChain(posix.dirname(path))),
	)
	if (!folders.size) {
		return []
	}
	// Reuse the same index for each source file during measurement.
	const byFolder = swiftProjects.getOrInsertComputed(manifests, () => {
		const result = new Map<string, string[]>()
		for (const path of manifests.keys()) {
			if (!swiftProjectPattern.test(path) && !/(?:^|\/)Podfile$/.test(path)) {
				continue
			}
			// Group project files by the enclosing workspace.
			const folder = posix.dirname(path).replace(/(?:^|\/)[^/]+\.xcodeproj$/, "") || "."
			result.getOrInsertComputed(folder, () => []).push(path)
		}
		return result
	})
	return [...folders].flatMap((folder) => byFolder.get(folder) ?? [])
}
