// read a Cargo.lock and resolve each declaration of a package to its one locked version
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { z } from "zod"
import { isCrateVersion, satisfiesCargoRequirement } from "./packageVersions"
import { parseRepositoryToml } from "./parseRepositoryToml"

// how a lock entry names the crates.io index. Cargo writes the first for both of crates.io's protocols
const CRATES_IO_LOCK_SOURCES = new Set([
	"registry+https://github.com/rust-lang/crates.io-index",
	"sparse+https://index.crates.io/",
])

// how many versions of one crate a package's lock entry can list. Cargo lists one for each requirement of the package
const MAX_LISTED_VERSIONS = 16

// why a declaration has no single installed version
const OTHER_LOCK_SOURCE_REASON = "Cargo.lock resolves this crate from a source other than crates.io."
const NO_LOCK_REASON = "Couldn’t read a Cargo.lock for this package, so the installed version is unknown."
const NO_SINGLE_VERSION_REASON = "Couldn’t match this requirement to one version in Cargo.lock."

// the fields of a lock that name each package's version, source, checksum and dependencies.
// ponytail: a lock of the first format keeps its checksums in a metadata table, which is not read. such a crate has no
// checksum, so a private repository looks nothing up for it. read the table if a lock that old matters
const cargoLockSchema = z.object({
	package: z
		.array(
			z.object({
				name: z.string(),
				version: z.string(),
				source: z.string().optional(),
				checksum: z.string().optional(),
				dependencies: z.array(z.string()).optional(),
			}),
		)
		.default([]),
})

// one package of a lock
export type CargoLockPackage = z.infer<typeof cargoLockSchema>["package"][number]

// the packages that a lock entry lists as its dependencies, by crate name
type ListedPackagesByName = Map<string, CargoLockPackage[]>

// a lock, indexed once so that each declaration reads only the entries of its own crate
export type CargoLock = {
	// the lock's local packages by name. a local package has no source
	localPackagesByName: Map<string, CargoLockPackage[]>
	// the packages by the text that an entry can list each one with. a text names a dependency only if it names one
	// package
	packagesByDependencyText: Map<string, CargoLockPackage[]>
	// what each local package's entry lists. an entry is read once no matter how many manifests name its package
	listedPackagesByEntry: Map<CargoLockPackage, ListedPackagesByName>
}

// the version that the lock resolves a declaration to, with the checksum of its crate file
export type LockedVersion = Pick<CargoLockPackage, "version" | "checksum">

/**
 * Reads a lock and indexes its packages. A missing lock has its gap on each dependency, and a lock that does not parse
 * has one of its own.
 */
export function readCargoLock(
	files: Map<string, string>,
	lockPath: string,
	packageCoverageGaps: PackageCoverageGap[],
): CargoLock | undefined {
	const lockText = files.get(lockPath)
	if (!lockText) {
		return undefined
	}
	// a lock that does not parse counts as no lock
	try {
		return indexLockPackages(cargoLockSchema.parse(parseRepositoryToml(lockText, files)).package)
	} catch {
		packageCoverageGaps.push({ filePath: lockPath, packageCoverageReason: "Couldn’t parse Cargo.lock." })
		return undefined
	}
}

// index a lock's packages by the texts that an entry can list one with: name, name version or name version (source)
function indexLockPackages(lockPackages: CargoLockPackage[]): CargoLock {
	const packagesByDependencyText = new Map<string, CargoLockPackage[]>()
	for (const lockPackage of lockPackages.filter(({ version }) => isCrateVersion(version))) {
		// a package with no source is listed by its name or by its name and version
		const { name, version, source } = lockPackage
		const dependencyTexts = [name, `${name} ${version}`, ...(source ? [`${name} ${version} (${source})`] : [])]
		for (const dependencyText of dependencyTexts) {
			packagesByDependencyText.getOrInsertComputed(dependencyText, () => []).push(lockPackage)
		}
	}
	// a local package has no source
	const localPackages = lockPackages.filter(({ source }) => !source)
	return {
		localPackagesByName: Map.groupBy(localPackages, ({ name }) => name),
		packagesByDependencyText,
		listedPackagesByEntry: new Map(),
	}
}

/**
 * Lists the crates that a local package's lock entry names, by crate name. A lock that holds no entry or more than one
 * for the package lists none, so no declaration of the package resolves.
 */
export function listLockedDependencies(cargoLock: CargoLock, packageName: string): ListedPackagesByName {
	const localLockPackages = cargoLock.localPackagesByName.get(packageName) ?? []
	const [localLockPackage] = localLockPackages
	if (!localLockPackage || localLockPackages.length !== 1) {
		return new Map()
	}
	return cargoLock.listedPackagesByEntry.getOrInsertComputed(localLockPackage, () => {
		// a listed dependency counts only if its text names one package of the lock
		const dependencyTexts = new Set(localLockPackage.dependencies)
		const listedPackages = [...dependencyTexts].flatMap((dependencyText) => {
			const matchingLockPackages = cargoLock.packagesByDependencyText.get(dependencyText) ?? []
			return matchingLockPackages.length === 1 ? matchingLockPackages : []
		})
		// an entry that lists more versions of one crate than Cargo writes lists none of that crate
		const listedPackagesByName = Map.groupBy(new Set(listedPackages), ({ name }) => name)
		return new Map(
			[...listedPackagesByName].filter(([, sameNamePackages]) => sameNamePackages.length <= MAX_LISTED_VERSIONS),
		)
	})
}

/**
 * Finds the one locked version that satisfies a declaration's requirement, or returns the reason that no single version
 * is known. The listed packages are the versions of the crate in the package's own lock entry, or undefined if no lock
 * could be read.
 */
export function resolveLockedVersion(
	cargoRequirement: string | undefined,
	listedPackages: CargoLockPackage[] | undefined,
): LockedVersion | string {
	// with no lock only a requirement of one exact version names the installed version
	if (!listedPackages) {
		const exactVersion = cargoRequirement?.match(/^=\s*(\S+)$/)?.[1]
		return exactVersion && isCrateVersion(exactVersion) ? { version: exactVersion } : NO_LOCK_REASON
	}

	// keep the crates.io versions that satisfy this declaration's own requirement. exactly one is the installed version
	const cratesIoLockPackages = listedPackages.filter(({ source }) => CRATES_IO_LOCK_SOURCES.has(source ?? ""))
	const satisfyingLockPackages = cratesIoLockPackages.filter(
		({ version }) => !cargoRequirement || satisfiesCargoRequirement(version, cargoRequirement),
	)
	const [lockPackage] = satisfyingLockPackages
	if (lockPackage && satisfyingLockPackages.length === 1) {
		return lockPackage
	}
	return listedPackages.length && !cratesIoLockPackages.length ? OTHER_LOCK_SOURCE_REASON : NO_SINGLE_VERSION_REASON
}
