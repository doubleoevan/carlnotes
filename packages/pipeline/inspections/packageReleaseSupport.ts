import { type PackageEcosystem, toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import { satisfiesComposerConstraint } from "./composerVersions"
import { toDotnetFramework } from "./dotnetFrameworks"
import { matchesMavenFlavor } from "./mavenVersions"
import { findNugetDependencyGroup, type NugetDependencyGroup } from "./nugetDependencyGroups"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { compareGoVersions, compareRustVersions, isPseudoVersion, toVersionRules } from "./packageVersions"
import { satisfiesPython } from "./pythonVersions"
import { satisfiesGemRequirements } from "./rubyGemVersions"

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
	// a version that the ecosystem's rules cannot order is never a later release
	const { compareVersions, isStableVersion } = toVersionRules(ecosystem)
	if (!isStableVersion(packageVersion) || !(compareVersions(packageVersion, installedPackageVersion) > 0)) {
		return false
	}

	// a Maven version can name a flavor of the package, and one flavor never replaces another
	if (
		ecosystem === "maven" &&
		!matchesMavenFlavor({ installedVersion: installedPackageVersion, releasedVersion: packageVersion })
	) {
		return false
	}

	// compare publish times. a commit with no earlier tag sorts below every release, even a release that the commit holds
	if (!isPseudoVersion(installedPackageVersion)) {
		return true
	}
	const installedTime = Date.parse(publishedAtByPackageVersion[installedPackageVersion] ?? "")
	return Date.parse(publishedAtByPackageVersion[packageVersion] ?? "") > installedTime
}

/**
 * Returns the time some months before a date. A day after the end of a shorter month becomes the last day of the month.
 */
export function monthsBefore(now: Date, months: number): number {
	const date = new Date(now)
	const day = date.getUTCDate()
	date.setUTCMonth(date.getUTCMonth() - months, 1)
	const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
	return date.setUTCDate(Math.min(day, last.getUTCDate()))
}

/**
 * Checks whether the registry itself names a package's replacement, as a POM that moved its artifact, Packagist's mark
 * of an abandoned package and NuGet's deprecation do. A missed use or a gap in the release notes does not rule out such
 * a replacement.
 */
export function isReplacementNamedByRegistry(packageDependency: Pick<PackageDependency, "ecosystem">): boolean {
	return ["maven", "composer", "nuget"].includes(packageDependency.ecosystem ?? "npm")
}

/**
 * Returns a stable supported version of the named package if the package shows maintenance at the time of the read.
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
		(replacementEvidence.incomplete && !isReplacementNamedByRegistry(dependency))
	) {
		// discard an unsupported replacement
		return
	}
	// A named successor may still publish a compatible maintenance line alongside its latest major.
	const latestStablePackageVersion = replacementEvidence.latestStablePackageVersion
	const lastCommitTime = Date.parse(replacementEvidence.maintenance ?? "")
	const hasRecentCommit = lastCommitTime >= monthsBefore(now, 6) && lastCommitTime <= now.getTime()
	const releaseCutoff = monthsBefore(now, 12)
	const { compareVersions, isStableVersion } = toVersionRules(dependency.ecosystem)
	// test each release against maintenance and compatibility
	const isSupportedVersion = (packageVersion: string): boolean => {
		const releaseTime = Date.parse(replacementEvidence.publishedAtByPackageVersion[packageVersion] ?? "")
		return (
			isStableVersion(packageVersion) &&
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
	if (canUseEarlierVersion && isStableVersion(latestStablePackageVersion)) {
		return Object.keys(replacementEvidence.packageMetadataByVersion)
			.filter(
				(packageVersion) =>
					isSupportedVersion(packageVersion) && compareVersions(packageVersion, latestStablePackageVersion) < 0,
			)
			.sort(compareVersions)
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
	// collect stable release dates. most packages have a recent commit, and then no release date matters
	const hasOldMaintenance = !source.incomplete && Date.parse(source.maintenance ?? "") <= since(12)
	const stablePackageReleaseTimes = (hasOldMaintenance ? Object.keys(source.packageMetadataByVersion) : [])
		.filter(toVersionRules(source.ecosystem).isStableVersion)
		.map((packageVersion) => Date.parse(source.publishedAtByPackageVersion[packageVersion] ?? ""))
		.filter((date) => !(date > now.getTime()))
	// require complete evidence of inactivity
	const lastAllowedTime = since(24)
	if (
		source.maintenance &&
		stablePackageReleaseTimes.length &&
		Object.hasOwn(source.packageMetadataByVersion, source.latestStablePackageVersion) &&
		stablePackageReleaseTimes.every((date) => date <= lastAllowedTime)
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

// a Python release names the versions that run it. check the earliest runtime and each other environment with its pin
function supportsPythonVersion(
	{ pythonVersion, coversPythonRuntimes }: PackageDependency,
	requiredPythonVersions?: string,
): boolean {
	if (!requiredPythonVersions) {
		return true
	}
	const isPythonVersionSupported = !!pythonVersion && satisfiesPython(pythonVersion, requiredPythonVersions)
	return isPythonVersionSupported && (coversPythonRuntimes?.(requiredPythonVersions) ?? true)
}

// a module's release names the earliest Go version that builds it. a module with no Go version supports no release
function supportsGoVersion({ goVersion }: PackageDependency, requiredGoVersion?: string): boolean {
	return !!goVersion && (!requiredGoVersion || compareGoVersions(goVersion, requiredGoVersion) >= 0)
}

// a crate's release names the earliest Rust version that builds it. a project that names no version excludes nothing
function supportsRustVersion({ rustVersion }: PackageDependency, requiredRustVersion?: string): boolean {
	return !rustVersion || !requiredRustVersion || (compareRustVersions(rustVersion, requiredRustVersion) ?? -1) >= 0
}

// a Maven release names the earliest Java release that runs it. a build or a release that names none excludes nothing
function supportsJavaRelease({ javaRelease }: PackageDependency, requiredJavaRelease?: number): boolean {
	return !javaRelease || !requiredJavaRelease || javaRelease >= requiredJavaRelease
}

// a Composer release names the PHP versions that it allows. a project or a release that names none excludes nothing
function supportsPhpVersion({ phpVersion }: PackageDependency, requiredPhpVersions?: string): boolean {
	return !phpVersion || !requiredPhpVersions || satisfiesComposerConstraint(phpVersion, requiredPhpVersions) === true
}

// a NuGet release names the target frameworks that it supports, and a project needs every one of its own. a project or a
// release that names none excludes nothing
function supportsDotnetFrameworks(
	{ dotnetProject }: PackageDependency,
	dependencyGroups: NugetDependencyGroup[] = [],
): boolean {
	const projectFrameworks = dotnetProject?.targetFrameworks.map(toDotnetFramework) ?? []
	return projectFrameworks.every(
		(projectFramework) =>
			!projectFramework ||
			!dependencyGroups.length ||
			findNugetDependencyGroup(dependencyGroups, projectFramework) !== undefined,
	)
}

// a gem's release names the Ruby versions that it allows. a project or a release that names none excludes nothing
function supportsRubyVersion({ rubyVersion }: PackageDependency, rubyRequirements: string[] = []): boolean {
	return !rubyVersion || satisfiesGemRequirements(rubyVersion, rubyRequirements) === true
}

type ReleaseEngines = PackageReleaseEvidence["packageMetadataByVersion"][string]["engines"]

// the runtime rule of every ecosystem but npm
const RUNTIME_RULES: Partial<
	Record<PackageEcosystem, (dependency: PackageDependency, engines: ReleaseEngines) => boolean>
> = {
	// Swift tags and verified podspecs supply no Node runtime. Refuse unknown engine requirements.
	swift: (_dependency, engines) => !engines,
	cocoapods: (_dependency, engines) => !engines,
	pypi: (packageDependency, releaseEngines) => supportsPythonVersion(packageDependency, releaseEngines?.python),
	go: (packageDependency, releaseEngines) => supportsGoVersion(packageDependency, releaseEngines?.go),
	cargo: (packageDependency, releaseEngines) => supportsRustVersion(packageDependency, releaseEngines?.rust),
	maven: (packageDependency, releaseEngines) => supportsJavaRelease(packageDependency, releaseEngines?.java),
	composer: (packageDependency, releaseEngines) => supportsPhpVersion(packageDependency, releaseEngines?.php),
	nuget: (packageDependency, releaseEngines) => supportsDotnetFrameworks(packageDependency, releaseEngines?.dotnet),
	rubygems: (packageDependency, releaseEngines) =>
		supportsRubyVersion(packageDependency, releaseEngines?.ruby?.versionRequirements),
}

function supportsRuntime(dependency: PackageDependency, engines: ReleaseEngines): boolean {
	const runtimeRule = RUNTIME_RULES[dependency.ecosystem ?? "npm"]
	if (runtimeRule) {
		return runtimeRule(dependency, engines)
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
