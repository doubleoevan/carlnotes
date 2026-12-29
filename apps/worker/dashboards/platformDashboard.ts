// Build both public windows from the same fourteen days. Only the short AI summary inputs leave this activity.
import type { DashboardSeries } from "@carlnotes/contracts/dashboards"
import {
	type PlatformDashboardSelection,
	type PlatformDashboardSummary,
	type PlatformDashboardWindow,
	platformDashboardSelections,
	platformDashboardWindows,
	toPlatformDashboardWindowBounds,
} from "@carlnotes/contracts/platformDashboard"
import { type DbTransaction, db } from "@carlnotes/db"
import { countSketchGroups, mergeUniqueViewerCounters } from "@carlnotes/db/dailyCountBuffer"
import { shouldWriteDashboardAiSummaries, toStoredDashboardAiSummaries } from "@carlnotes/db/dashboardSnapshotRows"
import { lockPlatformDashboardSnapshots } from "@carlnotes/db/platformDashboardSnapshots"
import { platformDashboardSnapshots as snapshots } from "@carlnotes/db/schema/dashboards"
import { takePlatformAiSummaryAllowance } from "@carlnotes/pipeline/dashboardAiSummary"
import { purgePlatformDashboardWindows } from "@carlnotes/pipeline/dashboardRebuild"
import {
	canWritePlatformDashboardAiSummary,
	loadPlatformDashboardPrompt,
	type PlatformDashboardPrompt,
	toPlatformDashboardFacts,
	writePlatformDashboardAiSummaries,
} from "@carlnotes/pipeline/platformDashboardAiSummary"
import { and, eq, isNull } from "drizzle-orm"
import { type DashboardDailyCountRow, loadDailyCountPages } from "./dashboardDailyCountRows"
import { type CountedItem, toCountedItems, toPlayCount } from "./dashboardItemCounts"
import { toDashboardSeries } from "./dashboardSeries"
import { toDashboardContentHash } from "./dashboardSnapshots"

type AiSummaryJob = {
	window: PlatformDashboardWindow
	day: string
	generation: number
	aiSummaryInputHash: string
	facts: ReturnType<typeof toPlatformDashboardFacts>
	prompt: PlatformDashboardPrompt
}

// Keep the two measurement windows separate while sharing each database page.
type WindowCounts = Omit<PlatformDashboardSummary, "visitorCount"> & { uniqueVisitorCounter: Uint8Array | null }
type PlatformEdition = {
	window: PlatformDashboardWindow
	bounds: ReturnType<typeof toPlatformDashboardWindowBounds>
	// keep the current and previous window counts separate
	current: WindowCounts
	prior: WindowCounts
	series: Record<PlatformDashboardSelection, DashboardSeries>
}
// pair the day's chart series with its summary inputs
type BuiltEdition = Pick<PlatformEdition, "window" | "series"> & {
	day: string
	summary: PlatformDashboardSummary
	facts: AiSummaryJob["facts"]
	aiSummaryInputHash: string
	contentHash: string
}

function emptySummary(): WindowCounts {
	return { uniqueVisitorCounter: null, filmPlayCount: 0, podcastPlayCount: 0 }
}
async function addSummaryRows(summary: WindowCounts, rows: DashboardDailyCountRow[], isPlay: boolean): Promise<void> {
	// add audio and film plays separately
	if (isPlay) {
		const plays = toPlayCount(rows)
		summary.filmPlayCount += plays.filmPlayCount ?? 0
		summary.podcastPlayCount += plays.podcastPlayCount ?? 0
	} else {
		// combine viewer counters across pages
		const uniqueVisitorCounters = rows.flatMap((row) => (row.sketch ? [row.sketch] : []))
		if (summary.uniqueVisitorCounter) {
			uniqueVisitorCounters.push(summary.uniqueVisitorCounter)
		}
		summary.uniqueVisitorCounter = await mergeUniqueViewerCounters(uniqueVisitorCounters)
	}
}
async function finishSummary({ uniqueVisitorCounter, ...plays }: WindowCounts): Promise<PlatformDashboardSummary> {
	// estimate visitors from the collected counters
	const visitorEstimates = await countSketchGroups(uniqueVisitorCounter ? [uniqueVisitorCounter] : [], [
		uniqueVisitorCounter ? [0] : [],
	])
	if (!visitorEstimates) {
		throw new Error("Could not count platform Dashboard visitors")
	}
	return { ...plays, visitorCount: visitorEstimates[0] ?? 0 }
}

async function loadPlatformWindows(day: string): Promise<PlatformEdition[]> {
	const options = {
		subject: "platform" as const,
		firstDay: toPlatformDashboardWindowBounds("week", day).previousFirstDay,
		lastDay: day,
	}
	const editions = platformDashboardWindows.map((window) => ({
		window,
		bounds: toPlatformDashboardWindowBounds(window, day),
		current: emptySummary(),
		prior: emptySummary(),
		series: {} as Record<PlatformDashboardSelection, DashboardSeries>,
	}))
	// prepare a chart for each edition
	for (const selection of platformDashboardSelections) {
		const isDailyPlayCount = selection === "audio" || selection === "video"
		const charts = editions.map((edition) => ({ edition, items: [] as CountedItem[] }))
		for await (const rows of loadDailyCountPages(selection, options)) {
			// split the rows by the edition's window boundaries
			for (const { edition, items } of charts) {
				const { bounds } = edition
				const dailyCountRows = rows.filter((row) => row.day >= bounds.firstDay && row.day <= day)
				const prior = rows.filter((row) => row.day >= bounds.previousFirstDay && row.day <= bounds.previousLastDay)
				// update both summaries and count the current items
				await addSummaryRows(edition.current, dailyCountRows, isDailyPlayCount)
				await addSummaryRows(edition.prior, prior, isDailyPlayCount)
				const counted = await toCountedItems({ dailyCountRows, isDailyPlayCount })
				if (!counted) {
					throw new Error("Could not count platform Dashboard items")
				}
				// collect the counted items
				items.push(...counted)
			}
		}
		// build the series for each edition
		for (const { edition, items } of charts) {
			edition.series[selection] = toDashboardSeries({
				itemCounts: items.map((item) => item.itemCounts).sort((a, b) => a.itemId.localeCompare(b.itemId)),
				isFindingSelection: selection === "finding",
				lastCompletedDay: day,
				ranges: [edition.bounds.days],
			})
		}
	}
	return editions
}

async function buildWindow(
	{ window, current, prior, series }: PlatformEdition,
	day: string,
	promptHash: string,
): Promise<BuiltEdition> {
	const [summary, previous] = await Promise.all([finishSummary(current), finishSummary(prior)])
	const facts = toPlatformDashboardFacts(window, summary, previous, series)
	return {
		window,
		day,
		summary,
		series,
		facts,
		aiSummaryInputHash: toDashboardContentHash([promptHash, facts]),
		contentHash: toDashboardContentHash([day, summary, series]),
	}
}

type LockedWindows = Awaited<ReturnType<typeof lockPlatformDashboardSnapshots>>

// retry a scheduled build when a publication changes its inputs
function canPublish(before: LockedWindows, locked: LockedWindows, day: string, isScheduledBuild: boolean): boolean {
	if (locked.some((row) => row.day && row.day > day)) {
		return false
	}
	const isCurrent = locked.every(
		(row) => before.find((other) => other.window === row.window)?.generation === row.generation,
	)
	if (!isCurrent && isScheduledBuild) {
		throw new Error("Platform Dashboard inputs changed during the scheduled build")
	}
	return isCurrent
}

// include the day so yesterday's AI summary expires with its window
function toPlatformDashboardAiSummaryReuseHashes(day: string, facts: AiSummaryJob["facts"]): Record<string, string> {
	return Object.fromEntries(
		facts.charts
			.filter(canWritePlatformDashboardAiSummary)
			.map((chart) => [chart.selection, toDashboardContentHash([day, facts.numbers, chart])]),
	)
}

// Skip the JSONB write when the public snapshot and AI summary inputs are identical.
async function saveChangedWindow(
	transaction: DbTransaction,
	prior: LockedWindows[number],
	body: Omit<Awaited<ReturnType<typeof buildWindow>>, "facts">,
	facts: AiSummaryJob["facts"],
): Promise<boolean> {
	const hasSameAiSummaryInput = prior.aiSummaryInputHash === body.aiSummaryInputHash
	if (prior.contentHash === body.contentHash && hasSameAiSummaryInput) {
		return false
	}
	await transaction
		.update(snapshots)
		.set({
			...body,
			...(hasSameAiSummaryInput
				? {}
				: {
						aiSummary: toStoredDashboardAiSummaries(
							prior.aiSummary,
							toPlatformDashboardAiSummaryReuseHashes(body.day, facts),
						),
					}),
		})
		.where(eq(snapshots.window, body.window))
	return true
}

/** Publishes both windows if the source generation still matches and no newer day has been published. */
export async function buildPlatformDashboardActivity(
	day: string,
	isScheduledBuild = false,
	scheduledPrompt?: PlatformDashboardPrompt,
): Promise<AiSummaryJob[]> {
	const before = await db.transaction(lockPlatformDashboardSnapshots)
	const editions = await loadPlatformWindows(day)
	// use one prompt for both editions, including when only the wording changed
	const prompt = scheduledPrompt ?? (await loadPlatformDashboardPrompt())
	const windows = await Promise.all(editions.map((edition) => buildWindow(edition, day, prompt.hash)))
	// Writers and withdrawals acquire the same locks, including on first publication.
	const changedWindows: PlatformDashboardWindow[] = []
	const jobs = await db.transaction(async (transaction) => {
		// check the locked editions before publishing
		const locked = await lockPlatformDashboardSnapshots(transaction)
		if (!canPublish(before, locked, day, isScheduledBuild)) {
			return []
		}
		// collect jobs while comparing editions
		const pendingAiSummaryJobs: AiSummaryJob[] = []
		for (const { facts, ...body } of windows) {
			const prior = locked.find((row) => row.window === body.window)
			if (!prior) {
				throw new Error("Missing locked platform Dashboard window")
			}
			// record each window that changed
			if (await saveChangedWindow(transaction, prior, body, facts)) {
				changedWindows.push(body.window)
			}

			// skip a complete set of AI summaries for unchanged facts
			const shouldWriteAiSummary =
				shouldWriteDashboardAiSummaries(prior.aiSummary) || prior.aiSummaryInputHash !== body.aiSummaryInputHash
			if (
				shouldWriteAiSummary &&
				facts.charts.some(canWritePlatformDashboardAiSummary) &&
				Object.values(body.summary).some((count) => count > 0)
			) {
				pendingAiSummaryJobs.push({
					window: body.window,
					day,
					generation: prior.generation,
					aiSummaryInputHash: body.aiSummaryInputHash,
					facts,
					prompt,
				})
			}
		}
		return pendingAiSummaryJobs
	})
	// purge cached dashboards after a change
	if (changedWindows.length) {
		await purgePlatformDashboardWindows(changedWindows)
	}
	return jobs
}

/** Saves the AI summaries only if the public snapshot still matches the model inputs. */
export async function writePlatformDashboardAiSummaryActivity(job: AiSummaryJob): Promise<void> {
	// skip queued jobs that lack facts for each selection
	if (!job.aiSummaryInputHash || !job.facts.charts) {
		return
	}

	// check the same publication before the model call and again after generation
	const where = and(
		eq(snapshots.window, job.window),
		eq(snapshots.day, job.day),
		eq(snapshots.generation, job.generation),
		eq(snapshots.aiSummaryInputHash, job.aiSummaryInputHash),
	)
	const [matchingEdition] = await db
		.select({ window: snapshots.window, aiSummary: snapshots.aiSummary })
		.from(snapshots)
		.where(where)
	if (!matchingEdition || !shouldWriteDashboardAiSummaries(matchingEdition.aiSummary)) {
		return
	}

	// share the same allowance with subject summaries for each attempt
	const generatedAiSummaries = await writePlatformDashboardAiSummaries(
		job.window,
		job.facts,
		job.prompt,
		takePlatformAiSummaryAllowance,
	)
	if (!generatedAiSummaries) {
		return
	}
	const attached = await db
		.update(snapshots)
		.set({
			aiSummary: toStoredDashboardAiSummaries(
				matchingEdition.aiSummary,
				toPlatformDashboardAiSummaryReuseHashes(job.day, job.facts),
				generatedAiSummaries,
			),
		})
		.where(
			and(
				where,
				matchingEdition.aiSummary == null
					? isNull(snapshots.aiSummary)
					: eq(snapshots.aiSummary, matchingEdition.aiSummary),
			),
		)
		.returning({ window: snapshots.window })
	if (attached.length) {
		await purgePlatformDashboardWindows([job.window])
	}
}
