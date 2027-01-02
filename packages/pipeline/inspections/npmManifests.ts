// what each package.json of a repository declares, and which package.json an npm import takes its package from
import { posix } from "node:path"
import { z } from "zod"
import { listFoldersAbove } from "./folderChain"
import { packageLockfileNames } from "./packageLockfiles"

const npmManifestSchema = z.object({
	name: z.string().optional(),
	carlnotes: z.unknown().optional(),
	dependencies: z.record(z.string(), z.string()).optional(),
	devDependencies: z.record(z.string(), z.string()).optional(),
	peerDependencies: z.record(z.string(), z.string()).optional(),
	optionalDependencies: z.record(z.string(), z.string()).optional(),
	scripts: z.record(z.string(), z.string()).optional(),
	engines: z.record(z.string(), z.string()).optional(),
	packageManager: z.string().optional(),
})
export type NpmManifest = z.infer<typeof npmManifestSchema>

/**
 * Returns the fields of a package.json that an Inspection reads, or undefined if the file can't be read.
 */
export function parseNpmManifest(manifestText: string): NpmManifest | undefined {
	try {
		return npmManifestSchema.safeParse(JSON.parse(manifestText)).data
	} catch {
		return undefined
	}
}

/**
 * Returns the version range of every package that a package.json declares, by the name that the code imports.
 */
export function toDeclaredVersionRanges(npmManifest: NpmManifest): Record<string, string> {
	return {
		...npmManifest.peerDependencies,
		...npmManifest.devDependencies,
		...npmManifest.dependencies,
		...npmManifest.optionalDependencies,
	}
}

/**
 * Checks whether a path names a package.json or an npm lockfile.
 */
export function isNpmPackageFile(filePath: string): boolean {
	return ["package.json", ...packageLockfileNames].includes(posix.basename(filePath))
}

/**
 * Checks whether a folder holds an npm lockfile. The files below such a folder use no package from above the folder.
 */
export function hasNpmLockfile(
	snapshotFiles: ReadonlySet<string> | ReadonlyMap<string, string>,
	folderPath: string,
): boolean {
	return packageLockfileNames.some((lockfileName) => snapshotFiles.has(posix.join(folderPath, lockfileName)))
}

// the packages that a folder's package.json declares, and the folder where the search for another package goes on
type NpmFolder = { packageNames: ReadonlySet<string>; outerFolder: string | undefined }

// a package with the workspace whose package.json declares it
type DeclaredNpmPackage = { workspace: string; packageName: string }

type FindDeclaringWorkspaceOptions = { workspace: string; packageName: string }

export type NpmPackageFinder = {
	// returns the workspace that declares a package for the files of the given workspace
	findDeclaringWorkspace: (options: FindDeclaringWorkspaceOptions) => string | undefined
	// lists every package that a file in one of the given workspaces can import
	listImportablePackages: (workspaces: ReadonlySet<string>) => DeclaredNpmPackage[]
}

/**
 * Returns the searches for the package.json that declares a package. As in Node, the nearest declaration above a file
 * wins. A search ends at an npm lockfile or at an unreadable package.json.
 */
export function createNpmPackageFinder(snapshotFiles: ReadonlyMap<string, string>): NpmPackageFinder {
	// read each folder once, because most searches pass the same folders
	const npmFoldersByPath = new Map<string, NpmFolder>()
	const readNpmFolder = (folderPath: string): NpmFolder =>
		npmFoldersByPath.getOrInsertComputed(folderPath, () => {
			// read an empty manifest for a folder without a package.json
			const npmManifest = parseNpmManifest(snapshotFiles.get(posix.join(folderPath, "package.json")) ?? "{}")
			const isLastFolder = !npmManifest || folderPath === "." || hasNpmLockfile(snapshotFiles, folderPath)
			return {
				packageNames: new Set(Object.keys(toDeclaredVersionRanges(npmManifest ?? {}))),
				outerFolder: isLastFolder ? undefined : posix.dirname(folderPath),
			}
		})

	return {
		findDeclaringWorkspace: ({ workspace, packageName }) => {
			let folderPath: string | undefined = workspace
			while (folderPath && !readNpmFolder(folderPath).packageNames.has(packageName)) {
				folderPath = readNpmFolder(folderPath).outerFolder
			}
			return folderPath
		},
		listImportablePackages: (workspaces) => {
			// group the folders that a search passes by the folder that the search checks next
			const searchedFolders = listFoldersAbove(workspaces, (folderPath) => !readNpmFolder(folderPath).outerFolder)
			const innerFoldersByOuterFolder = Map.groupBy(
				searchedFolders,
				(folderPath) => readNpmFolder(folderPath).outerFolder,
			)

			// a package is importable in its own folder, and in each workspace below that doesn't declare the package itself
			const isImportablePackage = ({ workspace: folderPath, packageName }: DeclaredNpmPackage): boolean =>
				workspaces.has(folderPath) ||
				!!innerFoldersByOuterFolder
					.get(folderPath)
					?.some(
						(innerFolder) =>
							!readNpmFolder(innerFolder).packageNames.has(packageName) &&
							isImportablePackage({ workspace: innerFolder, packageName }),
					)
			return [...searchedFolders].flatMap((workspace) =>
				[...readNpmFolder(workspace).packageNames]
					.map((packageName) => ({ workspace, packageName }))
					.filter(isImportablePackage),
			)
		},
	}
}
