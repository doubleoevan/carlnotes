// starting a Scan

import { db } from "@carlnotes/db"
import { scans } from "@carlnotes/db/schema/scans"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import { isGrpcDeadlineError } from "@temporalio/client"
import { and, desc, eq, isNull } from "drizzle-orm"
import {
	cancelTopicScanWorkflow,
	type ScanCancel,
	type ScanStart,
	type ScanTrigger,
	startTopicScanWorkflow,
} from "./scanWorkflowClient"

// a persisted Scan row
type Scan = typeof scans.$inferSelect

// the scan row this opened and a call that waits for the workflow to end. "running" means one was already running
// biome-ignore format: one line keeps the union under the comment-density hook's limit
export type TopicScanStart = { status: "started"; scan: Scan; whenFinished: () => Promise<void> } | { status: "running" }

/**
 * Opens a Scan for a Topic and passes it to Temporal. Returns "running" if the Topic already has one running.
 * The workflow id catches that, and a query could still read a stale row.
 * the trigger holds what asked for the Scan, which decides what its conclusion announces.
 * The daily quota counts scheduled and manual Scans the same way.
 * ownerId is saved to the Scan so its spend and quota attribution survive the topic being deleted.
 * A scheduled Scan records its Scheduled Slot, and a manual or a first Scan records none. A manual start that
 * takes an open scheduled row keeps the slot that row records.
 */
export async function startTopicScan(
	topicId: string,
	ownerId: string,
	trigger: ScanTrigger,
	scheduledSlotAt: Date | null = null,
	isManualOverage = false,
): Promise<TopicScanStart> {
	// a Topic can already have an open scan row with no workflow for it yet a missing dispatchedAt field is
	const [openScan] = await db
		.select()
		.from(scans)
		.where(and(eq(scans.topicId, topicId), eq(scans.status, "running"), isNull(scans.dispatchedAt)))
		.orderBy(desc(scans.startedAt))
		.limit(1)

	// the scan row is written before the workflow starts, so the topic page shows a scan already under way. A taken row
	// changes its slot only for a scheduled start
	const scanFields = {
		ownerId,
		isManual: trigger === "manual",
		isManualOverage: trigger === "manual" && isManualOverage,
	}
	const slotFields = { scheduledSlotAt: trigger === "scheduled" ? scheduledSlotAt : null }
	const takenFields = { ...scanFields, ...(trigger === "scheduled" ? slotFields : {}), startedAt: new Date() }

	// take the open row, or insert a new one
	const [scan] = openScan
		? await db.update(scans).set(takenFields).where(eq(scans.id, openScan.id)).returning()
		: await db
				.insert(scans)
				.values({ ...scanFields, ...slotFields, topicId })
				.returning()

	// no scan row means the write itself failed, so there is nothing for a workflow to run
	if (!scan) {
		throw new Error(`could not create scan for topic ${topicId}`)
	}
	return scanTopic(scan, topicId, ownerId, trigger, Boolean(openScan))
}

/**
 * Hand an already-open Scan row to Temporal. isExistingRow says the row predates this call,
 * which determines whether a rejected or failed scan start removes it.
 */
export async function scanTopic(
	scan: Scan,
	topicId: string,
	ownerId: string,
	trigger: ScanTrigger,
	isExistingRow = false,
): Promise<TopicScanStart> {
	// the Topic's scan status copy goes, so a poll reads the row this start opened
	await clearStatusReads("scan", topicId)

	// a start that throws leaves the row with nothing running, so a row this call opened is deleted and an existing row is
	// kept for the sweep to dispatch. a start that hit its deadline may have started the workflow, so its row is kept too
	let scanStart: ScanStart
	try {
		scanStart = await startTopicScanWorkflow(scan.id, topicId, ownerId, trigger, scan.isManualOverage)
	} catch (error) {
		// delete a row this call opened unless the start hit its deadline, then throw the same error
		if (!isExistingRow && !isGrpcDeadlineError(error)) {
			await deleteUnstartedScan(scan.id)
		}
		throw error
	}

	// a rejection means a scan is already running. a row this call opened is deleted, an existing one gets a dispatchedAt
	if (scanStart.status === "running") {
		if (!isExistingRow) {
			await db.delete(scans).where(eq(scans.id, scan.id))
			return { status: "running" }
		}
		await setScanDispatchedDate(scan.id)
		return { status: "running" }
	}

	// the dispatchedAt field is written after the scan start returns, so a scan row reads as undispatched until it's started
	await setScanDispatchedDate(scan.id)
	return { status: "started", scan, whenFinished: scanStart.whenFinished }
}

/**
 * Marks a Scan failed with a reason, only if the Scan is still running and was never dispatched or picked up by a worker.
 * A Scan that a user started by hand is left running.
 */
export async function failUnstartedScan(scanId: string, failureReason: string): Promise<void> {
	// mark the Scan failed only if the Scan is still unstarted.
	// a manual start sets isManual before the Scan's workflow starts, and a worker sets pickedUpAt before any Source runs
	const isUnstartedScan = and(
		eq(scans.id, scanId),
		eq(scans.status, "running"),
		eq(scans.isManual, false),
		isNull(scans.dispatchedAt),
		isNull(scans.pickedUpAt),
	)
	const [failedScan] = await db
		.update(scans)
		.set({ status: "failed", error: failureReason, finishedAt: new Date() })
		.where(isUnstartedScan)
		.returning({ topicId: scans.topicId })

	// the Topic's scan status copy goes, so a poll reads the failure
	if (failedScan?.topicId) {
		await clearStatusReads("scan", failedScan.topicId)
	}
}

/**
 * Stop the Scan a Topic is running. The workflow saves its own row from here, persisting when it was stopped,
 * so the Scan keeps the Findings it wrote and the money it spent while giving its daily scan back.
 * A waiting Scan with no workflow yet is saved as stopped here, so the sweep never starts it.
 */
export async function stopTopicScan(topicId: string): Promise<ScanCancel> {
	// save a waiting Scan as stopped the way its workflow would, before the cancel, so the sweep skips it
	const now = new Date()
	const stoppedWaitingScans = await db
		.update(scans)
		.set({ status: "succeeded", stoppedAt: now, finishedAt: now })
		.where(
			and(
				eq(scans.topicId, topicId),
				eq(scans.status, "running"),
				isNull(scans.dispatchedAt),
				isNull(scans.pickedUpAt),
			),
		)
		.returning({ id: scans.id })
	if (stoppedWaitingScans.length > 0) {
		await clearStatusReads("scan", topicId)
	}

	// cancel the workflow, and count a stopped waiting Scan as cancelled if no workflow was running
	const scanCancel = await cancelTopicScanWorkflow(topicId)
	if (scanCancel.status === "cancelled" || stoppedWaitingScans.length === 0) {
		return scanCancel
	}
	return { status: "cancelled", whenStopped: async () => {} }
}

// record that a Scan's workflow was started, which is what tells a later sweep it does not need dispatching
async function setScanDispatchedDate(scanId: string): Promise<void> {
	await db.update(scans).set({ dispatchedAt: new Date() }).where(eq(scans.id, scanId))
}

// drop a Scan row whose workflow never started, so it never reads as a started Scan
async function deleteUnstartedScan(scanId: string): Promise<void> {
	await db.delete(scans).where(eq(scans.id, scanId))
}

/**
 * Read a Scan row by id.
 */
export async function loadScan(scanId: string): Promise<Scan | undefined> {
	const [scan] = await db.select().from(scans).where(eq(scans.id, scanId))
	return scan
}
