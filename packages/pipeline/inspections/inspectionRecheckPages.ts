import { toChunks } from "@carlnotes/contracts/arrays"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { recheckableInspectionFindingStatuses } from "@carlnotes/contracts/inspectionFindings"
import { inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import { type DbHandle, db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

export const RECHECK_PAGE_SIZE = 100

// Retain identities and ordering decisions across pages, never the full encrypted evidence.
export type RecheckCandidate = Omit<RecheckableInspectionFinding, "mechanism"> & {
	mechanism?: string
	hasFixGuidance?: boolean
	hasCreditedTests?: boolean | null
	hasChangedCitation?: boolean
	revision?: string
}
type RecheckSelection = {
	topicId: string
	inspectionKind: InspectionKind
	reports?: VerifiedInspectionFinding[]
	includeDismissed?: boolean
	changedPaths?: ReadonlySet<string>
	signal?: AbortSignal
}

// Include possible symbol aliases as well as exact matches. The lead pass never uses fixed findings.
function fixedProofFilter({ inspectionKind, reports }: RecheckSelection) {
	if (inspectionKind !== "security" || !reports) {
		return
	}
	const types = [...new Set(reports.map((report) => report.findingType))]
	const fingerprints = reports.map((report) => report.fingerprint)
	// A missing flag on a legacy row requires a proof check.
	return and(
		eq(inspectionFindings.status, "fixed"),
		isNotNull(inspectionFindings.securityProof),
		or(
			isNull(inspectionFindings.hasCreditedTests),
			eq(inspectionFindings.hasCreditedTests, true),
			inArray(inspectionFindings.findingType, types),
			fingerprints.length ? sql`${inspectionFindings.fingerprint}=any(${sql.param(fingerprints)}::text[])` : undefined,
		),
	)
}

type InspectionRecheckCursor = { created: string; id: string }
function readIdentityPage(handle: DbHandle, selection: RecheckSelection, cursor?: InspectionRecheckCursor) {
	const {
		id,
		createdAt,
		fingerprint,
		status,
		filePath,
		symbolName,
		findingType,
		startLine,
		endLine,
		severity,
		isOnHotPath,
		hasCreditedTests,
	} = inspectionFindings
	const after = cursor ? sql`(${createdAt},${id})>(${cursor.created}::timestamptz,${cursor.id})` : undefined
	// Carry PostgreSQL precision across timestamp ties and concurrent updates.
	return handle
		.select({
			id,
			fingerprint,
			status,
			filePath,
			symbolName,
			findingType,
			startLine,
			endLine,
			severity,
			isOnHotPath,
			hasCreditedTests,
			created: sql<string>`${createdAt}::text`,
			revision: sql<string>`${inspectionFindings.updatedAt}::text`,
			hasFixGuidance: sql<boolean>`${inspectionFindings.fixGuidance} is not null`,
			hasSites: sql<boolean>`${inspectionFindings.qualityEvidence} is not null`,
		})
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, selection.topicId),
				after,
				or(
					inArray(status, recheckableInspectionFindingStatuses),
					selection.includeDismissed ? eq(status, "dismissed") : undefined,
					fixedProofFilter(selection),
				),
			),
		)
		.orderBy(createdAt, id)
		.limit(RECHECK_PAGE_SIZE)
}

// Read secondary citations only when they could change the priority of a recheck.
async function loadFindingIdsWithChangedCitations(
	handle: DbHandle,
	rows: Awaited<ReturnType<typeof readIdentityPage>>,
	changedPaths?: ReadonlySet<string>,
) {
	const changedCitationFindingIds = new Set<string>()
	if (!changedPaths?.size) {
		return changedCitationFindingIds
	}
	// Skip rows with a changed primary file.
	const ids = rows
		.filter(
			(row) => row.hasSites && row.status !== "fixed" && row.status !== "dismissed" && !changedPaths.has(row.filePath),
		)
		.map((row) => row.id)
	if (!ids.length) {
		return changedCitationFindingIds
	}
	// Reduce the decrypted paths to a single ordering decision before reading the next page.
	const sites = await handle
		.select({ id: inspectionFindings.id, evidence: inspectionFindings.qualityEvidence })
		.from(inspectionFindings)
		.where(inArray(inspectionFindings.id, ids))
	// Check only the referenced paths.
	for (const { id, evidence } of sites) {
		if (evidence?.sites.some((site) => changedPaths.has(site.path))) {
			changedCitationFindingIds.add(id)
		}
	}
	return changedCitationFindingIds
}

// Finish the identity scan before matching any report. An interrupted scan cannot advance the baseline.
export async function loadRecheckCandidates(selection: RecheckSelection): Promise<RecheckCandidate[]> {
	const { signal, inspectionKind, changedPaths } = selection
	return db.transaction(
		async (transaction) => {
			const candidates: RecheckCandidate[] = []
			let cursor: InspectionRecheckCursor | undefined
			while (true) {
				signal?.throwIfAborted()
				// Load the ordered page from one stable snapshot.
				const rows = await readIdentityPage(transaction, selection, cursor)
				const changedCitationFindingIds = await loadFindingIdsWithChangedCitations(transaction, rows, changedPaths)
				// Advance on the unfiltered page even when every path is excluded.
				for (const { created, hasSites, ...row } of rows) {
					cursor = { created, id: row.id }
					if (inspectionKind === "upgrades" && inspectionPathExclusion(row.filePath)) {
						continue
					}
					// Preserve the priority decision without retaining the cited text.
					candidates.push({
						...row,
						hasChangedCitation: !!changedPaths?.has(row.filePath) || changedCitationFindingIds.has(row.id),
					})
				}
				// Finish only after a short page.
				if (rows.length < RECHECK_PAGE_SIZE) {
					return candidates
				}
			}
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)
}

// Hydrate a page in decision order. Local fixtures already supply complete findings.
export async function readRecheckPage(candidates: RecheckCandidate[]): Promise<RecheckableInspectionFinding[]> {
	const ids = candidates.filter((row) => row.mechanism === undefined).map((row) => row.id)
	if (ids.length > RECHECK_PAGE_SIZE) {
		throw Error("Too many recheck findings")
	}
	const { id, qualityEvidence, securityProof, fixGuidance, focusLine, fix, mechanism, evidenceDigest } =
		inspectionFindings
	// Select the remaining evidence by primary key.
	const details = ids.length
		? await db
				.select({
					id,
					qualityEvidence,
					symbolLinesHash: inspectionFindings.symbolLinesHash,
					securityProof,
					fixGuidance,
					focusLine,
					fix,
					mechanism,
					evidenceDigest,
					revision: sql<string>`${inspectionFindings.updatedAt}::text`,
				})
				.from(inspectionFindings)
				.where(inArray(id, ids))
				.limit(RECHECK_PAGE_SIZE)
		: []
	// Fail closed on a missing or changed row. The activity retries from its saved results.
	const byId = new Map(details.map((row) => [row.id, row]))
	return candidates.map((candidate) => {
		if (candidate.mechanism !== undefined) {
			return { ...candidate, mechanism: candidate.mechanism }
		}
		// Compare the revision observed during the identity scan.
		const detail = byId.get(candidate.id)
		if (!detail || candidate.revision !== detail.revision) {
			throw Error("Recheck finding changed")
		}
		return { ...candidate, ...detail }
	})
}

// Release each page of details before fetching the next one.
export async function* recheckPages(candidates: RecheckCandidate[], signal?: AbortSignal) {
	for (const batch of toChunks(candidates, RECHECK_PAGE_SIZE)) {
		signal?.throwIfAborted()
		yield await readRecheckPage(batch)
	}
}
