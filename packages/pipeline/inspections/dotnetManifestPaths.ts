// the paths of .NET's projects and build files, the project that a C# file belongs to, and the build files that it reads
import { posix } from "node:path"
import { listFolderChain } from "./folderChain"
import { isCsharpPath } from "./inspectionFileRules"

/**
 * Checks whether a path names a .NET project file.
 */
export function isDotnetProject(path: string): boolean {
	return /\.csproj$/i.test(path)
}

/**
 * Checks whether a path names the package file of a tool that is not NuGet: Paket's file or a Unity project's.
 */
export function isUnreadDotnetManifest(path: string): boolean {
	return /(?:^|\/)(?:paket\.dependencies|Packages\/manifest\.json)$/.test(path)
}

/**
 * Returns the path of the lockfile that NuGet writes beside a .NET project.
 */
export function toDotnetLockPath(projectPath: string): string {
	return posix.join(posix.dirname(projectPath), "packages.lock.json")
}

/**
 * Checks whether a path names a .NET file whose rows the source reader returns: a project, a file that projects import,
 * a packages.config or a solution.
 */
export function isMsbuildFile(path: string): boolean {
	return isDotnetProject(path) || isMsbuildSettings(path) || /(?:\.slnx?|(?:^|\/)packages\.config)$/i.test(path)
}

/**
 * Checks whether a path names a .NET file that Tech Stack reads.
 */
export function isDotnetBuildFile(path: string): boolean {
	return isMsbuildFile(path) || /(?:^|\/)(?:global\.json|nuget\.config|packages\.lock\.json)$/i.test(path)
}

/**
 * Checks whether a path names a file that describes the projects of a .NET repository: a solution, a project, the version
 * of the SDK or the settings that a folder gives to its projects.
 */
export function isDotnetManifest(path: string): boolean {
	return /(?:^|\/)(?:[^/]+\.(?:csproj|slnx?)|global\.json|directory\.[^/]+\.props)$/i.test(path)
}

// the project file of each folder, listed once for each set of paths. a set keeps its projects after its first lookup
const dotnetProjectsByPaths = new WeakMap<object, Map<string, string>>()

/**
 * Finds the .NET project that a file belongs to in the file's own folder or the nearest folder above. The first project
 * file by name counts if a folder holds several.
 */
export function findDotnetProjectPath(
	filePath: string,
	paths: ReadonlySet<string> | ReadonlyMap<string, string>,
): string | undefined {
	// list the projects in reverse order, so the first one of a folder is the one that stays
	const projectsByFolder = dotnetProjectsByPaths.getOrInsertComputed(paths, () => {
		const projectPaths = [...paths.keys()].filter(isDotnetProject).sort().reverse()
		return new Map(projectPaths.map((projectPath) => [posix.dirname(projectPath), projectPath]))
	})

	// take the nearest folder that holds one
	const projectFolder = listFolderChain(posix.dirname(filePath)).find((folder) => projectsByFolder.has(folder))
	return projectFolder === undefined ? undefined : projectsByFolder.get(projectFolder)
}

/**
 * Lists the build files that the selected C# files read. A file reads its project file. The project imports settings
 * from any folder of the repository, and reads its lock, its SDK version, its package sources and its solution from its
 * own folder and the folders above.
 */
export function listDotnetCandidates(selectedPaths: string[], buildFilePaths: ReadonlySet<string>): string[] {
	const csharpFolders = new Set(selectedPaths.filter(isCsharpPath).map((selectedPath) => posix.dirname(selectedPath)))
	if (!csharpFolders.size) {
		return []
	}

	// find the project of each folder, and every folder above
	const projectPaths = new Set(
		[...csharpFolders].map((csharpFolder) => findDotnetProjectPath(posix.join(csharpFolder, "any.cs"), buildFilePaths)),
	)
	const ancestorFolders = new Set([...csharpFolders].flatMap(listFolderChain))

	// keep the files that the projects can read
	return [...buildFilePaths].filter((path) => {
		if (isDotnetProject(path)) {
			return projectPaths.has(path)
		}
		return isDotnetBuildFile(path) && (isMsbuildSettings(path) || ancestorFolders.has(posix.dirname(path)))
	})
}

// a file of settings and packages that .NET projects import by its path
function isMsbuildSettings(path: string): boolean {
	return /\.(?:props|targets|projitems)$/i.test(path)
}
