// the filters and the fallback for reading a Dashboard's snapshot rows, the delete of whole Dashboards' snapshots, the
// subjects of a person's Dashboards, and the snapshot generation that keeps a build that loaded before a delete from
// writing after it. a snapshot's subject is a person's or a team's id with no foreign key, and nothing cascades to it
import {
	type DashboardAccessLevel,
	type DashboardAiSummaries,
	type DashboardChartSelection,
	type DashboardSubject,
	PERSONAL_DASHBOARD_KINDS,
} from "@carlnotes/contracts/dashboards"
import { and, eq, inArray, or, type SQL, sql } from "drizzle-orm"
import { type DbHandle, type DbTransaction, db } from "./index"
import { dashboardSnapshotGenerations, dashboardSnapshots } from "./schema/dashboards"
import { recordPendingObjectDeletions, toStoredObjectKeys } from "./store"

// a snapshot row's selection and access level, which a read picks its rows by
type DashboardSnapshotRowKey = { selection: string; accessLevel: DashboardAccessLevel }

/**
 * Returns the filter for one Dashboard's snapshot rows.
 */
export function toDashboardSnapshotFilter({ dashboardKind, subjectId }: DashboardSubject): SQL {
	return and(eq(dashboardSnapshots.dashboardKind, dashboardKind), eq(dashboardSnapshots.subjectId, subjectId)) as SQL
}

/**
 * Returns the filter for a Dashboard's summary row at one access level.
 */
export function toDashboardSummaryRowFilter(subject: DashboardSubject, accessLevel: DashboardAccessLevel): SQL {
	return and(
		toDashboardSnapshotFilter(subject),
		eq(dashboardSnapshots.selection, "summary"),
		eq(dashboardSnapshots.accessLevel, accessLevel),
	) as SQL
}

/**
 * Returns the filter for a Dashboard's rows of the selections that a read at an access level needs: the public rows
 * for a public read, and the full rows with the public rows for a full read.
 */
export function toDashboardReadFilter(
	subject: DashboardSubject,
	selections: string[],
	accessLevel: DashboardAccessLevel,
): SQL {
	return and(
		toDashboardSnapshotFilter(subject),
		inArray(dashboardSnapshots.selection, selections),
		inArray(dashboardSnapshots.accessLevel, accessLevel === "full" ? ["full", "public"] : ["public"]),
	) as SQL
}

/**
 * Returns a selection's row at an access level from a read's rows, or its public row if the build left the full row
 * out because it matched the public one.
 */
export function pickDashboardSnapshotRow<Row extends DashboardSnapshotRowKey>(
	rows: Row[],
	selection: string,
	accessLevel: DashboardAccessLevel,
): Row | undefined {
	return (
		rows.find((row) => row.selection === selection && row.accessLevel === accessLevel) ??
		rows.find((row) => row.selection === selection && row.accessLevel === "public")
	)
}

/**
 * Serializes a Dashboard's snapshot writes and deletes within their transactions.
 */
export async function lockDashboardSnapshots(handle: DbTransaction, subject: DashboardSubject): Promise<void> {
	await handle.execute(sql`select pg_advisory_xact_lock(hashtext(${toSnapshotGenerationKey(subject)}))`)
}

/**
 * Starts a new snapshot generation for each Dashboard, deletes every snapshot of the Dashboards, records their share
 * images' object keys as pending on the handle, and returns the keys.
 */
export async function deleteDashboardSnapshotRows(
	handle: DbTransaction,
	subjects: DashboardSubject[],
): Promise<string[]> {
	if (subjects.length === 0) {
		return []
	}

	// Take the write locks in the same order for every multi-Dashboard change.
	const subjectsToLock = toUniqueDashboardSubjects(subjects).sort((first, second) =>
		toSnapshotGenerationKey(first).localeCompare(toSnapshotGenerationKey(second)),
	)
	const [onlySubject] = subjectsToLock
	if (subjectsToLock.length === 1 && onlySubject) {
		await startDashboardSnapshotGeneration(handle, onlySubject)
	} else {
		// Preserve the same lock order on the server instead of making two round trips per subject.
		const keys = subjectsToLock.map(toSnapshotGenerationKey)
		await handle.execute(
			sql`select pg_advisory_xact_lock(hashtext(key)) from jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb) with ordinality as locks(key,position) order by position`,
		)
		await handle
			.insert(dashboardSnapshotGenerations)
			.values(subjectsToLock)
			.onConflictDoUpdate({
				target: [dashboardSnapshotGenerations.dashboardKind, dashboardSnapshotGenerations.subjectId],
				set: { generation: sql`${dashboardSnapshotGenerations.generation}+1` },
			})
	}

	// delete each Dashboard's snapshots, returning their share images' keys
	const deletedRows = await handle
		.delete(dashboardSnapshots)
		.where(or(...subjects.map(toDashboardSnapshotFilter)))
		.returning({ objectKey: dashboardSnapshots.imageKey })

	// record the keys as pending
	const imageKeys = toStoredObjectKeys(deletedRows)
	await recordPendingObjectDeletions({ handle, objectKeys: imageKeys })
	return imageKeys
}

/**
 * Returns a person's own Dashboards, their Topic and Podcast Dashboards.
 */
export function toPersonalDashboardSubjects(userId: string): DashboardSubject[] {
	return PERSONAL_DASHBOARD_KINDS.map((dashboardKind) => ({ dashboardKind, subjectId: userId }))
}

/**
 * Returns each Dashboard once, in the order the subjects first name it.
 */
export function toUniqueDashboardSubjects(subjects: DashboardSubject[]): DashboardSubject[] {
	const subjectByKey = new Map(subjects.map((subject) => [`${subject.dashboardKind}:${subject.subjectId}`, subject]))
	return [...subjectByKey.values()]
}

/** Reads the durable version before building and again under the subject's write lock. */
export async function readDashboardSnapshotGeneration(
	subject: DashboardSubject,
	handle: DbHandle = db,
): Promise<number> {
	const [row] = await handle
		.select({ generation: dashboardSnapshotGenerations.generation })
		.from(dashboardSnapshotGenerations)
		.where(
			and(
				eq(dashboardSnapshotGenerations.dashboardKind, subject.dashboardKind),
				eq(dashboardSnapshotGenerations.subjectId, subject.subjectId),
			),
		)
	return row?.generation ?? 0
}

/** Serialize each publication and withdrawal with the worker's final generation check. */
export async function startDashboardSnapshotGeneration(
	handle: DbTransaction,
	subject: DashboardSubject,
): Promise<void> {
	await lockDashboardSnapshots(handle, subject)
	await handle
		.insert(dashboardSnapshotGenerations)
		.values(subject)
		.onConflictDoUpdate({
			target: [dashboardSnapshotGenerations.dashboardKind, dashboardSnapshotGenerations.subjectId],
			set: { generation: sql`${dashboardSnapshotGenerations.generation} + 1` },
		})
}

// the key of a Dashboard's snapshot generation
function toSnapshotGenerationKey({ dashboardKind, subjectId }: DashboardSubject): string {
	return `dashboard-snapshot-generation:${dashboardKind}:${subjectId}`
}

// the stored AI summary field also records which selections need a replacement
type DashboardAiSummaryReuseHashes = Partial<Record<DashboardChartSelection, string>>
type StoredDashboardAiSummaries = DashboardAiSummaries & {
	aiSummaryReuseHashes?: DashboardAiSummaryReuseHashes
	pendingSelections?: DashboardChartSelection[]
}

/** Returns the requested selection's AI summary and whether a replacement is pending. */
export function readDashboardAiSummary(
	storedAiSummary: string | null | undefined,
	selection: DashboardChartSelection,
	defaultSelection: DashboardChartSelection,
) {
	// keep a missing selection separate from the opening AI summary
	const aiSummaries = parseDashboardAiSummaries(storedAiSummary, defaultSelection)
	const selectedAiSummary = aiSummaries[selection]
	const aiSummary = typeof selectedAiSummary === "string" ? selectedAiSummary.trim() : ""
	const isAiSummaryPending =
		!aiSummary || (Array.isArray(aiSummaries.pendingSelections) && aiSummaries.pendingSelections.includes(selection))
	return {
		aiSummary: aiSummary || null,
		...(isAiSummaryPending ? { isAiSummaryPending: true } : {}),
	}
}

/** Returns whether a missing or incomplete batch needs another attempt on the next build. */
export function shouldWriteDashboardAiSummaries(storedAiSummary: string | null | undefined): boolean {
	// keep plain text for the default selection until the snapshot changes
	const aiSummaries = parseDashboardAiSummaries(storedAiSummary)
	return (
		!storedAiSummary?.trim() ||
		!!aiSummaries.pendingSelections?.length ||
		(storedAiSummary.trim().startsWith("{") && !aiSummaries.aiSummaryReuseHashes)
	)
}

/** Keeps existing AI summaries only when the visible ranking and places still match at this access level. */
export function toStoredDashboardAiSummaries(
	storedAiSummary: string | null | undefined,
	aiSummaryReuseHashes: DashboardAiSummaryReuseHashes,
	generatedAiSummaries: DashboardAiSummaries = {},
): string | null {
	// replace the pending selections on each build without nesting the previous batch
	const previousAiSummaries = parseDashboardAiSummaries(storedAiSummary)
	const aiSummaries: DashboardAiSummaries = {}
	const pendingSelections: DashboardChartSelection[] = []
	for (const selection of Object.keys(aiSummaryReuseHashes) as DashboardChartSelection[]) {
		// prefer a newly validated AI summary for this selection
		const generatedAiSummary = generatedAiSummaries[selection]
		if (generatedAiSummary) {
			aiSummaries[selection] = generatedAiSummary
			continue
		}

		// require a matching hash before reusing an AI summary
		const previousAiSummary = previousAiSummaries[selection]
		if (
			previousAiSummary &&
			previousAiSummaries.aiSummaryReuseHashes?.[selection] === aiSummaryReuseHashes[selection]
		) {
			// retain the previous summary for this selection
			aiSummaries[selection] = previousAiSummary
		}
		// queue the selection for refresh
		pendingSelections.push(selection)
	}
	return Object.keys(aiSummaries).length
		? JSON.stringify({ ...aiSummaries, aiSummaryReuseHashes, pendingSelections })
		: null
}

// assign a plain-text AI summary only to the default selection
function parseDashboardAiSummaries(
	storedAiSummary: string | null | undefined,
	defaultSelection?: DashboardChartSelection,
): StoredDashboardAiSummaries {
	// accept older plain text for the default selection
	const text = storedAiSummary?.trim()
	if (!text || !text.startsWith("{")) {
		return text && defaultSelection ? { [defaultSelection]: text } : {}
	}
	// decode stored summaries or discard malformed content
	try {
		return JSON.parse(text) ?? {}
	} catch {
		return {}
	}
}
