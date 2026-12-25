// read a packages.lock.json: the version that NuGet resolved for each package of a project and target framework
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { z } from "zod"
import { type DotnetFramework, isSameDotnetFramework, toDotnetFramework } from "./dotnetFrameworks"
import { spendSteps, type WorkBudget } from "./workBudget"

const lockedPackageSchema = z.object({
	type: z.string(),
	// the versions that the project allowed when NuGet wrote the lock
	requested: z.string().optional(),
	resolved: z.string().optional(),
	// the packages that this package needs, by name
	dependencies: z.record(z.string(), z.string()).optional(),
})
const nugetLockSchema = z.object({
	dependencies: z.record(z.string(), z.record(z.string(), lockedPackageSchema)),
})

// the names that NuGet accepts. a name reaches a request and a Fix Prompt, so no other text is one
const PACKAGE_NAME_PATTERN = /^\w+(?:[.-]\w+)*$/
const MAX_PACKAGE_NAME_LENGTH = 100

// how many characters of a lock take one step, and how many steps each package and each name that it needs takes. they
// stay in memory until the whole snapshot is read
const LOCK_LENGTH_OF_STEP = 64
const LOCKED_NAME_STEPS = 10

/** A package of a lock. A project of the repository has no resolved version. */
type LockedNugetPackage = Pick<z.infer<typeof lockedPackageSchema>, "requested" | "resolved"> & {
	isDirectPackage: boolean
	// the lower-case names of the packages that this package needs
	neededNames: string[]
}

/** The packages that a lock resolves for one target framework, by lower-case name. */
export type LockedFramework = {
	frameworkName: string
	// the framework of the name, or undefined if .NET has none with it
	framework: DotnetFramework | undefined
	packagesByName: Map<string, LockedNugetPackage>
}

/**
 * Checks whether NuGet can list a package with this name.
 */
export function isNugetPackageName(packageName: string): boolean {
	return packageName.length <= MAX_PACKAGE_NAME_LENGTH && PACKAGE_NAME_PATTERN.test(packageName)
}

type ReadNugetLockOptions = {
	lockPath: string
	lockText: string
	workBudget: WorkBudget
	// a lock that does not parse adds a gap
	packageCoverageGaps: PackageCoverageGap[]
}

/**
 * Reads the packages of each target framework in a lock. Returns undefined for a lock that does not parse or that no
 * work is left for.
 */
export function readNugetLock({
	lockPath,
	lockText,
	workBudget,
	packageCoverageGaps,
}: ReadNugetLockOptions): LockedFramework[] | undefined {
	if (!spendSteps(workBudget, lockText.length / LOCK_LENGTH_OF_STEP)) {
		return undefined
	}
	try {
		// a section such as net8.0/linux-x64 only repeats what one runtime changes
		const { dependencies: packagesByFramework } = nugetLockSchema.parse(JSON.parse(lockText))
		const frameworkSections = Object.entries(packagesByFramework).filter(
			([frameworkName]) => !frameworkName.includes("/"),
		)

		// a lock that is read in part would leave packages out
		const lockedFrameworks = frameworkSections.map(([frameworkName, lockedPackages]) => ({
			frameworkName,
			framework: toDotnetFramework(frameworkName),
			packagesByName: toPackagesByName(lockedPackages, workBudget),
		}))
		return workBudget.remainingSteps > 0 ? lockedFrameworks : undefined
	} catch {
		packageCoverageGaps.push({ filePath: lockPath, packageCoverageReason: "Couldn’t parse packages.lock.json." })
		return undefined
	}
}

/**
 * Finds the packages of a target framework in a lock, which can write the framework's name in its long form. A project
 * whose framework is unknown has the only one of its lock.
 */
export function findLockedFramework(
	lockedFrameworks: LockedFramework[],
	frameworkName: string | undefined,
): LockedFramework | undefined {
	if (frameworkName === undefined) {
		return lockedFrameworks.length === 1 ? lockedFrameworks[0] : undefined
	}

	// compare the frameworks, or their names if one of them is unknown
	const wantedFramework = toDotnetFramework(frameworkName)
	return lockedFrameworks.find((lockedFramework) =>
		wantedFramework && lockedFramework.framework
			? isSameDotnetFramework(wantedFramework, lockedFramework.framework)
			: lockedFramework.frameworkName.toLowerCase() === frameworkName.toLowerCase(),
	)
}

function toPackagesByName(
	lockedPackages: Record<string, z.infer<typeof lockedPackageSchema>>,
	workBudget: WorkBudget,
): LockedFramework["packagesByName"] {
	const packagesByName: LockedFramework["packagesByName"] = new Map()
	// a framework with no package takes work too
	spendSteps(workBudget, LOCKED_NAME_STEPS)
	for (const [packageName, lockedPackage] of Object.entries(lockedPackages)) {
		// stop once no work is left
		const { type: dependencyType, requested, resolved, dependencies: neededVersionsByName = {} } = lockedPackage
		const neededNames = Object.keys(neededVersionsByName).map((neededName) => neededName.toLowerCase())
		if (!spendSteps(workBudget, LOCKED_NAME_STEPS * (1 + neededNames.length))) {
			break
		}

		// keep what decides a version and brings other packages in
		const isDirectPackage = dependencyType === "Direct"
		packagesByName.set(packageName.toLowerCase(), { requested, resolved, isDirectPackage, neededNames })
	}
	return packagesByName
}
