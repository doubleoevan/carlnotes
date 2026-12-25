// the repository trees of the selection tests, the paths that a kind selects from one, and their measure as the preview and
// the creation check take it
import { expect } from "bun:test"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import { toInspectableFiles } from "./inspectableFiles"
import { measureRepository, type RepositoryMeasure } from "./measureRepository"
import type { RepositoryReader, RepositoryTreeEntry } from "./repositoryReader"

// every kind but Tech Stack, which reads only source and the files that name packages
export const SOURCE_KINDS = ["performance", "security", "quality"] as const

/**
 * Returns the tree entries of files with one small size.
 */
export function toTestTreeEntries(filePaths: string[]): RepositoryTreeEntry[] {
	return filePaths.map((filePath) => ({ path: filePath, size: 10 }))
}

/**
 * Lists the paths that a kind selects from a tree in the tree's order, for the whole repository.
 */
export function toSelectedPaths(inspectionKind: InspectionKind, treeEntries: RepositoryTreeEntry[]): string[] {
	return toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind }).files.map(
		(selectedFile) => selectedFile.path,
	)
}

/**
 * Checks the paths that every kind selects from a tree.
 */
export function expectSelectedPaths(filePaths: string[], expectedPaths: string[]): void {
	for (const inspectionKind of inspectionKinds) {
		expect(toSelectedPaths(inspectionKind, toTestTreeEntries(filePaths))).toEqual(expectedPaths)
	}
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
