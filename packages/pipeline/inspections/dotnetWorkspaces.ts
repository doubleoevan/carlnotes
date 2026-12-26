// find where a .NET project is built: the solution that lists it, the commands that check it and the version of the SDK
import { posix } from "node:path"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { z } from "zod"
import { isBelowFolder, listFolderChain } from "./folderChain"
import { isNugetVersion } from "./nugetVersions"
import type { PackageDependency } from "./packageDependencies"

/** The facts of a .NET project that each of its packages repeats. */
export type DotnetWorkspace = Pick<PackageDependency, "buildRootFolder" | "workspaceCheckCommands"> & {
	// the version of the .NET SDK that builds the project, or undefined if no global.json names one
	sdkVersion?: string
}

const globalJsonSchema = z.object({ sdk: z.object({ version: z.string() }) })

/**
 * Creates a reader of the facts of each project. It lists the solutions once and reads each global.json once.
 */
export function createDotnetWorkspaceReader(
	snapshotFiles: ReadonlyMap<string, string>,
	packageManifests: SourceReaderPackageManifest[],
): (projectPath: string) => DotnetWorkspace {
	const solutionPathsByProject = toSolutionPathsByProject(packageManifests)
	const sdkVersionsByPath = new Map<string, string | undefined>()
	return (projectPath) => {
		// a solution above the project comes first. a project in no solution is built by its own file
		const solutionPaths = solutionPathsByProject.get(projectPath) ?? []
		const solutionPath =
			solutionPaths.find((possiblePath) => isBelowFolder(projectPath, new Set([posix.dirname(possiblePath)]))) ??
			solutionPaths[0]
		const buildPath = solutionPath ?? projectPath
		const fileArgument = toFileArgument(posix.basename(buildPath))

		// the nearest global.json names the SDK
		const globalJsonPath = listFolderChain(posix.dirname(projectPath))
			.map((folderPath) => posix.join(folderPath, "global.json"))
			.find((filePath) => snapshotFiles.has(filePath))
		return {
			buildRootFolder: posix.dirname(buildPath),
			workspaceCheckCommands: [`dotnet build${fileArgument}`, ...(solutionPath ? [`dotnet test${fileArgument}`] : [])],
			sdkVersion:
				globalJsonPath &&
				sdkVersionsByPath.getOrInsertComputed(globalJsonPath, () => readSdkVersion(snapshotFiles.get(globalJsonPath))),
		}
	}
}

// list the solutions of each project, the one in the deepest folder first and then by name
function toSolutionPathsByProject(packageManifests: SourceReaderPackageManifest[]): Map<string, string[]> {
	const countFolders = (solutionPath: string): number => listFolderChain(posix.dirname(solutionPath)).length
	const dotnetSolutions = packageManifests
		.filter((packageManifest) => packageManifest.manifestKind === "dotnetSolution")
		.sort(
			(firstSolution, secondSolution) =>
				countFolders(secondSolution.path) - countFolders(firstSolution.path) ||
				(firstSolution.path < secondSolution.path ? -1 : 1),
		)

	// a project can be in several solutions
	const solutionPathsByProject = new Map<string, string[]>()
	for (const { path: solutionPath, projectPaths } of dotnetSolutions) {
		for (const projectPath of projectPaths) {
			solutionPathsByProject.getOrInsertComputed(projectPath, () => []).push(solutionPath)
		}
	}
	return solutionPathsByProject
}

// name the file in a command, because a folder can hold several. a name that a shell reads as more than a name is left
// out
function toFileArgument(fileName: string): string {
	if (/^\w[\w.-]*$/.test(fileName)) {
		return ` ${fileName}`
	}
	return /^\w[\w .()-]*$/.test(fileName) ? ` "${fileName}"` : ""
}

function readSdkVersion(globalJsonText = ""): string | undefined {
	try {
		// the file can hold comments. the version reaches a Fix Prompt, so no other text is accepted
		const { version: sdkVersion } = globalJsonSchema.parse(Bun.JSONC.parse(globalJsonText)).sdk
		return isNugetVersion(sdkVersion) ? sdkVersion : undefined
	} catch {
		return undefined
	}
}
