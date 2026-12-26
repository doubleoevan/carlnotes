// record the packages that a registry returned during a public repository's read. a private repository's read looks a
// package up only if it is on record, so its other package names never leave the system
import { setNewestEntry } from "./setNewestEntry"

// how many packages one record keeps unless its registry needs more. a new package removes the oldest one
const MAX_PUBLIC_PACKAGE_NAMES = 64

type LockedPackageVersion = {
	packageName: string
	packageVersion: string
	// what a lock writes beside the version: the checksum of a crate file or the commit of a Composer package. NuGet's list
	// has no hash and a Gemfile.lock can have none, so every version of theirs has the same mark
	lockedHash: string
}

type PublicPackageRecord = {
	// adds the versions of a package that the registry returned, each with its hash
	recordVersions: (packageName: string, hashByVersion: Map<string, string>) => void
	// checks for the same name, version and hash. a version with no hash is never on record
	hasVersion: (lockedPackageVersion: LockedPackageVersion) => boolean
	// checks for a name alone, because no lock has an entry for a replacement
	hasName: (packageName: string) => boolean
	clearRecord: () => void
}

/**
 * Creates the record of one registry's public packages. No check sends a request.
 */
export function createPublicPackageRecord(maxPackageCount = MAX_PUBLIC_PACKAGE_NAMES): PublicPackageRecord {
	const hashesByPackageName = new Map<string, Map<string, string>>()
	return {
		recordVersions: (packageName, hashByVersion) =>
			setNewestEntry({
				entries: hashesByPackageName,
				maxEntries: maxPackageCount,
				key: packageName,
				// an earlier read can have returned other versions of the package
				value: new Map([...(hashesByPackageName.get(packageName) ?? []), ...hashByVersion]),
			}),
		hasVersion: ({ packageName, packageVersion, lockedHash }) =>
			lockedHash !== "" && hashesByPackageName.get(packageName)?.get(packageVersion) === lockedHash,
		hasName: (packageName) => hashesByPackageName.has(packageName),
		clearRecord: () => hashesByPackageName.clear(),
	}
}
