// read the crates that each Cargo.toml declares at the versions that Cargo.lock resolves
import { posix } from "node:path"
import { MANIFEST_PARSE_FAILURE_REASON, type PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import {
	type CargoLock,
	type CargoLockPackage,
	type LockedVersion,
	listLockedDependencies,
	readCargoLock,
	resolveLockedVersion,
} from "./cargoLock"
import { listFolderChain } from "./folderChain"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import type { PackageDependency } from "./packageDependencies"
import { isCargoManifest, rustToolchainFileNames } from "./packageManifestPaths"
import { compareRustVersions, isRustVersionNumber } from "./packageVersions"
import { parseRepositoryToml } from "./parseRepositoryToml"
import { type RustPackageFacts, readRustPackageFacts } from "./rustPackageFacts"

type CargoManifest = Extract<SourceReaderPackageManifest, { manifestKind: "cargo" }>
type CargoRequire = CargoManifest["requires"][number]

type ReadRustDependenciesOptions = {
	files: Map<string, string>
	// the read's manifests, and its map, which shows the declared crates that each package's files name
	sourceRead: Pick<InspectionSourceRead, "map" | "packageManifests">
}

type RustDependencies = { dependencies: PackageDependency[]; packageCoverageGaps: PackageCoverageGap[] }

// a crate name as crates.io accepts it. it starts with a letter, holds ASCII letters, digits, hyphens and underscores,
// and is at most 64 characters long
const CRATE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

// the commands that check a Cargo package. every package has these commands without a declaration
const CARGO_CHECK_COMMANDS = ["cargo check", "cargo test"]

// why a declaration from a source that is not crates.io is never looked up. no reason holds an address
const OTHER_SOURCE_REASONS: Partial<Record<CargoRequire["source"], string>> = {
	git: "This crate comes from a git repository, so crates.io releases don’t apply.",
	registry: "This crate comes from another registry, so crates.io releases don’t apply.",
	unresolved: "Couldn’t read this inherited dependency from the workspace root.",
}
const INVALID_NAME_REASON = "crates.io can’t list a crate with this name."
const PATCHED_CRATE_REASON = "The workspace replaces this crate, so its own releases don’t apply."
const SEVERAL_VERSIONS_REASON =
	"This package uses more than one version of this crate, so its call sites couldn’t be matched to one version."

/**
 * Why a crate has no recommendation: Tech Stack could not verify where the package declares the crate or where the
 * package's code uses the crate.
 */
export const UNVERIFIED_CRATE_REASON = "Couldn’t verify the Rust declaration or call site."

// a declaration and the version that the lock resolves it to
type ResolvedDeclaration = { cargoRequire: CargoRequire; lockedVersion: LockedVersion }

/**
 * Checks whether a name is one that crates.io could list.
 */
export function isCrateName(packageName: string): boolean {
	return CRATE_NAME_PATTERN.test(packageName)
}

/**
 * Reads each package's direct dependencies on crates.io crates. A local crate is left out. A crate from another
 * source, a replaced crate and a declaration with no single locked version each leave a gap.
 */
export function readRustDependencies({ files, sourceRead }: ReadRustDependenciesOptions): RustDependencies {
	// a manifest that a later read lists again replaces its earlier entry
	const cargoManifests = sourceRead.packageManifests.filter(
		(packageManifest) => packageManifest.manifestKind === "cargo",
	)
	const cargoManifestsByPath = new Map(cargoManifests.map((cargoManifest) => [cargoManifest.path, cargoManifest]))
	const { rustPackagesByFolder } = readRustPackageFacts(sourceRead, files.keys())
	const rustDependencies: RustDependencies = { dependencies: [], packageCoverageGaps: [] }

	// the source reader lists no manifest for a Cargo.toml that does not parse
	for (const [filePath, fileText] of files) {
		if (fileText && isCargoManifest(filePath) && !cargoManifestsByPath.has(filePath)) {
			rustDependencies.packageCoverageGaps.push({ filePath, packageCoverageReason: MANIFEST_PARSE_FAILURE_REASON })
		}
	}

	// read each package against the lock and the patches of its workspace root. a virtual root names no package.
	// each lock and each toolchain file is read once for the packages that share the file
	const cargoLocksByPath = new Map<string, CargoLock | undefined>()
	const channelsByToolchainPath = new Map<string, string | undefined>()
	for (const cargoManifest of cargoManifestsByPath.values()) {
		if (!cargoManifest.packageName) {
			continue
		}
		// a package outside a workspace is its own root
		const workspaceManifest = cargoManifestsByPath.get(cargoManifest.workspacePath ?? "") ?? cargoManifest
		const lockPath = posix.join(posix.dirname(workspaceManifest.path), "Cargo.lock")
		addPackageDependencies(rustDependencies, {
			cargoManifest,
			workspaceManifest,
			cargoLock: cargoLocksByPath.getOrInsertComputed(lockPath, () =>
				readCargoLock(files, lockPath, rustDependencies.packageCoverageGaps),
			),
			rustVersion: findRustVersion(files, cargoManifest, channelsByToolchainPath),
			rustPackage: rustPackagesByFolder.get(posix.dirname(cargoManifest.path)),
		})
	}
	return rustDependencies
}

type PackageOptions = {
	cargoManifest: CargoManifest
	// the manifest of the package's workspace root, or the package's own manifest outside a workspace
	workspaceManifest: CargoManifest
	// the lock of the package's workspace, or undefined if no lock could be read
	cargoLock: CargoLock | undefined
	rustVersion: string | undefined
	// what the read's map shows of the package's files
	rustPackage: RustPackageFacts | undefined
}

function addPackageDependencies(rustDependencies: RustDependencies, packageOptions: PackageOptions): void {
	const { cargoManifest, workspaceManifest, cargoLock } = packageOptions
	const patchedPackageNames = new Set([...cargoManifest.patchedPackageNames, ...workspaceManifest.patchedPackageNames])

	// the package's own lock entry lists the crates that it resolves
	const listedPackagesByName = cargoLock && listLockedDependencies(cargoLock, cargoManifest.packageName ?? "")
	for (const [packageName, crateRequires] of Map.groupBy(
		cargoManifest.requires,
		(cargoRequire) => cargoRequire.packageName,
	)) {
		// a crate with a path is local code, no matter what else declares it
		if (crateRequires.some(({ source }) => source === "path")) {
			continue
		}
		const isCratePatched = patchedPackageNames.has(packageName)
		const listedPackages = listedPackagesByName && (listedPackagesByName.get(packageName) ?? [])
		addCrateDependencies(rustDependencies, packageOptions, {
			packageName,
			crateRequires,
			isCratePatched,
			listedPackages,
		})
	}
}

type CrateDeclarations = {
	packageName: string
	// every declaration of the crate in the package's manifest
	crateRequires: CargoRequire[]
	// the package or its workspace root replaces the crate
	isCratePatched: boolean
	// the versions of the crate that the package's own lock entry lists, or undefined if no lock could be read
	listedPackages: CargoLockPackage[] | undefined
}

function addCrateDependencies(
	{ dependencies, packageCoverageGaps }: RustDependencies,
	packageOptions: PackageOptions,
	crateDeclarations: CrateDeclarations,
): void {
	const { packageName, crateRequires, listedPackages } = crateDeclarations
	const addGap = (packageCoverageReason: string): void => {
		packageCoverageGaps.push({ packageName, filePath: packageOptions.cargoManifest.path, packageCoverageReason })
	}
	// leave a gap for a crate that is never looked up
	const skipReason = findSkipReason(crateDeclarations)
	if (skipReason) {
		addGap(skipReason)
		return
	}

	// resolve each declaration by its own requirement, and keep the gap of each one that does not resolve
	const resolvedDeclarations = crateRequires.flatMap((cargoRequire): ResolvedDeclaration[] => {
		const lockedVersionOrReason = resolveLockedVersion(cargoRequire.requirement, listedPackages)
		if (typeof lockedVersionOrReason !== "string") {
			return [{ cargoRequire, lockedVersion: lockedVersionOrReason }]
		}
		addGap(lockedVersionOrReason)
		return []
	})

	// no call site can show which version it uses
	const declarationsByVersion = Map.groupBy(resolvedDeclarations, ({ lockedVersion }) => lockedVersion.version)
	const hasSeveralVersions = declarationsByVersion.size > 1
	if (hasSeveralVersions) {
		addGap(SEVERAL_VERSIONS_REASON)
	}
	// add one row for each resolved version
	for (const versionDeclarations of declarationsByVersion.values()) {
		dependencies.push(toDependency({ ...packageOptions, packageName, versionDeclarations, hasSeveralVersions }))
	}

	// a crate's library can have a name that no registry publishes. if the package's code uses a name that the read could
	// not resolve, each declared crate that no file names may be the crate behind that name. test code is not read, so a
	// crate that only a development table declares is left out
	const { rustPackage } = packageOptions
	const hasUnknownCrateName = !!rustPackage && (rustPackage.hasUnresolvedImport || rustPackage.hasUnknownPackageUse)
	const canCrateBeNamedInCode = crateRequires.some(({ group }) => group !== "dev-dependencies")
	const isCrateNamedInCode = crateRequires.some(({ codeName }) => rustPackage?.usedCodeNames.has(codeName))
	if (declarationsByVersion.size && hasUnknownCrateName && canCrateBeNamedInCode && !isCrateNamedInCode) {
		addGap(UNVERIFIED_CRATE_REASON)
	}
}

// a crate from another source, a replaced crate and a name that crates.io cannot list are never looked up
function findSkipReason({ packageName, crateRequires, isCratePatched }: CrateDeclarations): string | undefined {
	const otherSourceReason = crateRequires.map(({ source }) => OTHER_SOURCE_REASONS[source]).find(Boolean)
	if (otherSourceReason || isCratePatched) {
		return otherSourceReason ?? PATCHED_CRATE_REASON
	}
	return isCrateName(packageName) ? undefined : INVALID_NAME_REASON
}

type ToDependencyOptions = Pick<PackageOptions, "cargoManifest" | "workspaceManifest" | "rustVersion"> & {
	packageName: string
	// the declarations of the crate that resolve to one version, in the manifest's order
	versionDeclarations: ResolvedDeclaration[]
	hasSeveralVersions: boolean
}

function toDependency({
	packageName,
	versionDeclarations,
	hasSeveralVersions,
	cargoManifest,
	workspaceManifest,
	rustVersion,
}: ToDependencyOptions): PackageDependency {
	// an inherited declaration's requirement is on its line in the workspace root's manifest. two tables that inherit
	// one crate cite that line once
	const cargoDeclarationsByLine = new Map(
		versionDeclarations.map(({ cargoRequire }) => {
			const filePath = cargoRequire.workspaceLine ? workspaceManifest.path : cargoManifest.path
			const declarationLine = cargoRequire.workspaceLine ?? cargoRequire.line
			return [
				`${filePath}:${declarationLine}`,
				{ filePath, line: declarationLine, requirement: cargoRequire.requirement },
			]
		}),
	)
	const cargoDeclarations = [...cargoDeclarationsByLine.values()]
	const [firstDeclaration] = versionDeclarations
	const [firstCargoDeclaration] = cargoDeclarations
	// the key is the manifest's own text. a key that is no crate name is left out, and the crate's name labels the line
	const dependencyKey = firstDeclaration?.cargoRequire.dependencyKey
	return {
		// identify the crate and the version that the lock resolves
		ecosystem: "cargo",
		packageName,
		declaredPackageName: dependencyKey && isCrateName(dependencyKey) ? dependencyKey : undefined,
		installedPackageVersion: firstDeclaration?.lockedVersion.version ?? "",
		lockChecksum: firstDeclaration?.lockedVersion.checksum,
		workspace: posix.dirname(cargoManifest.path),
		packageCallSites: [],
		...(hasSeveralVersions ? { isPackageCallCoverageIncomplete: true } : {}),
		// cite the first declaration and keep every declaration for the Fix Prompt
		declarationPath: firstCargoDeclaration?.filePath,
		declarationLine: firstCargoDeclaration?.line,
		cargoDeclarations,
		// name the package's Rust version and check commands
		rustVersion,
		node: null,
		packageManager: "cargo",
		workspaceCheckCommands: CARGO_CHECK_COMMANDS,
		// a crate has no peers. the lock is the repository's own word and proves no crate public
		peers: {},
		hasPublicPackageArchive: false,
	}
}

// the Rust version that the package promises to build on: the lower of the nearest toolchain file's channel and the
// manifest's rust-version. a channel with no number, such as stable, names no version
function findRustVersion(
	files: Map<string, string>,
	cargoManifest: CargoManifest,
	channelsByToolchainPath: Map<string, string | undefined>,
): string | undefined {
	const toolchainPaths = listFolderChain(posix.dirname(cargoManifest.path)).flatMap((folder) =>
		rustToolchainFileNames.map((toolchainFileName) => posix.join(folder, toolchainFileName)),
	)
	// a package with no toolchain file reads an empty text, which names no channel
	const nearestToolchainPath = toolchainPaths.find((toolchainPath) => files.get(toolchainPath)) ?? ""
	const toolchainChannel = channelsByToolchainPath.getOrInsertComputed(nearestToolchainPath, () =>
		readToolchainChannel(files.get(nearestToolchainPath) ?? "", files),
	)
	const declaredVersions = [toolchainChannel, cargoManifest.rustVersion]
	return declaredVersions
		.filter((rustVersion): rustVersion is string => !!rustVersion && isRustVersionNumber(rustVersion))
		.sort((firstVersion, secondVersion) => compareRustVersions(firstVersion, secondVersion) ?? 0)[0]
}

// a toolchain file is a table with a channel, or in its older form one line that names the channel
function readToolchainChannel(toolchainText: string, files: ReadonlyMap<string, string>): string | undefined {
	const toolchainLine = toolchainText.trim()
	if (!/[=[\n]/.test(toolchainLine)) {
		return toolchainLine
	}
	// a table that does not parse names no channel
	try {
		const toolchainFile = parseRepositoryToml(toolchainText, files) as { toolchain?: { channel?: unknown } }
		const toolchainChannel = toolchainFile.toolchain?.channel
		return typeof toolchainChannel === "string" ? toolchainChannel.trim() : undefined
	} catch {
		return undefined
	}
}
