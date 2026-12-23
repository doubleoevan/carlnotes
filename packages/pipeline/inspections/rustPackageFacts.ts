// what a read shows of each Cargo package: its root files, the crates that its files name and what stayed unknown
import { posix } from "node:path"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { isCargoManifest, isRustPath, workspaceForFile } from "./packageManifestPaths"

// what the checks know of one Cargo package from its manifest and the map of its files
export type RustPackageFacts = {
	// the selected files that the package's targets start from
	rootPaths: string[]
	// whether code outside the selection can use the package's public items
	isImportableOutsideSelection: boolean
	// whether the map holds every selected Rust file of the package and every import of those files resolved
	isFullyRead: boolean
	// whether a file of the package imports a name that resolved to nothing, such as a crate that no declaration names
	hasUnresolvedImport: boolean
	// whether a file of the package names a crate that no declaration accounts for or includes build script output
	hasUnknownPackageUse: boolean
	// the code names of the declared crates that the package's files name
	usedCodeNames: Set<string>
}

export type RustPackageMaps = {
	// each Cargo package's facts by the package's folder
	rustPackagesByFolder: Map<string, RustPackageFacts>
	// the package folder of each mapped Rust file
	packageFoldersByRustPath: Map<string, string>
}

// a root file of a program by Cargo's convention: src/main.rs, a file of src/bin or a main.rs in a folder of src/bin.
// ponytail: a program whose manifest names another root file is not seen, so the private libraries beside it report
// no unused export. read the kind of each root from the source reader if those leads matter
const RUST_PROGRAM_ROOT_PATTERN = /(?:^|\/)src\/(?:main|bin\/[^/]+|bin\/[^/]+\/main)\.rs$/

/**
 * Checks whether the map can show what a package leaves unused. The package needs a root, and the map needs the
 * package's every file with every import resolved.
 */
export function isTraceableRustPackage(rustPackage: RustPackageFacts | undefined): rustPackage is RustPackageFacts {
	return !!rustPackage?.isFullyRead && rustPackage.rootPaths.length > 0
}

/**
 * Returns each Cargo package's facts by the package's folder and the package folder of each mapped Rust file.
 * A Rust file belongs to the package of the nearest Cargo.toml above it. A file whose nearest manifest names no
 * package, or did not parse, belongs to no package.
 */
export function readRustPackageFacts(
	{ map: repositoryMap, packageManifests }: Pick<InspectionSourceRead, "map" | "packageManifests">,
	filePaths: Iterable<string>,
): RustPackageMaps {
	// if the selection holds a program, no code outside it can import a library that stays off every registry
	const cargoManifests = packageManifests.filter((packageManifest) => packageManifest.manifestKind === "cargo")
	const hasProgramRoot = cargoManifests.some((cargoManifest) =>
		cargoManifest.rootPaths.some((rootPath) => RUST_PROGRAM_ROOT_PATTERN.test(rootPath)),
	)

	// start each package from its manifest with every selected Rust file still to find in the map
	const rustPackagesByFolder = new Map<string, RustPackageFacts>()
	const unmappedFileCounts = new Map<string, number>()
	for (const cargoManifest of cargoManifests.filter(({ packageName }) => packageName)) {
		const packageFolder = posix.dirname(cargoManifest.path)
		unmappedFileCounts.set(packageFolder, cargoManifest.sourceFileCount)
		rustPackagesByFolder.set(packageFolder, {
			rootPaths: cargoManifest.rootPaths,
			isImportableOutsideSelection: cargoManifest.hasLibrary && (cargoManifest.isPublishable || !hasProgramRoot),
			isFullyRead: true,
			hasUnresolvedImport: false,
			hasUnknownPackageUse: false,
			usedCodeNames: new Set(),
		})
	}

	// find each mapped Rust file's package among the manifests of the paths and of the whole read.
	// the paths can hold a manifest that did not parse, and the read holds the manifests that the paths leave out
	const cargoManifestPaths = cargoManifests.map((cargoManifest) => cargoManifest.path)
	const manifestPaths = new Set([...[...filePaths].filter(isCargoManifest), ...cargoManifestPaths])
	const packageFoldersByRustPath = new Map<string, string>()
	for (const mapFile of repositoryMap.files.filter(({ path }) => isRustPath(path))) {
		// skip a file whose nearest manifest names no package
		const packageFolder = workspaceForFile(manifestPaths, mapFile.path)
		const rustPackage = rustPackagesByFolder.get(packageFolder)
		if (!rustPackage) {
			continue
		}

		// add what the file shows to its package
		packageFoldersByRustPath.set(mapFile.path, packageFolder)
		unmappedFileCounts.set(packageFolder, (unmappedFileCounts.get(packageFolder) ?? 0) - 1)
		rustPackage.hasUnresolvedImport ||= mapFile.unresolved.length > 0
		rustPackage.hasUnknownPackageUse ||= !!mapFile.hasUnknownPackageUse
		for (const codeName of mapFile.resolvedPackages ?? []) {
			rustPackage.usedCodeNames.add(codeName)
		}
	}

	// a package with an unresolved import or a selected file outside the map is read in part: the file is unread or
	// not visible
	for (const [packageFolder, rustPackage] of rustPackagesByFolder) {
		rustPackage.isFullyRead = !rustPackage.hasUnresolvedImport && unmappedFileCounts.get(packageFolder) === 0
	}
	return { rustPackagesByFolder, packageFoldersByRustPath }
}
