// read a composer.lock: the version of each installed package, and the class name prefixes that show whose class a
// file uses
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { z } from "zod"
import { listOwnClassPrefixes } from "./composerAddedClasses"
import { isComposerBranch, satisfiesComposerConstraint, toExactComposerVersion } from "./composerVersions"

// the address that a lock records for each package that Packagist served
const PACKAGIST_NOTIFICATION_URL = "https://packagist.org/downloads/"

// a longer prefix is not read, so the work for one class name has a limit. no published package has one this long
const MAX_PREFIX_LENGTH = 128

// why a requirement has no installed release to compare
const NO_LOCK_REASON =
	"Couldn’t read a composer.lock for this project, so the installed version or its source is unknown."
const NO_SINGLE_VERSION_REASON = "Couldn’t match this requirement to one version in composer.lock."
const UNREADABLE_CONSTRAINT_REASON = "Couldn’t read the versions that this requirement allows."
const BRANCH_INSTALL_REASON = "composer.lock installs this package from a branch, so its releases don’t apply."
const OTHER_SOURCE_REASON = "composer.lock installs this package from a source other than Packagist."

// PHP writes an empty table as [], and an older Composer leaves a table out. both read as a table with no entry
const unknownTableSchema = z.record(z.string(), z.unknown()).catch({})
const unknownListSchema = z.array(z.unknown()).catch([])
const packageOriginSchema = z.object({ reference: z.string() }).optional().catch(undefined)
const autoloadSchema = z
	.object({
		"psr-4": unknownTableSchema,
		"psr-0": unknownTableSchema,
		classmap: unknownListSchema,
		files: unknownListSchema,
	})
	.catch({ "psr-4": {}, "psr-0": {}, classmap: [], files: [] })

// the fields of a lock that name each package's version, origin, classes and the packages whose place it takes
const lockedPackageSchema = z.object({
	name: z.string(),
	version: z.string(),
	source: packageOriginSchema,
	dist: packageOriginSchema,
	"notification-url": z.unknown().optional(),
	autoload: autoloadSchema,
	provide: unknownTableSchema,
	replace: unknownTableSchema,
})
const composerLockSchema = z.object({
	packages: z.array(lockedPackageSchema),
	"packages-dev": z.array(lockedPackageSchema).nullish(),
	"platform-overrides": unknownTableSchema,
})

// the release that a project installs
type InstalledPackage = {
	packageVersion: string
	// the commit that the release was published from
	sourceCommit?: string
	// whether a prefix tells the package's classes apart from the classes of every other package
	areClassesKnown: boolean
}
type LockedPackage = InstalledPackage & { isFromPackagist: boolean }

// a lock, indexed once so that each requirement and each used class reads only its own packages. Composer reads a
// package's name in any letter case, so each name is in lower case
export type ComposerLock = {
	packagesByName: Map<string, LockedPackage[]>
	// the installed package that takes the place of another one, by the other one's name
	replacementNamesByPackageName: Map<string, string>
	// the packages whose classes start with a prefix
	packageNamesByClassPrefix: Map<string, Set<string>>
	// the lengths of the prefixes, longest first
	classPrefixLengths: number[]
	// the package of a class, or undefined if no package or more than one covers it. a class is looked up once no matter
	// how many files use it
	packageNameByClassName: Map<string, string | undefined>
	// the PHP version that Composer chose the releases for, if the project names one
	platformPhpVersion?: string
}

/**
 * Reads a lock and indexes its packages. Returns undefined if the lock is missing or does not parse. Only a lock that
 * does not parse adds a gap here.
 */
export function readComposerLock(
	snapshotFiles: ReadonlyMap<string, string>,
	lockPath: string,
	packageCoverageGaps: PackageCoverageGap[],
): ComposerLock | undefined {
	const lockText = snapshotFiles.get(lockPath)
	if (!lockText) {
		return undefined
	}
	// treat a lock that does not parse as no lock
	try {
		return toComposerLock(composerLockSchema.parse(JSON.parse(lockText)))
	} catch {
		packageCoverageGaps.push({ filePath: lockPath, packageCoverageReason: "Couldn’t parse composer.lock." })
		return undefined
	}
}

function toComposerLock(lockFile: z.infer<typeof composerLockSchema>): ComposerLock {
	const lockedPackageRows = [...lockFile.packages, ...(lockFile["packages-dev"] ?? [])]
	const replacementNamesByPackageName = new Map(
		lockedPackageRows.flatMap((lockedPackageRow) =>
			Object.keys({ ...lockedPackageRow.provide, ...lockedPackageRow.replace }).map((replacedName) => [
				replacedName.toLowerCase(),
				lockedPackageRow.name.toLowerCase(),
			]),
		),
	)

	// add each package to every prefix that its classes start with. an empty prefix fits every class, so it is left out
	const packageNamesByClassPrefix = new Map<string, Set<string>>()
	for (const lockedPackageRow of lockedPackageRows) {
		const packageName = lockedPackageRow.name.toLowerCase()
		const mappedPrefixes = [
			...Object.keys(lockedPackageRow.autoload["psr-4"]),
			...Object.keys(lockedPackageRow.autoload["psr-0"]),
		]

		// use the names of the added classes if the package adds them to another package's namespace
		for (const classPrefix of mappedPrefixes.flatMap((mappedPrefix) =>
			listOwnClassPrefixes(packageName, mappedPrefix),
		)) {
			if (classPrefix && classPrefix.length <= MAX_PREFIX_LENGTH) {
				packageNamesByClassPrefix.getOrInsertComputed(classPrefix, () => new Set()).add(packageName)
			}
		}
	}

	// order the lengths of the prefixes, because the longest prefix of a class decides
	const classPrefixLengths = new Set([...packageNamesByClassPrefix.keys()].map((classPrefix) => classPrefix.length))
	const platformPhpVersion = lockFile["platform-overrides"].php
	return {
		packagesByName: toPackagesByName(lockedPackageRows, packageNamesByClassPrefix),
		replacementNamesByPackageName,
		packageNamesByClassPrefix,
		classPrefixLengths: [...classPrefixLengths].sort(
			(firstPrefixLength, secondPrefixLength) => secondPrefixLength - firstPrefixLength,
		),
		packageNameByClassName: new Map(),
		platformPhpVersion: typeof platformPhpVersion === "string" ? platformPhpVersion : undefined,
	}
}

function toPackagesByName(
	lockedPackageRows: z.infer<typeof lockedPackageSchema>[],
	packageNamesByClassPrefix: ComposerLock["packageNamesByClassPrefix"],
): ComposerLock["packagesByName"] {
	// leave out a prefix that two packages share, which tells neither apart
	const packageNamesWithOwnPrefix = new Set(packageNamesByClassPrefix.values().map(toOnlyPackageName))

	// count the classes of a package that loads no code as known. a list of other packages has none to match
	const packagesByName: ComposerLock["packagesByName"] = new Map()
	for (const lockedPackageRow of lockedPackageRows) {
		const packageName = lockedPackageRow.name.toLowerCase()
		const autoloadRuleGroups = Object.values(lockedPackageRow.autoload)
		const hasAutoloadRules = autoloadRuleGroups.some((autoloadRules) => Object.keys(autoloadRules).length > 0)
		packagesByName
			.getOrInsertComputed(packageName, () => [])
			.push({
				packageVersion: lockedPackageRow.version,
				sourceCommit: lockedPackageRow.source?.reference ?? lockedPackageRow.dist?.reference,
				areClassesKnown: !hasAutoloadRules || packageNamesWithOwnPrefix.has(packageName),
				isFromPackagist: lockedPackageRow["notification-url"] === PACKAGIST_NOTIFICATION_URL,
			})
	}
	return packagesByName
}

type FindInstalledPackageOptions = {
	// the project's lock, or undefined if no lock could be read
	composerLock: ComposerLock | undefined
	// the required package in lower case and the versions that the project allows
	packageName: string
	versionConstraint: string
	// whether the project's composer.json lists repositories
	hasRepositories: boolean
}

/**
 * Finds the Packagist release that a project installs of a required package, or returns the reason that none is known.
 */
export function findInstalledPackage({
	composerLock,
	packageName,
	versionConstraint,
	hasRepositories,
}: FindInstalledPackageOptions): InstalledPackage | string {
	// trust only a constraint of one exact version if there is no lock. a project that lists no repositories gets every
	// package from Packagist
	if (!composerLock) {
		const exactVersion = hasRepositories ? undefined : toExactComposerVersion(versionConstraint)
		return exactVersion ? { packageVersion: exactVersion, areClassesKnown: false } : NO_LOCK_REASON
	}

	// name the installed package that takes the place of the required one
	const lockedPackages = composerLock.packagesByName.get(packageName) ?? []
	const [lockedPackage] = lockedPackages
	const replacementName = composerLock.replacementNamesByPackageName.get(packageName)
	if (!lockedPackage) {
		return replacementName && isComposerPackageName(replacementName)
			? `The installed ${replacementName} takes the place of this package, so its own releases don’t apply.`
			: NO_SINGLE_VERSION_REASON
	}

	// refuse a package that a broken merge left in the lock at two versions
	if (lockedPackages.some(({ packageVersion }) => packageVersion !== lockedPackage.packageVersion)) {
		return NO_SINGLE_VERSION_REASON
	}

	// refuse a package from another source and a branch, because Packagist lists no release of either
	if (!lockedPackage.isFromPackagist) {
		return OTHER_SOURCE_REASON
	}
	if (isComposerBranch(lockedPackage.packageVersion)) {
		return BRANCH_INSTALL_REASON
	}

	// refuse a version that the requirement does not allow. it belongs to an older composer.json or to another project
	const isVersionAllowed = satisfiesComposerConstraint(lockedPackage.packageVersion, versionConstraint)
	if (isVersionAllowed === undefined) {
		return UNREADABLE_CONSTRAINT_REASON
	}
	return isVersionAllowed ? lockedPackage : NO_SINGLE_VERSION_REASON
}

/**
 * Checks whether a lock takes a package from Packagist. The package's name is in lower case.
 */
export function isInstalledFromPackagist(composerLock: ComposerLock | undefined, packageName: string): boolean {
	return !!composerLock?.packagesByName.get(packageName)?.some(({ isFromPackagist }) => isFromPackagist)
}

/**
 * Checks whether Packagist could list a name: a vendor and a package in lower case, such as monolog/monolog.
 */
export function isComposerPackageName(packageName: string): boolean {
	return packageName.length <= MAX_PACKAGE_NAME_LENGTH && PACKAGE_NAME_PATTERN.test(packageName)
}

// a vendor and a package. each starts and ends with a letter or a digit
const MAX_PACKAGE_NAME_LENGTH = 200
const PACKAGE_NAME_PATTERN = /^[a-z0-9]+(?:[._-]+[a-z0-9]+)*\/[a-z0-9]+(?:[._-]+[a-z0-9]+)*$/

/**
 * Finds the installed package with the longest prefix that covers a class or a function. Two packages can map one
 * prefix, and neither is then known to hold the class.
 */
export function findPackageNameOfClass(composerLock: ComposerLock, className: string): string | undefined {
	return composerLock.packageNameByClassName.getOrInsertComputed(className, () => {
		const classPrefix = findClassPrefix(composerLock, className)
		return toOnlyPackageName(composerLock.packageNamesByClassPrefix.get(classPrefix ?? ""))
	})
}

function toOnlyPackageName(packageNames: Set<string> | undefined): string | undefined {
	return packageNames?.size === 1 ? packageNames.values().next().value : undefined
}

// the lengths are in order, so the first start of the name that a package maps is the longest one
function findClassPrefix(
	{ classPrefixLengths, packageNamesByClassPrefix }: ComposerLock,
	className: string,
): string | undefined {
	const classNameStarts = classPrefixLengths.values().map((prefixLength) => className.slice(0, prefixLength))
	return classNameStarts.find(
		(classNameStart) => packageNamesByClassPrefix.has(classNameStart) && endsAtSeparator(classNameStart, className),
	)
}

// an older package can map a prefix with no separator at its end. Mockery covers Mockery\Mock and not MockeryTools\Mock
function endsAtSeparator(classPrefix: string, className: string): boolean {
	return /[\\_]$/.test(classPrefix) || /^(?:[\\_]|$)/.test(className.slice(classPrefix.length))
}
