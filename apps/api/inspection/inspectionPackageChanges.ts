import type { InspectionIssueType, InspectionPackageChangePage } from "@carlnotes/contracts/inspectionFindings"
import { type InspectionFindingStatus, toInspectionFilterCounts } from "@carlnotes/contracts/inspectionFindings"
import {
	type InspectionPackageChange,
	inspectionPathExclusion,
	type PackageCoverageGap,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { and, desc, eq, isNotNull, or, sql } from "drizzle-orm"

type PublishedPackageChangePage = InspectionPackageChangePage &
	Required<Pick<InspectionPackageChangePage, "inspectionPackageChanges" | "isPackageCoverageIncomplete">>
type PublishedPackageChangeData = {
	replacedReviewFingerprints?: Set<string>
	page: PublishedPackageChangePage
	fixGuidanceByPackageChangeActionId: Record<string, string>
	commitSubject: string | null
}

/** Returns only the public package list after the caller has checked Topic visibility. */
export async function readInspectionPackageChanges(
	topicId: string,
	issueTypes?: InspectionIssueType[],
): Promise<PublishedPackageChangePage> {
	const { page } = await readPublishedPackageChangeData(topicId)
	return {
		...page,
		inspectionPackageChanges: page.inspectionPackageChanges.filter((packageChange) =>
			matchesPackageIssueType(packageChange, issueTypes),
		),
	}
}

function matchesPackageIssueType(
	packageChange: PublishedPackageChangePage["inspectionPackageChanges"][number],
	issueTypes?: InspectionIssueType[],
): boolean {
	return (
		!issueTypes?.length ||
		issueTypes.includes("stackHealth") ||
		packageChange.packageChangeKinds.some((kind) => issueTypes.includes(kind))
	)
}

// Issues use the latest publication, including legacy completed reads.
async function readLatestPublishedPackageInspection(
	topicId: string,
): Promise<
	| Pick<typeof inspections.$inferSelect, "startedAt" | "commitSha" | "commitSubject" | "inspectionPackageChanges">
	| undefined
> {
	const [latestInspection] = await db
		.select({
			startedAt: inspections.startedAt,
			commitSha: inspections.commitSha,
			commitSubject: inspections.commitSubject,
			inspectionPackageChanges: inspections.inspectionPackageChanges,
		})
		.from(inspections)
		.where(
			and(
				eq(inspections.topicId, topicId),
				or(isNotNull(inspections.findingsWrittenAt), eq(inspections.status, "succeeded")),
				eq(inspections.inspectionKind, "upgrades"),
			),
		)
		.orderBy(desc(inspections.startedAt))
		.limit(1)
	return latestInspection
}

/** Reads package coverage from the latest published Inspection, independently of the grade. */
export async function readInspectionPackageCoverage(
	topicId: string,
	inspectionId: string,
): Promise<
	| {
			isPackageCoverageIncomplete: boolean
			packageCoverageGaps?: PackageCoverageGap[]
	  }
	| undefined
> {
	// the package publication of the Topic's upgrades Inspection with this id
	const [inspection] = await db
		.select({ publication: inspections.inspectionPackageChanges })
		.from(inspections)
		.where(
			and(
				eq(inspections.topicId, topicId),
				eq(inspections.id, inspectionId),
				eq(inspections.inspectionKind, "upgrades"),
			),
		)
	const publication = inspection?.publication
	return publication
		? { isPackageCoverageIncomplete: publication.incomplete, packageCoverageGaps: publication.packageCoverageGaps }
		: undefined
}

/** Reads a single publication so each gated Fix Prompt uses the evidence shown on its action. */
export async function readPublishedPackageChangeData(
	topicId: string,
	includeClosedFindings = false,
): Promise<PublishedPackageChangeData> {
	const latestInspection = await readLatestPublishedPackageInspection(topicId)
	if (!latestInspection?.inspectionPackageChanges) {
		return {
			page: {
				inspectionPackageChanges: [],
				isPackageCoverageIncomplete: true,
			},
			fixGuidanceByPackageChangeActionId: {},
			commitSubject: null,
		}
	}
	// Match published actions by fingerprint across inspections.
	const publishedRows = latestInspection.inspectionPackageChanges.rows.flatMap((row) => {
		// A historical recommendation can span both synthetic and application workspaces.
		const declaringWorkspacePaths = row.declaringWorkspacePaths.filter((path) => !inspectionPathExclusion(path))
		if (row.declaringWorkspacePaths.length && !declaringWorkspacePaths.length) {
			return []
		}
		const packageCallSites = row.packageCallSites.filter((site) => !inspectionPathExclusion(site.filePath))
		return [{ ...row, declaringWorkspacePaths, packageCallSites }]
	})
	// the published rows' finding fingerprints and the findings that match them
	const fingerprints = [
		...new Set(
			publishedRows.flatMap((row) => (row.inspectionFindingFingerprint ? [row.inspectionFindingFingerprint] : [])),
		),
	]
	const matchingFindings = fingerprints.length
		? await db
				.select({
					id: inspectionFindings.id,
					fingerprint: inspectionFindings.fingerprint,
					status: inspectionFindings.status,
				})
				.from(inspectionFindings)
				.where(
					and(
						eq(inspectionFindings.topicId, topicId),
						eq(inspectionFindings.isPackagePathExcluded, false),
						sql`${inspectionFindings.fingerprint} = any(${sql.param(fingerprints)}::text[])`,
					),
				)
		: []
	const findingIdsByFingerprint = new Map(
		matchingFindings
			.filter((row) => includeClosedFindings || row.status === "open" || row.status === "reopened")
			.map((row) => [row.fingerprint, row.id]),
	)
	// Keep prior reviews in history without listing them alongside their verified replacement.
	const replacedReviewFingerprints = getReplacedReviewFingerprints(publishedRows, findingIdsByFingerprint)
	// Private fix text and the commit subject never enter the public list.
	return {
		replacedReviewFingerprints,
		fixGuidanceByPackageChangeActionId:
			latestInspection.inspectionPackageChanges.fixGuidanceByPackageChangeActionId ?? {},
		commitSubject: latestInspection.commitSubject,
		page: {
			packageInspectionSnapshot: {
				date: latestInspection.startedAt.toISOString().slice(0, 10),
				commitSha: latestInspection.commitSha,
			},
			isPackageCoverageIncomplete: latestInspection.inspectionPackageChanges.incomplete,
			inspectionPackageChanges: publishedRows.map(
				({ inspectionFindingFingerprint, replacedReviewFingerprints: _, ...row }) => ({
					...row,
					inspectionFindingId: inspectionFindingFingerprint
						? findingIdsByFingerprint.get(inspectionFindingFingerprint)
						: undefined,
				}),
			),
		},
	}
}

/** A failed or unverified replacement cannot hide an earlier manifest review. */
export function getReplacedReviewFingerprints(
	packageChanges: InspectionPackageChange[],
	findingIdsByFingerprint: Map<string, string>,
): Set<string> {
	const replacedReviewFingerprints = new Set<string>()
	for (const packageChange of packageChanges) {
		// skip a package change whose own fingerprint has no finding
		if (
			!packageChange.inspectionFindingFingerprint ||
			!findingIdsByFingerprint.has(packageChange.inspectionFindingFingerprint)
		) {
			continue
		}
		// add each review fingerprint the package change replaces that has no finding of its own
		for (const reviewFingerprint of packageChange.replacedReviewFingerprints ?? []) {
			if (!findingIdsByFingerprint.has(reviewFingerprint)) {
				replacedReviewFingerprints.add(reviewFingerprint)
			}
		}
	}
	return replacedReviewFingerprints
}

/** Page the Issues list by change, even when several changes share the same code and status. */
export function toPackageIssuePage(
	findingIds: string[],
	packageChanges: PublishedPackageChangePage["inspectionPackageChanges"],
	includeUnlinkedPackageChanges: boolean,
	offset: number,
	pageSize: number,
	issueTypes?: InspectionIssueType[],
	sort: "rank" | "recent" = "rank",
): {
	findingCount: number
	ids: string[]
	inspectionPackageChanges: PublishedPackageChangePage["inspectionPackageChanges"]
} {
	const { byFinding, unlinkedPackageChanges } = groupPackageChanges(
		packageChanges,
		issueTypes,
		includeUnlinkedPackageChanges,
	)
	// Only the selected page needs the full findings, ratings and evidence.
	const issues: { id?: string; packageChange?: (typeof packageChanges)[number] }[] = []
	for (const id of findingIds) {
		// one issue per package change linked to the finding
		const linkedPackageChanges = byFinding.get(id)
		if (linkedPackageChanges) {
			for (const packageChange of linkedPackageChanges) {
				issues.push({ id, packageChange })
			}
		} else if (!issueTypes?.length || issueTypes.includes("stackHealth")) {
			// the finding alone as an issue if no issue type or the stack health type is picked
			issues.push({ id })
		}
	}
	// the unlinked package changes after the findings, newest first for the recent sort
	if (sort === "recent") {
		unlinkedPackageChanges.sort((a, b) => b.packageVersionPublishedAt.localeCompare(a.packageVersionPublishedAt))
	}
	for (const packageChange of unlinkedPackageChanges) {
		issues.push({ packageChange })
	}
	// the issues on the requested page, with their finding ids and package changes
	const page = issues.slice(offset, offset + pageSize)
	return {
		findingCount: issues.length,
		ids: [...new Set(page.flatMap(({ id }) => (id ? [id] : [])))],
		inspectionPackageChanges: page.flatMap(({ packageChange }) => (packageChange ? [packageChange] : [])),
	}
}

// Filter linked actions and unlinked package changes before choosing the page.
function groupPackageChanges(
	packageChanges: PublishedPackageChangePage["inspectionPackageChanges"],
	issueTypes: InspectionIssueType[] | undefined,
	includeUnlinkedPackageChanges: boolean,
): { byFinding: Map<string, typeof packageChanges>; unlinkedPackageChanges: typeof packageChanges } {
	// Keep the database's status and rank order. A past issue may no longer have a current package change.
	const byFinding = new Map<string, typeof packageChanges>()
	const unlinkedPackageChanges: typeof packageChanges = []
	for (const packageChange of packageChanges) {
		if (!matchesPackageIssueType(packageChange, issueTypes)) {
			continue
		}
		// an unlinked package change joins its own list if unlinked package changes are included
		if (!packageChange.inspectionFindingId) {
			if (includeUnlinkedPackageChanges) {
				unlinkedPackageChanges.push(packageChange)
			}
			continue
		}
		// a linked package change joins its finding's list
		const linkedPackageChanges = byFinding.get(packageChange.inspectionFindingId) ?? []
		linkedPackageChanges.push(packageChange)
		byFinding.set(packageChange.inspectionFindingId, linkedPackageChanges)
	}

	return { byFinding, unlinkedPackageChanges }
}

/**
 * Counts the package changes of the picked issue types that are linked to each finding. A finding with none has no
 * entry.
 */
export function countPackageChangesByFinding(
	packageChanges: PublishedPackageChangePage["inspectionPackageChanges"],
	issueTypes?: InspectionIssueType[],
): Map<string, number> {
	const { byFinding } = groupPackageChanges(packageChanges, issueTypes, false)
	return new Map([...byFinding].map(([findingId, linkedPackageChanges]) => [findingId, linkedPackageChanges.length]))
}

/**
 * Counts the rows that the Issues table lists, one for each package change of a shared finding. A row without an id
 * counts every finding of a status that no package change links.
 */
export function toPackageFilterCounts(
	findingCounts: { id?: string | null; status: InspectionFindingStatus; count?: number }[],
	packageChanges: PublishedPackageChangePage["inspectionPackageChanges"],
	includeUnlinkedPackageChanges: boolean,
	statuses?: InspectionFindingStatus[],
	issueTypes?: InspectionIssueType[],
): Record<string, number> {
	const { byFinding, unlinkedPackageChanges } = groupPackageChanges(
		packageChanges,
		undefined,
		includeUnlinkedPackageChanges,
	)
	// one group per package change linked to each finding, or one for the findings alone
	const findingGroups = findingCounts.flatMap(({ id, status, count = 1 }) => {
		const linkedPackageChanges = id ? byFinding.get(id) : undefined
		return linkedPackageChanges
			? linkedPackageChanges.map((row) => ({ status, types: row.packageChangeKinds, count: 1 }))
			: [{ status, types: [], count }]
	})
	// each unlinked package change counts as open
	for (const packageChange of unlinkedPackageChanges) {
		findingGroups.push({ status: "open", types: packageChange.packageChangeKinds, count: 1 })
	}
	return toInspectionFilterCounts(findingGroups, statuses, issueTypes?.includes("stackHealth") ? undefined : issueTypes)
}
