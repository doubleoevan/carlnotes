// a folder of a repository with the folders above it. every path starts at the repository root, which is "."
import { posix } from "node:path"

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
 * Checks whether a file sits in one of the folders or below it.
 */
export function isBelowFolder(filePath: string, folderPaths: ReadonlySet<string>): boolean {
	return (
		folderPaths.size > 0 && listFolderChain(posix.dirname(filePath)).some((folderPath) => folderPaths.has(folderPath))
	)
}
