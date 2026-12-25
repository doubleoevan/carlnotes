// the selection rules that read a .NET repository's path by the files beside it. a bin folder holds build output only
// beside a project file, and other code uses the classes of a designer file only if its data model or page is there
import { posix } from "node:path"
import { isBelowFolder } from "./folderChain"
import { isDesignerFile } from "./inspectionFileRules"
import type { RepositoryTreeEntry } from "./repositoryReader"

// the folders that a .NET build fills, and the paths of the designer files that other code uses, in lowercase
export type DotnetTreeRules = {
	outputFolders: ReadonlySet<string>
	designerPaths: ReadonlySet<string>
}

// a snapshot's files to inspect, and the designer files that only the links of the inspected code read
export type SplitSnapshot = { snapshotFiles: Map<string, string>; designerFiles: Map<string, string> }

// a data model of LINQ to SQL or of the older Entity Framework, and a typed dataset
const DATA_MODEL_ENDING_PATTERN = /\.(?:dbml|edmx|xsd)$/i
const WEB_FORMS_PATH_PATTERN = /\.(?:ascx|aspx|master)$/i

/**
 * Finds the build output and the designer files of a repository's .NET projects from its whole tree.
 */
export function toDotnetTreeRules(treeEntries: RepositoryTreeEntry[]): DotnetTreeRules {
	// find the folder of each project
	const filePaths = treeEntries.map((treeEntry) => treeEntry.path)
	const projectFolders = new Set(
		filePaths.filter((filePath) => /\.(?:cs|fs|vb)proj$/i.test(filePath)).map((filePath) => posix.dirname(filePath)),
	)
	return {
		outputFolders: new Set(
			[...projectFolders].flatMap((projectFolder) => [
				posix.join(projectFolder, "bin"),
				posix.join(projectFolder, "obj"),
			]),
		),
		designerPaths: new Set(filePaths.flatMap(toDesignerPaths)),
	}
}

/**
 * Checks whether a file sits in a folder that a .NET build fills.
 */
export function isBuildOutput(filePath: string, { outputFolders }: DotnetTreeRules): boolean {
	return isBelowFolder(filePath, outputFolders)
}

/**
 * Checks whether a file is the designer file of a data model or a page beside it.
 */
export function isLinkedDesignerFile(filePath: string, { designerPaths }: DotnetTreeRules): boolean {
	return isDesignerFile(filePath) && designerPaths.has(filePath.toLowerCase())
}

/**
 * Takes the designer files out of a stored snapshot. No model reads them, no finding names them, and no grade counts
 * them.
 */
export function splitDesignerFiles(storedFiles: ReadonlyMap<string, string>): SplitSnapshot {
	const filesByPurpose = Map.groupBy(storedFiles, ([filePath]) => (isDesignerFile(filePath) ? "links" : "inspection"))
	return {
		snapshotFiles: new Map(filesByPurpose.get("inspection")),
		designerFiles: new Map(filesByPurpose.get("links")),
	}
}

// the designer file of a data model replaces the model's ending, and the one of a page adds to the page's name
function toDesignerPaths(filePath: string): string[] {
	if (DATA_MODEL_ENDING_PATTERN.test(filePath)) {
		return [filePath.replace(DATA_MODEL_ENDING_PATTERN, ".designer.cs").toLowerCase()]
	}
	return WEB_FORMS_PATH_PATTERN.test(filePath) ? [`${filePath}.designer.cs`.toLowerCase()] : []
}
