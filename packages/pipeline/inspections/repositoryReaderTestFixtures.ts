// the repository fixtures the inspection tests share: a public repository's metadata as a reader returns it, and a
// workspace member's files that sum to a size
import type { RepositoryMetadata, RepositoryTreeEntry } from "./repositoryReader"

// a public repository, as the reader returns it
export const SHOP_REPOSITORY: RepositoryMetadata = {
	githubOwner: "acme",
	githubName: "shop",
	githubRepositoryId: 42,
	defaultBranch: "main",
	visibility: "public",
	isArchived: false,
	homepage: null,
	description: "A shop",
}

/**
 * Returns a workspace member's empty package.json and its source files that sum to its bytes, each at most 200,000
 * bytes, the most an inspectable file holds.
 */
export function toFolderFiles(folderPath: string, folderBytes: number): RepositoryTreeEntry[] {
	const fileCount = Math.ceil(folderBytes / 200_000)
	const sourceFiles = Array.from({ length: fileCount }, (_, fileIndex) => ({
		path: `${folderPath}/file${fileIndex}.ts`,
		size: Math.min(200_000, folderBytes - fileIndex * 200_000),
	}))
	return [{ path: `${folderPath}/package.json`, size: 0 }, ...sourceFiles]
}
