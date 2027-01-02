// a folder of a repository with the folders above it. every path starts at the repository root, which is "."
import { posix } from "node:path"

type FilePaths = ReadonlySet<string> | ReadonlyMap<string, string>
type PathCheck = (filePath: string) => boolean

// the wanted file of each folder, listed once for each set of paths and each check. a set keeps its files after its
// first lookup
const filesByFolder = new WeakMap<object, Map<PathCheck, Map<string, string>>>()

/**
 * Lists a folder and each folder above it, the folder itself first and the repository root last.
 */
export function listFolderChain(folder: string): string[] {
	const folderChain = [folder]
	while (folder !== ".") {
		folder = posix.dirname(folder)
		folderChain.push(folder)
	}
	return folderChain
}

/**
 * Returns the given folders and every folder above one of the folders. The walk up from a folder ends at a last folder.
 */
export function listFoldersAbove(folderPaths: Iterable<string>, isLastFolder?: PathCheck): Set<string> {
	const foldersAbove = new Set<string>()
	for (const startFolder of folderPaths) {
		// stop at a listed folder, because the walk up from this folder is done
		let outerFolder = startFolder
		while (!foldersAbove.has(outerFolder)) {
			foldersAbove.add(outerFolder)

			// go one folder up, unless this folder is a last folder
			if (isLastFolder?.(outerFolder)) {
				break
			}
			outerFolder = posix.dirname(outerFolder)
		}
	}
	return foldersAbove
}

/**
 * Checks whether a file sits in one of the folders or below it.
 */
export function isBelowFolder(filePath: string, folderPaths: ReadonlySet<string>): boolean {
	return (
		folderPaths.size > 0 && listFolderChain(posix.dirname(filePath)).some((folderPath) => folderPaths.has(folderPath))
	)
}

/**
 * Finds the wanted file in a file's own folder or the nearest folder above. The first one by name counts if a folder
 * holds several.
 */
export function findNearestFile(filePath: string, filePaths: FilePaths, isWantedFile: PathCheck): string | undefined {
	// list the files in reverse order, so the first one of a folder is the one that stays
	const filesByCheck = filesByFolder.getOrInsertComputed(filePaths, () => new Map())
	const wantedFileByFolder = filesByCheck.getOrInsertComputed(isWantedFile, () => {
		const wantedPaths = [...filePaths.keys()].filter(isWantedFile).sort().reverse()
		return new Map(wantedPaths.map((wantedPath) => [posix.dirname(wantedPath), wantedPath]))
	})

	// take the nearest folder that holds one
	const nearestFolder = listFolderChain(posix.dirname(filePath)).find((folderPath) =>
		wantedFileByFolder.has(folderPath),
	)
	return nearestFolder === undefined ? undefined : wantedFileByFolder.get(nearestFolder)
}

type ListProjectFoldersOptions = {
	fileFolder: string
	hasManifest: (folder: string) => boolean
	hasLock: (folder: string) => boolean
}

/**
 * Lists the folders of the projects whose packages a file can use, nearest first. A project with no lock, such as a
 * module of an app, shares the packages of each one above it up to the first with a lock. The nearest folder counts
 * alone if none has a lock.
 */
export function listProjectFolders({ fileFolder, hasManifest, hasLock }: ListProjectFoldersOptions): string[] {
	const projectFolders = listFolderChain(fileFolder).filter(hasManifest)
	const lockedFolderIndex = projectFolders.findIndex(hasLock)
	return projectFolders.slice(0, Math.max(lockedFolderIndex, 0) + 1)
}
