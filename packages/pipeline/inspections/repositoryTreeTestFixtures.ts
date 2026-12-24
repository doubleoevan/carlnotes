// the repository trees of the selection tests, and their measure as the preview and the creation check take it
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { measureRepository, type RepositoryMeasure } from "./measureRepository"
import type { RepositoryReader, RepositoryTreeEntry } from "./repositoryReader"

/**
 * Returns the tree entries of files with one small size.
 */
export function toTestTreeEntries(filePaths: string[]): RepositoryTreeEntry[] {
	return filePaths.map((filePath) => ({ path: filePath, size: 10 }))
}

/**
 * Measures a tree for one kind. The files have no text.
 */
export function measureTestTree(
	inspectionKind: InspectionKind,
	filePaths: string[],
	modulePaths: string[] | null = null,
): Promise<RepositoryMeasure> {
	const treeReader = {
		listTree: async () => toTestTreeEntries(filePaths),
		readFiles: async () => new Map<string, string>(),
	} as unknown as RepositoryReader
	const testRepository = { githubOwner: "acme", githubName: "orders" }
	return measureRepository({
		reader: treeReader,
		inspectionKind,
		repository: testRepository,
		commitSha: "abc",
		modulePaths,
	})
}
