import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"

/** Checks support at the repository's minimum runtime and installed peer versions. */
export function supportsPackageRelease(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	targetPackageVersion: string,
): boolean {
	// require a supported release
	const entry = source.packageMetadataByVersion[targetPackageVersion]
	if (!entry || entry.deprecated || !supportsRuntime(dependency, entry.engines)) {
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

// Clamp to the last day of the target month, including leap years.
function monthsBefore(now: Date, months: number): number {
	const date = new Date(now)
	const day = date.getUTCDate()
	date.setUTCMonth(date.getUTCMonth() - months, 1)
	const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
	return date.setUTCDate(Math.min(day, last.getUTCDate()))
}

/** Requires the named npm package, a stable supported version and evidence of maintenance at the time of the read. */
export function selectMaintainedPackageVersion(
	dependency: PackageDependency,
	replacementPackageName: string,
	replacementEvidence: PackageReleaseEvidence,
	now: Date,
	canUseEarlierVersion: boolean,
): string | undefined {
	// verify the replacement identity and maintenance status
	if (
		replacementEvidence.url !== `https://www.npmjs.com/package/${replacementPackageName}` ||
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
			/^\d+\.\d+\.\d+$/.test(packageVersion) &&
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
	if (canUseEarlierVersion && /^\d+\.\d+\.\d+$/.test(latestStablePackageVersion)) {
		return Object.keys(replacementEvidence.packageMetadataByVersion)
			.filter(
				(packageVersion) =>
					isSupportedVersion(packageVersion) && Bun.semver.order(packageVersion, latestStablePackageVersion) < 0,
			)
			.sort(Bun.semver.order)
			.at(-1)
	}
}

/** Requires a documented trigger even when an alternative is already known. */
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
		.filter((packageVersion) => /^\d+\.\d+\.\d+$/.test(packageVersion))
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

function supportsRuntime(dependency: PackageDependency, engines?: { node?: string; bun?: string }): boolean {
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
