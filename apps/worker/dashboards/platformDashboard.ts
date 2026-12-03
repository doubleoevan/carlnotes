// Build both public windows from the same fourteen days. Only the short paragraph inputs leave this activity.
import type { DashboardSeries } from "@carlnotes/contracts/dashboards"
import {
	type PlatformDashboardSelection,
	type PlatformDashboardWindow,
	platformDashboardSelections,
	platformDashboardWindows,
	toPlatformDashboardWindowBounds,
} from "@carlnotes/contracts/platformDashboard"
import { toUtcDay } from "@carlnotes/contracts/time"
import { type DbTransaction, db } from "@carlnotes/db"
import { lockPlatformDashboardSnapshots } from "@carlnotes/db/platformDashboardSnapshots"
import { platformDashboardSnapshots as snapshots } from "@carlnotes/db/schema/dashboards"
import { takeDashboardParagraphAllowance } from "@carlnotes/pipeline/dashboardParagraph"
import { purgePlatformDashboardWindows } from "@carlnotes/pipeline/dashboardRebuild"
import {
	toPlatformDashboardFacts,
	writePlatformDashboardParagraph,
} from "@carlnotes/pipeline/platformDashboardParagraph"
import { and, eq, isNull } from "drizzle-orm"
import { type DashboardDailyCountRow, loadDailyPlayCountRows, loadDailyViewCountRows } from "./dashboardDailyCountRows"
import { countRowGroups, toCountedItems, toPlayCount } from "./dashboardItemCounts"
import { toDashboardSeries } from "./dashboardSeries"
import { toDashboardContentHash } from "./dashboardSnapshots"

type PlatformDashboardRows = Record<PlatformDashboardSelection, DashboardDailyCountRow[]>
type ParagraphJob = {
	window: PlatformDashboardWindow
	day: string
	generation: number
	paragraphInputHash: string
	facts: string[]
}

async function summarize(rows: PlatformDashboardRows, firstDay: string, lastDay: string) {
	const inWindow = (row: DashboardDailyCountRow) => row.day >= firstDay && row.day <= lastDay
	const counts = await countRowGroups([
		[...rows.topic.filter(inWindow), ...rows.finding.filter(inWindow), ...rows.topicPost.filter(inWindow)],
	])
	if (!counts) {
		throw new Error("Could not count platform Dashboard visitors")
	}
	return {
		visitorCount: counts[0] ?? 0,
		filmPlayCount: toPlayCount(rows.video.filter(inWindow)).count,
		podcastPlayCount: toPlayCount(rows.audio.filter(inWindow)).count,
	}
}

async function buildWindow(rows: PlatformDashboardRows, window: PlatformDashboardWindow, day: string) {
	const bounds = toPlatformDashboardWindowBounds(window, day)
	const [summary, previous] = await Promise.all([
		summarize(rows, bounds.firstDay, day),
		summarize(rows, bounds.previousFirstDay, bounds.previousLastDay),
	])
	// Every chart shares the visibility filter and uses its own type of count.
	const selections = await Promise.all(
		platformDashboardSelections.map(async (selection) => {
			const dailyCountRows = rows[selection].filter((row) => row.day >= bounds.firstDay && row.day <= day)
			const items = await toCountedItems({
				dailyCountRows,
				isDailyPlayCount: selection === "video" || selection === "audio",
			})
			if (!items) {
				throw new Error("Could not count platform Dashboard items")
			}
			return [
				selection,
				toDashboardSeries({
					itemCounts: items
						.map((item) => item.itemCounts)
						.sort((first, second) => first.itemId.localeCompare(second.itemId)),
					isFindingSelection: selection === "finding",
					lastCompletedDay: day,
					ranges: [bounds.days],
				}),
			] as const
		}),
	)
	const series = Object.fromEntries(selections) as Record<PlatformDashboardSelection, DashboardSeries>
	const facts = toPlatformDashboardFacts(window, summary, previous, series)
	return {
		window,
		day,
		summary,
		series,
		facts,
		paragraphInputHash: toDashboardContentHash(facts),
		contentHash: toDashboardContentHash([day, summary, series]),
	}
}

type LockedWindows = Awaited<ReturnType<typeof lockPlatformDashboardSnapshots>>

// A newer nightly window wins. Superseded nightly reads retry so the winner can still receive its paragraph.
function canPublish(before: LockedWindows, locked: LockedWindows, day: string, nightly: boolean): boolean {
	if (locked.some((row) => row.day && row.day > day)) {
		return false
	}
	const isCurrent = locked.every(
		(row) => before.find((other) => other.window === row.window)?.generation === row.generation,
	)
	if (!isCurrent && nightly) {
		throw new Error("Platform Dashboard inputs changed during the nightly build")
	}
	return isCurrent
}

// Keep the previous paragraph and skip the JSONB write when the public snapshot is identical.
async function saveChangedWindow(
	transaction: DbTransaction,
	prior: LockedWindows[number],
	body: Omit<Awaited<ReturnType<typeof buildWindow>>, "facts">,
): Promise<boolean> {
	const sameInput = prior.paragraphInputHash === body.paragraphInputHash
	if (prior.contentHash === body.contentHash && sameInput) {
		return false
	}
	await transaction
		.update(snapshots)
		.set({ ...body, ...(sameInput ? {} : { paragraph: null }) })
		.where(eq(snapshots.window, body.window))
	return true
}

/** Publishes both windows if the source generation still matches and no newer day has been published. */
export async function buildPlatformDashboardActivity(day: string, nightly = false): Promise<ParagraphJob[]> {
	const before = await db.transaction(lockPlatformDashboardSnapshots)
	const options = {
		subject: "platform" as const,
		firstDay: toPlatformDashboardWindowBounds("week", day).previousFirstDay,
		lastDay: day,
	}
	const rows = Object.fromEntries(
		await Promise.all(
			platformDashboardSelections.map(async (selection) => [
				selection,
				selection === "audio" || selection === "video"
					? await loadDailyPlayCountRows(selection, options)
					: await loadDailyViewCountRows(selection, options),
			]),
		),
	) as PlatformDashboardRows
	const windows = await Promise.all(platformDashboardWindows.map((window) => buildWindow(rows, window, day)))
	// Writers and withdrawals acquire the same locks, including on first publication.
	const changedWindows: PlatformDashboardWindow[] = []
	const jobs = await db.transaction(async (transaction) => {
		const locked = await lockPlatformDashboardSnapshots(transaction)
		if (!canPublish(before, locked, day, nightly)) {
			return []
		}
		const pending: ParagraphJob[] = []
		for (const { facts, ...body } of windows) {
			const prior = locked.find((row) => row.window === body.window)
			if (!prior) {
				throw new Error("Missing locked platform Dashboard window")
			}
			if (await saveChangedWindow(transaction, prior, body)) {
				changedWindows.push(body.window)
			}
			if (Object.values(body.summary).some((count) => count > 0)) {
				pending.push({
					window: body.window,
					day,
					generation: prior.generation,
					paragraphInputHash: body.paragraphInputHash,
					facts,
				})
			}
		}
		return pending
	})
	if (changedWindows.length) {
		await purgePlatformDashboardWindows(changedWindows)
	}
	return jobs
}

/** A nightly call only attaches text to the version whose numbers it describes. */
export async function writePlatformDashboardParagraphActivity(job: ParagraphJob) {
	const where = and(
		eq(snapshots.window, job.window),
		eq(snapshots.day, job.day),
		eq(snapshots.generation, job.generation),
		eq(snapshots.paragraphInputHash, job.paragraphInputHash),
		isNull(snapshots.paragraph),
	)
	const [eligible] = await db.select({ window: snapshots.window }).from(snapshots).where(where)
	if (
		!eligible ||
		(await takeDashboardParagraphAllowance(toUtcDay(new Date()), {
			dashboardKind: "platformDashboard",
			subjectId: "platform",
		})) !== "taken"
	) {
		return
	}
	const paragraph = await writePlatformDashboardParagraph(job.window, job.facts)
	if (!paragraph) {
		return
	}
	const attached = await db.update(snapshots).set({ paragraph }).where(where).returning({ window: snapshots.window })
	if (attached.length) {
		await purgePlatformDashboardWindows([job.window])
	}
}
