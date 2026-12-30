// write what a package change says with its summary, its reason and the page that shows it
import { type InspectionPackageChange, toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import { toGoModulePath } from "./goModules"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"

// what a row says about a change and the page that shows it
type PackageChangeText = Pick<
	InspectionPackageChange,
	"packageChangeSummary" | "packageChangeReason" | "packageEvidenceUrl"
>

// how many APIs a reason names. a clause that names a class matches the calls of all its members
const MAX_NAMED_APIS = 20

/**
 * Names the APIs that a release changes and counts the call sites that use them.
 */
export function usageReason(
	packageName: string,
	targetPackageVersion: string,
	packageCallSites: InspectionPackageChange["packageCallSites"],
): string {
	const packageApiNames = [
		...new Set(packageCallSites.map((site) => (site.subpath ? `${site.subpath} (${site.api})` : site.api))),
	]
	const otherApiCount = packageApiNames.length - MAX_NAMED_APIS
	const apiList =
		packageApiNames.slice(0, MAX_NAMED_APIS).join(", ") + (otherApiCount > 0 ? ` and ${otherApiCount} more` : "")
	return `${packageName} ${targetPackageVersion} changes ${apiList} at ${packageCallSites.length} call ${packageCallSites.length === 1 ? "site" : "sites"}.`
}

/**
 * Describes what a new major version changes beyond its package, or returns undefined if it changes nothing else.
 */
export function describeNextMajor(
	{ ecosystem, packageName, isParentOrBom }: PackageDependency,
	majorPackageVersion: string,
): PackageChangeText | undefined {
	// a major version of a Go module has its own module path and changes every import of the module
	const nextModulePath = toGoModulePath(packageName, majorPackageVersion)
	if (ecosystem === "go" && nextModulePath !== packageName) {
		return {
			packageChangeSummary: `${packageName} moves to ${nextModulePath} at ${majorPackageVersion}.`,
			packageChangeReason: `Version ${majorPackageVersion} has a module path of its own, so every import of ${packageName} changes.`,
			packageEvidenceUrl: toPackagePageUrl("go", nextModulePath),
		}
	}

	// a Maven parent or BOM sets the versions of the packages that a build leaves to it
	if (isParentOrBom) {
		return {
			packageChangeSummary: `${packageName} has a new major version, ${majorPackageVersion}.`,
			packageChangeReason: `${packageName} sets the versions of other packages, so version ${majorPackageVersion} changes those versions too.`,
			packageEvidenceUrl: `${toPackagePageUrl("maven", packageName)}/${majorPackageVersion}`,
		}
	}
	return undefined
}

// what each registry's site puts between a package's page and one of its versions
const VERSION_URL_SEPARATORS = {
	npm: "/v/",
	go: "@",
	pypi: "/",
	cargo: "/",
	nuget: "/",
	rubygems: "/versions/",
	swift: "/releases/tag/",
	cocoapods: "?version=",
} as const

/**
 * Describes an installed release that its author deprecated, took back or moved to another artifact.
 */
export function describeDeprecation(
	{ ecosystem = "npm", packageName, installedPackageVersion }: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
): PackageChangeText {
	// Maven has no deprecated release. an author moves the package and publishes the next releases under another name
	if (ecosystem === "maven") {
		return {
			packageChangeSummary: `${packageName} moved to a new artifact.`,
			packageChangeReason:
				"The author publishes new releases under another name. Check the newest POM for that name before you change the dependency.",
			packageEvidenceUrl: releaseEvidence.packageReplacementReviewUrl ?? releaseEvidence.url,
		}
	}

	// name the package and no release, because Packagist marks only the package
	if (ecosystem === "composer") {
		return {
			packageChangeSummary: `${packageName} is abandoned.`,
			packageChangeReason:
				"Packagist marks this package as abandoned. Check the migration guidance before choosing a replacement.",
			packageEvidenceUrl: releaseEvidence.url,
		}
	}

	// NuGet names the cause of a deprecation, and often what takes the place of the release
	const { isRetracted, deprecated } = releaseEvidence.packageMetadataByVersion[installedPackageVersion] ?? {}
	const versionPageUrl = `${releaseEvidence.url}${VERSION_URL_SEPARATORS[ecosystem]}${installedPackageVersion}`
	if (ecosystem === "nuget") {
		return {
			packageChangeSummary: `${packageName} ${installedPackageVersion} is deprecated.`,
			packageChangeReason: `${deprecated}. Check the migration guidance before you change the package.`,
			packageEvidenceUrl: versionPageUrl,
		}
	}

	// every other registry marks the release itself
	const retractedStatus = ecosystem === "cargo" ? "yanked" : "retracted"
	const releaseStatus = isRetracted ? retractedStatus : "deprecated"
	return {
		packageChangeSummary: `${packageName} ${installedPackageVersion} is ${releaseStatus}.`,
		packageChangeReason: `The author ${releaseStatus} this release. Check the migration guidance before choosing a replacement.`,
		packageEvidenceUrl: versionPageUrl,
	}
}
