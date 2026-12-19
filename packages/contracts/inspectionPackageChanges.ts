import { z } from "zod"

/**
 * Identifies synthetic eval projects whose dependencies belong to a test repository.
 */
export function isPackageEvalFixturePath(path: string): boolean {
	return /(?:^|\/)evals\/(?:[^/]+\/)*(?:repositories|fixtures)(?:\/|$)/.test(path)
}

// where a package is published. the ecosystem decides the package's manifest, registry and commands
export const packageEcosystems = ["npm", "go"] as const
export type PackageEcosystem = (typeof packageEcosystems)[number]

// the manifest that declares a package of each ecosystem and the start of each package's page on the registry's site
const ECOSYSTEM_MANIFEST_NAMES = { npm: "package.json", go: "go.mod" } as const
export const PACKAGE_PAGE_URL_PREFIXES = { npm: "https://www.npmjs.com/package/", go: "https://pkg.go.dev/" } as const

/**
 * Returns the name of the manifest that declares a package of the ecosystem, or npm's if no ecosystem is named.
 */
export function toEcosystemManifestName(ecosystem: PackageEcosystem = "npm"): string {
	return ECOSYSTEM_MANIFEST_NAMES[ecosystem]
}

/**
 * Returns the url of a package's page on its registry's site.
 */
export function toPackagePageUrl(ecosystem: PackageEcosystem, packageName: string): string {
	return `${PACKAGE_PAGE_URL_PREFIXES[ecosystem]}${packageName}`
}

// a failed check can identify a package, a file, or both
export const packageCoverageGap = z.object({
	packageName: z.string().optional(),
	filePath: z.string().optional(),
	packageCoverageReason: z.string(),
})
export type PackageCoverageGap = z.infer<typeof packageCoverageGap>

// the package coverage gap's reason for a manifest that cannot be parsed
export const MANIFEST_PARSE_FAILURE_REASON = "Couldn’t parse the package manifest."

export const packageChangeKinds = ["New features", "Breaking changes", "Replacements", "Deprecations"] as const
export const packageChangeSortOptions = ["Most impact", "Most workspaces", "Newest release", "Alphabetical"] as const
const packageCallSite = z.object({
	filePath: z.string(),
	symbolName: z.string(),
	line: z.number(),
	api: z.string(),
	subpath: z.string().optional(),
	simpleFetch: z.boolean().optional(),
})
export const inspectionPackageChange = z.object({
	// a change with no ecosystem is an npm package
	ecosystem: z.enum(packageEcosystems).optional(),
	packageName: z.string(),
	installedPackageVersion: z.string(),
	latestStablePackageVersion: z.string(),
	targetPackageVersion: z.string().optional(),
	replacementPackageName: z.string().optional(),
	replacementPackageVersion: z.string().optional(),
	replacementBuiltInApiName: z.string().optional(),
	packageVersionPublishedAt: z.string(),
	declaringWorkspacePaths: z.array(z.string()),
	packageCallSites: z.array(packageCallSite),
	packageChangeKinds: z.array(z.enum(packageChangeKinds)),
	packageChangeReason: z.string(),
	packageChangeSummary: z.string(),
	packageEvidenceUrl: z.string(),
	packageRepositoryUrl: z.string().optional(),
	packageChangeImpactScore: z.number(),
	isPackageMigrationPlanRequired: z.boolean(),
	inspectionFindingFingerprint: z.string().optional(),
	packageChangeActionId: z.string().optional(),
	inspectionFindingId: z.string().optional(),
})
// Only the encrypted publication needs the old manifest reviews covered by a rename.
export type InspectionPackageChange = z.infer<typeof inspectionPackageChange> & {
	replacedReviewFingerprints?: string[]
}

/**
 * Returns the matching package changes in deterministic order before pagination.
 */
export function selectInspectionPackageChanges(
	rows: InspectionPackageChange[],
	query = "",
	packageChangeKinds: string[] = [],
	order = "Most impact",
): InspectionPackageChange[] {
	// filter the supplied selection before ranking
	const search = query.trim().toLowerCase()
	const selectedKinds = packageChangeKinds.map(toPackageChangeKind)
	const matchingPackageChanges = rows.filter(
		(row) =>
			row.packageName.toLowerCase().includes(search) &&
			(!selectedKinds.length || row.packageChangeKinds.some((kind) => selectedKinds.includes(kind))),
	)
	return matchingPackageChanges.sort((a, b) => {
		// keep ties stable across refreshes
		const alphabeticalOrder =
			a.packageName.localeCompare(b.packageName) || a.packageChangeSummary.localeCompare(b.packageChangeSummary)
		if (order === "Alphabetical") {
			return alphabeticalOrder
		}
		// order by workspace count or publication date
		if (order === "Most workspaces") {
			return b.declaringWorkspacePaths.length - a.declaringWorkspacePaths.length || alphabeticalOrder
		}
		if (order === "Newest release") {
			return b.packageVersionPublishedAt.localeCompare(a.packageVersionPublishedAt) || alphabeticalOrder
		}
		// break priority ties by impact and package name
		return (
			packageChangePriority(a) - packageChangePriority(b) ||
			b.packageChangeImpactScore - a.packageChangeImpactScore ||
			alphabeticalOrder
		)
	})
}

function packageChangePriority(row: InspectionPackageChange): number {
	if (row.packageChangeKinds.includes("Replacements")) {
		return 2
	}
	return row.packageChangeKinds.includes("New features") ? 1 : 3
}

// Keep saved selections and encrypted inspections readable across the naming change.
function toPackageChangeKind(kind: string): string {
	return kind === "Deprecated calls in this repo" ? "Deprecations" : kind
}

const previousPackageChangeKeys: Record<string, string> = {
	current: "installedPackageVersion",
	latest: "latestStablePackageVersion",
	target: "targetPackageVersion",
	released: "packageVersionPublishedAt",
	workspaces: "declaringWorkspacePaths",
	sites: "packageCallSites",
	kinds: "packageChangeKinds",
	reason: "packageChangeReason",
	change: "packageChangeSummary",
	releaseUrl: "packageEvidenceUrl",
	score: "packageChangeImpactScore",
	migration: "isPackageMigrationPlanRequired",
	fingerprint: "inspectionFindingFingerprint",
	upgradeActionId: "packageChangeActionId",
}

/**
 * Reads the previous encrypted shape without modifying the stored report.
 */
export function toStoredPackageChanges(value: unknown): unknown {
	if (!value || typeof value !== "object" || !("rows" in value) || !Array.isArray(value.rows)) {
		return value
	}
	// Never expose the private prompt guidance on a public row.
	const { rows, actionFixes, ...publication } = value as {
		rows: Record<string, unknown>[]
		actionFixes?: Record<string, string>
	}
	// A damaged older entry should leave the rest of the report readable with a visible coverage gap.
	const changes = rows.flatMap((row) => {
		if (!row || typeof row !== "object") {
			return []
		}
		if (!Object.hasOwn(row, "current")) {
			return [row]
		}
		// The original target repeated the installed version on replacements and deprecations.
		const fields = Object.entries(row).map(([key, entry]) => [previousPackageChangeKeys[key] ?? key, entry])
		const converted = Object.fromEntries(fields)
		if (converted.targetPackageVersion === converted.installedPackageVersion) {
			delete converted.targetPackageVersion
		}
		// normalize the package change kinds
		if (Array.isArray(converted.packageChangeKinds)) {
			converted.packageChangeKinds = converted.packageChangeKinds.map(toPackageChangeKind)
		}
		// keep only rows that match the contract
		const parsed = inspectionPackageChange.safeParse(converted)
		return parsed.success ? [parsed.data] : []
	})
	return {
		...(actionFixes ? { fixGuidanceByPackageChangeActionId: actionFixes } : {}),
		...publication,
		...(changes.length < rows.length ? { incomplete: true } : {}),
		rows: changes,
	}
}

// Keep the checkpoint input stable so an already charged ranking survives a worker update.
const checkpointKeys = new Map(Object.entries(previousPackageChangeKeys).map(([key, field]) => [field, key]))

/**
 * Returns the ordered fields used by the original ranking digest.
 */
export function toPackageRankingInput(candidate: InspectionPackageChange): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(candidate)
			.filter(([key]) => key !== "packageRepositoryUrl")
			.map(([key, value]) => {
				const entry =
					key === "packageChangeKinds"
						? candidate.packageChangeKinds.map((kind) =>
								kind === "Deprecations" ? "Deprecated calls in this repo" : kind,
							)
						: value
				return [checkpointKeys.get(key) ?? key, entry]
			}),
	)
}
