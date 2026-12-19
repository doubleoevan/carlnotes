import { posix } from "node:path"
import { z } from "zod"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { isStableVersion } from "./packageVersions"

const release = z.string().refine(isStableVersion)
const packageReplacementBenchmark = z.strictObject({
	benchmarkCallSiteFilePath: z.string().min(1).max(512),
	benchmarkCallSiteLineNumber: z.number().int().positive(),
	benchmarkWorkload: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,59}$/),
	benchmarkMetric: z.enum(["latency", "memory", "bundleSize", "cpuTime"]),
	benchmarkUnit: z.enum(["ms", "bytes"]),
	installedPackageMeasurement: z.number().positive(),
	replacementPackageMeasurement: z.number().nonnegative(),
})
const review = z.strictObject({
	installedPackageVersion: release,
	replacementPackageName: z
		.string()
		.max(214)
		.regex(/^(?:@[a-z\d._-]+\/)?[a-z\d][a-z\d._-]*$/),
	replacementPackageVersion: release,
	coveredPackageApiNames: z
		.array(z.string().regex(/^[a-zA-Z_$][\w$]*$/))
		.min(1)
		.max(64),
	packageReplacementBenchmark: packageReplacementBenchmark.optional(),
})
export type PackageReplacementReview = z.infer<typeof review>
export type PerformanceSite = { filePath: string; line: number }

/**
 * Reads valid replacement comparisons from a workspace manifest.
 */
export function packageReplacementReviews(value: unknown): Map<string, PackageReplacementReview> {
	// start with an empty review map
	const reviewsByPackage = new Map<string, PackageReplacementReview>()
	if (!value || typeof value !== "object" || !("replacements" in value)) {
		return reviewsByPackage
	}
	// look for replacement entries
	const rows = value.replacements
	if (!rows || typeof rows !== "object" || Array.isArray(rows)) {
		return reviewsByPackage
	}
	for (const [name, entry] of Object.entries(rows).slice(0, 100)) {
		// validate each review before indexing it
		const parsed = review.safeParse(toPackageReplacementReview(entry))
		if (parsed.success && parsed.data.replacementPackageName !== name) {
			reviewsByPackage.set(name, parsed.data)
		}
	}
	return reviewsByPackage
}

// A user-supplied comparison cannot create its own Performance finding or qualify a different call.
function comparableMeasurement(
	dependency: PackageDependency,
	review: PackageReplacementReview,
	performanceCallSites: PerformanceSite[],
): PackageReleaseEvidence["measurement"] {
	// require a usable benchmark sample
	const sample = review.packageReplacementBenchmark
	if (!sample || dependency.isBenchmarkCallSiteAmbiguous) {
		return
	}
	// match the measured call site
	const matches = ({ filePath, line }: PerformanceSite): boolean =>
		sample.benchmarkCallSiteFilePath === filePath && sample.benchmarkCallSiteLineNumber === line
	const benchmarkUnit = sample.benchmarkMetric === "latency" || sample.benchmarkMetric === "cpuTime" ? "ms" : "bytes"
	// verify the units and both site lists
	if (
		sample.benchmarkUnit !== benchmarkUnit ||
		!performanceCallSites.some(matches) ||
		!dependency.packageCallSites.some(matches)
	) {
		// discard unrelated measurements
		return
	}
	return {
		installedPackageMeasurement: sample.installedPackageMeasurement,
		replacementPackageMeasurement: sample.replacementPackageMeasurement,
		benchmarkMetric: `${sample.benchmarkWorkload} ${sample.benchmarkMetric} (${benchmarkUnit})`,
	}
}

/**
 * Adds this workspace’s reviewed evidence to a copy of the public registry response.
 */
export function reviewedSource(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	performanceCallSites: PerformanceSite[],
	repositoryUrl?: string,
): PackageReleaseEvidence {
	// check the installed version and repository
	const review = dependency.review
	if (
		!review ||
		review.installedPackageVersion !== dependency.installedPackageVersion ||
		!repositoryUrl ||
		!source.packageMetadataByVersion[dependency.installedPackageVersion]
	) {
		// keep the original evidence when the review fails
		return source
	}
	// verify coverage of the package calls
	if (
		!dependency.packageCallSites.length ||
		!dependency.packageCallSites.every((site) => review.coveredPackageApiNames.includes(site.api))
	) {
		return source
	}
	// locate the review in the workspace
	const path = posix.join(dependency.workspace, "package.json").split("/").map(encodeURIComponent).join("/")
	return {
		...source,
		replacementPackageName: review.replacementPackageName,
		reviewedReplacementPackageVersion: review.replacementPackageVersion,
		packageReplacementReviewUrl: `${repositoryUrl}/${path}`,
		measurement: comparableMeasurement(dependency, review, performanceCallSites),
	}
}

// A repository can still pin a comparison written before the manifest keys changed.
// Leave unknown and conflicting fields for the strict schema to reject.
function toPackageReplacementReview(value: unknown): unknown {
	if (!value || typeof value !== "object" || !("installed" in value)) {
		return value
	}
	// check the review fields before conversion
	const { installed, alternative, target, apis, benchmark, ...extra } = value as Record<string, unknown>
	if (Object.keys(extra).length) {
		return value
	}
	return {
		installedPackageVersion: installed,
		replacementPackageName: alternative,
		replacementPackageVersion: target,
		coveredPackageApiNames: apis,
		packageReplacementBenchmark: toPackageReplacementBenchmark(benchmark),
	}
}

function toPackageReplacementBenchmark(value: unknown): unknown {
	if (!value || typeof value !== "object") {
		return value
	}
	// verify the benchmark fields before conversion
	const { filePath, line, workload, metric, unit, before, after, ...extra } = value as Record<string, unknown>
	if (Object.keys(extra).length) {
		return value
	}
	return {
		benchmarkCallSiteFilePath: filePath,
		benchmarkCallSiteLineNumber: line,
		benchmarkWorkload: workload,
		benchmarkMetric: metric,
		benchmarkUnit: unit,
		installedPackageMeasurement: before,
		replacementPackageMeasurement: after,
	}
}
