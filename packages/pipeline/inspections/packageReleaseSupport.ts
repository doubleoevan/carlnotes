import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { compareGoVersions, compareRustVersions, isPseudoVersion, isStableVersion } from "./packageVersions"
import { comparePythonVersions, isStablePythonVersion, satisfiesPython } from "./pythonVersions"

/**
 * Checks whether a release supports the repository's minimum runtime and installed peer versions.
 */
export function supportsPackageRelease(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	targetPackageVersion: string,
): boolean {
	// require a supported release
	const entry = source.packageMetadataByVersion[targetPackageVersion]
	if (!entry || entry.deprecated || entry.isRetracted || !supportsRuntime(dependency, entry.engines)) {
		return false
	}
	return Object.entries(entry.peerDependencies ?? {}).every(([peer, range]) => {
		// look up each installed peer
		const installedPeerVersion = dependency.peers[peer] ?? dependency.readInstalledPeer?.(peer)
		if (installedPeerVersion === null) {
			return false
		}
		// compare known versions with the peer range
		return installedPeerVersion
			? Bun.semver.satisfies(installedPeerVersion, range)
			: entry.peerDependenciesMeta?.[peer]?.optional === true && !dependency.unresolvedPeers?.has(peer)
	})
}

/**
 * Checks whether a release came after the installed version. An installed commit also has a time to compare.
 */
export function isLaterRelease(
	{ installedPackageVersion, ecosystem }: Pick<PackageDependency, "installedPackageVersion" | "ecosystem">,
	{ publishedAtByPackageVersion }: Pick<PackageReleaseEvidence, "publishedAtByPackageVersion">,
	packageVersion: string,
): boolean {
	if (ecosystem === "pypi") {
		return isStablePythonVersion(packageVersion) && comparePythonVersions(packageVersion, installedPackageVersion) > 0
	}
	// Require an upgrade for npm and Go release evidence.
	if (Bun.semver.order(packageVersion, installedPackageVersion) <= 0) {
		return false
	}
	if (!isPseudoVersion(installedPackageVersion)) {
		return true
	}

	// compare publish times. a commit with no earlier tag sorts below every release, even a release that the commit holds
	const installedTime = Date.parse(publishedAtByPackageVersion[installedPackageVersion] ?? "")
	return Date.parse(publishedAtByPackageVersion[packageVersion] ?? "") > installedTime
}

// Clamp to the last day of the target month, including leap years.
function monthsBefore(now: Date, months: number): number {
	const date = new Date(now)
	const day = date.getUTCDate()
	date.setUTCMonth(date.getUTCMonth() - months, 1)
	const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
	return date.setUTCDate(Math.min(day, last.getUTCDate()))
}

/**
 * Returns a stable supported version of the named npm package, PyPI distribution or crate if it shows maintenance at
 * the time of the read.
 */
export function selectMaintainedPackageVersion(
	dependency: PackageDependency,
	replacementPackageName: string,
	replacementEvidence: PackageReleaseEvidence,
	now: Date,
	canUseEarlierVersion: boolean,
): string | undefined {
	// verify the replacement identity and maintenance status
	if (
		replacementEvidence.url !== toPackagePageUrl(dependency.ecosystem ?? "npm", replacementPackageName) ||
		replacementPackageName === dependency.packageName ||
		replacementEvidence.archived ||
		replacementEvidence.incomplete
	) {
		// discard an unsupported replacement
		return
	}
	// A named successor may still publish a compatible maintenance line alongside its latest major.
	const latestStablePackageVersion = replacementEvidence.latestStablePackageVersion
	const lastCommitTime = Date.parse(replacementEvidence.maintenance ?? "")
	const hasRecentCommit = lastCommitTime >= monthsBefore(now, 6) && lastCommitTime <= now.getTime()
	const releaseCutoff = monthsBefore(now, 12)
	// test each release against maintenance and compatibility
	const isSupportedVersion = (packageVersion: string): boolean => {
		const releaseTime = Date.parse(replacementEvidence.publishedAtByPackageVersion[packageVersion] ?? "")
		return (
			(dependency.ecosystem === "pypi" ? isStablePythonVersion(packageVersion) : isStableVersion(packageVersion)) &&
			releaseTime <= now.getTime() &&
			(releaseTime >= releaseCutoff || hasRecentCommit) &&
			// check package support
			supportsPackageRelease(dependency, replacementEvidence, packageVersion)
		)
	}
	// prefer the latest supported version
	if (isSupportedVersion(latestStablePackageVersion)) {
		return latestStablePackageVersion
	}
	// search older versions when allowed
	const stable = dependency.ecosystem === "pypi" ? isStablePythonVersion : isStableVersion
	if (canUseEarlierVersion && stable(latestStablePackageVersion)) {
		return Object.keys(replacementEvidence.packageMetadataByVersion)
			.filter(
				(packageVersion) =>
					isSupportedVersion(packageVersion) &&
					(dependency.ecosystem === "pypi" ? comparePythonVersions : Bun.semver.order)(
						packageVersion,
						latestStablePackageVersion,
					) < 0,
			)
			.sort(dependency.ecosystem === "pypi" ? comparePythonVersions : Bun.semver.order)
			.at(-1)
	}
}

/**
 * Returns the documented reason to replace a package, or null if the evidence gives no reason.
 */
export function toPackageReplacementReason(
	source: PackageReleaseEvidence,
	installedPackageVersion: string,
	now: Date,
): string | null {
	// compare calendar months at the inspection date
	const since = (months: number): number => monthsBefore(now, months)
	const retired = source.packageMetadataByVersion[installedPackageVersion]?.deprecated
	if (retired) {
		return `Author deprecation: ${retired}`
	}
	// report an archived upstream
	if (source.archived) {
		return "The upstream repository is archived."
	}
	// collect stable release dates
	const stablePackageReleaseTimes = Object.keys(source.packageMetadataByVersion)
		.filter(source.ecosystem === "pypi" ? isStablePythonVersion : isStableVersion)
		.map((packageVersion) => Date.parse(source.publishedAtByPackageVersion[packageVersion] ?? ""))
		.filter((date) => !(date > now.getTime()))
	// require complete evidence of inactivity
	if (
		!source.incomplete &&
		stablePackageReleaseTimes.length &&
		Object.hasOwn(source.packageMetadataByVersion, source.latestStablePackageVersion) &&
		stablePackageReleaseTimes.every((date) => date <= since(24)) &&
		source.maintenance &&
		Date.parse(source.maintenance) <= since(12)
	) {
		// describe the stale release history
		return `No stable release in 24 months (last released ${new Date(Math.max(...stablePackageReleaseTimes)).toISOString().slice(0, 10)}) and no maintenance commit in 12 months (last commit ${source.maintenance.slice(0, 10)}).`
	}
	// compare the measured replacement cost
	const cost = source.measurement
	if (
		cost?.benchmarkMetric.trim() &&
		Number.isFinite(cost.installedPackageMeasurement) &&
		cost.installedPackageMeasurement > 0 &&
		cost.replacementPackageMeasurement >= 0 &&
		cost.replacementPackageMeasurement <= 0.9 * cost.installedPackageMeasurement
	) {
		// report the measured difference
		return `${cost.benchmarkMetric} improves from ${cost.installedPackageMeasurement} to ${cost.replacementPackageMeasurement}`
	}
	return null
}

// a module's release names the earliest Go version that builds it. a module with no Go version supports no release
function supportsGoVersion({ goVersion }: PackageDependency, requiredGoVersion?: string): boolean {
	return !!goVersion && (!requiredGoVersion || compareGoVersions(goVersion, requiredGoVersion) >= 0)
}

// a crate's release names the earliest Rust version that builds it. a project that names no version excludes nothing
function supportsRustVersion({ rustVersion }: PackageDependency, requiredRustVersion?: string): boolean {
	return !rustVersion || !requiredRustVersion || (compareRustVersions(rustVersion, requiredRustVersion) ?? -1) >= 0
}

function supportsRuntime(
	dependency: PackageDependency,
	engines: PackageReleaseEvidence["packageMetadataByVersion"][string]["engines"],
): boolean {
	// Require the selected Python runtime to satisfy the release metadata.
	if (dependency.ecosystem === "pypi") {
		if (!engines?.python) {
			return true
		}
		// Check the earliest runtime and every other environment sharing its pin.
		return (
			!!dependency.pythonVersion &&
			satisfiesPython(dependency.pythonVersion, engines.python) &&
			(dependency.coversPythonRuntimes?.(engines.python) ?? true)
		)
	}
	// Check the earliest Go or Rust version that builds the release.
	if (dependency.ecosystem === "go") {
		return supportsGoVersion(dependency, engines?.go)
	}
	if (dependency.ecosystem === "cargo") {
		return supportsRustVersion(dependency, engines?.rust)
	}
	// check compatibility with bun
	if (dependency.bun) {
		return (!engines?.node || !!engines.bun) && Bun.semver.satisfies(dependency.bun, engines?.bun ?? "*")
	}
	// check the required runtime range
	return (
		!!dependency.node &&
		(!engines?.bun || !!engines.node) &&
		Bun.semver.satisfies(dependency.node, engines?.node ?? "*")
	)
}
