import { type InspectionFrequency, inspectionOwnerFrequency, isEnterprisePlan, type Plan } from "./plans"
// an inspection Topic's schedule and estimate: when its next scheduled Inspection is due, how many scheduled
// Inspections the rest of a UTC month holds, and what one Inspection is estimated to cost

import {
	type DayOfWeek,
	daysOfWeek,
	type InspectionKind,
	type InspectionModel,
	type ScheduledInspectionFrequency,
	type WeekOfMonth,
} from "./enums"
import { toPriceWeightedInspectionBytes } from "./inspectionEstimates"
import { toDefaultInspectionModel } from "./inspectionProviders"
import type { SucceededInspectionCost } from "./inspectionRepositories"
import {
	INSPECTION_KINDS,
	type InspectionStatus,
	type InspectionTrigger,
	MIN_INSPECTION_ESTIMATE_CENTS,
	toDefaultInspectionEstimateCents,
} from "./inspections"
import { DAY_MS } from "./time"

// an inspection kind scheduled this many days apart or more has one scheduled Inspection a UTC month
const MONTHLY_FREQUENCY_DAYS = 28

// how long after a failed scheduled Inspection started it is started once more
const SCHEDULED_RETRY_MS = DAY_MS

// how many weeks after a month's first scheduled weekday the first, second, and third ones fall
const WEEKS_AFTER_FIRST = { first: 0, second: 1, third: 2 } as const

// one of a Topic's Inspections as the schedule reads it
export type ScheduledInspectionHistoryRow = { trigger: InspectionTrigger; status: InspectionStatus; startedAt: Date }

// the time of day, HH:MM or HH:MM:SS in UTC, the weekday, and which of that weekday's days in a UTC month a monthly kind
// starts on
export type InspectionSchedule = {
	scheduledFrequency?: ScheduledInspectionFrequency | null
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
}

// a Topic's kind, its schedule, and its Inspections, newest first, with the moment the schedule is read at
export type InspectionScheduleOptions = {
	plan?: Plan
	hasInstallation?: boolean
	inspectionKind: InspectionKind
	schedule: InspectionSchedule
	inspectionHistory: ScheduledInspectionHistoryRow[]
	now: Date
}

// a schedule without a plan or a saved choice keeps the original interval for older callers
function effectiveInspectionFrequency({
	plan,
	inspectionKind,
	hasInstallation,
	schedule,
}: Omit<InspectionScheduleOptions, "now">): InspectionFrequency | undefined {
	if ((!plan || !isEnterprisePlan(plan)) && !schedule.scheduledFrequency) {
		return usesLegacyMonthlySchedule(inspectionKind) ? "monthly" : undefined
	}
	return inspectionOwnerFrequency(plan ?? "unknown", inspectionKind, !!hasInstallation, schedule.scheduledFrequency)
}

/** Returns the next scheduled start in UTC, including one retry after a failed scheduled inspection. */
export function toNextScheduledInspectionAt(options: Omit<InspectionScheduleOptions, "now">): Date {
	// a Topic with no Inspection is due at once
	const { inspectionKind, schedule, inspectionHistory } = options
	const [latestInspection, previousInspection] = inspectionHistory
	if (!latestInspection) {
		return new Date(0)
	}

	// a manual start cannot erase the next weekly slot
	const frequency = effectiveInspectionFrequency(options)
	if (frequency === "push") {
		return new Date(8_640_000_000_000_000)
	}
	if (frequency === "weekly") {
		return nextWeeklyInspection(inspectionHistory, schedule)
	}

	// the kind's frequency, and when the latest Inspection started
	const frequencyMs = INSPECTION_KINDS[inspectionKind].frequencyDays * DAY_MS
	const startedMs = latestInspection.startedAt.getTime()

	// a failed scheduled Inspection is started once more a day later, unless it was that retry itself
	const isRetry =
		previousInspection !== undefined &&
		isFailedScheduled(previousInspection) &&
		(frequency === "monthly"
			? startedMs < toNextMonthlyScheduledMoment(previousInspection.startedAt.getTime(), schedule).getTime()
			: startedMs - previousInspection.startedAt.getTime() < frequencyMs)
	// the retry starts a day after the failed Inspection
	if (isFailedScheduled(latestInspection) && !isRetry) {
		return new Date(startedMs + SCHEDULED_RETRY_MS)
	}

	// any other Inspection, and a failed retry, wait for the kind's days, or for the next scheduled weekday of a month
	// that has no scheduled Inspection yet
	if (frequency !== "monthly") {
		return new Date(startedMs + frequencyMs)
	}
	const nextMoment = toNextMonthlyScheduledMoment(startedMs, schedule)
	return hasScheduledInspectionInMonth(inspectionHistory, nextMoment)
		? toNextMonthlyScheduledMoment(nextMoment.getTime(), schedule)
		: nextMoment
}

/**
 * Returns the moment a monthly kind's scheduled Inspection of a UTC month is due: the month's first, second, third, or
 * last scheduled weekday at the scheduled time, in UTC.
 */
export function toMonthlyScheduledMoment({
	year,
	month,
	schedule,
}: {
	year: number
	month: number
	schedule: InspectionSchedule
}): Date {
	// the scheduled time's hours and minutes, and the scheduled weekday's number
	const [hours = 0, minutes = 0] = schedule.scheduledTime.split(":").map(Number)
	const weekday = daysOfWeek.indexOf(schedule.scheduledDayOfWeek)

	// the last one counts back from the month's last day
	if (schedule.scheduledWeekOfMonth === "last") {
		const lastDate = new Date(Date.UTC(year, month + 1, 0))
		const daysBeforeLast = (lastDate.getUTCDay() - weekday + 7) % 7
		return new Date(Date.UTC(year, month, lastDate.getUTCDate() - daysBeforeLast, hours, minutes))
	}

	// the first, second, or third one counts on from the month's 1st
	const daysAfterFirst = (weekday - new Date(Date.UTC(year, month, 1)).getUTCDay() + 7) % 7
	const weeksAfterFirst = WEEKS_AFTER_FIRST[schedule.scheduledWeekOfMonth]
	return new Date(Date.UTC(year, month, 1 + daysAfterFirst + 7 * weeksAfterFirst, hours, minutes))
}

// the first monthly scheduled moment after a moment: the one of its own month, or else the next month's
function toNextMonthlyScheduledMoment(afterMs: number, schedule: InspectionSchedule): Date {
	const after = new Date(afterMs)
	const year = after.getUTCFullYear()
	const month = after.getUTCMonth()
	const monthMoment = toMonthlyScheduledMoment({ year, month, schedule })
	return monthMoment.getTime() > afterMs ? monthMoment : toMonthlyScheduledMoment({ year, month: month + 1, schedule })
}

/**
 * Whether an older Topic without a saved schedule or plan follows the monthly calendar.
 */
export function usesLegacyMonthlySchedule(inspectionKind: InspectionKind): boolean {
	return INSPECTION_KINDS[inspectionKind].frequencyDays >= MONTHLY_FREQUENCY_DAYS
}

/**
 * Whether a monthly Topic has a successful or running scheduled inspection this UTC month.
 */
export function hasReachedMonthlyInspectionLimit(options: InspectionScheduleOptions): boolean {
	return (
		effectiveInspectionFrequency(options) === "monthly" &&
		hasScheduledInspectionInMonth(options.inspectionHistory, options.now)
	)
}

/**
 * Returns how many scheduled Inspections the Topic still has before the UTC month ends.
 */
export function toScheduledInspectionCount(scheduleOptions: InspectionScheduleOptions): number {
	// a month that already has its scheduled Inspection holds no other
	if (hasReachedMonthlyInspectionLimit(scheduleOptions)) {
		return 0
	}

	// a Topic next due after the month ends has none left in it
	const { inspectionKind, now } = scheduleOptions
	const nextMonthStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
	const nextDueMs = toNextScheduledInspectionAt(scheduleOptions).getTime()
	if (nextDueMs >= nextMonthStartMs) {
		return 0
	}

	// Use the calendar for weekly forecasts, including a due retry and month boundaries.
	const { schedule } = scheduleOptions
	const frequency = effectiveInspectionFrequency(scheduleOptions)
	if (frequency === "weekly") {
		const after = Math.max(now.getTime(), nextDueMs)
		const following = weeklyMoment(after, schedule)
		return 1 + Math.max(0, Math.ceil((nextMonthStartMs - following) / (7 * DAY_MS)))
	}

	// a monthly kind has one, and a kind scheduled more often has one for each of its days left in the month
	if (frequency === "monthly") {
		return 1
	}
	const frequencyDays = INSPECTION_KINDS[inspectionKind].frequencyDays
	return 1 + Math.floor((nextMonthStartMs - 1 - Math.max(nextDueMs, now.getTime())) / (frequencyDays * DAY_MS))
}

/**
 * Prices each subject by weighted bytes and adds finishing costs. Tech Stack uses up to three complete totals.
 */
export function toInspectionEstimateCents({
	inspectionKind,
	inspectionModel,
	defaultInspectionModel,
	succeededInspectionCosts,
	inspectableBytes,
	scopeBytes,
}: {
	scopeBytes?: Record<string, number>
	inspectionKind: InspectionKind
	inspectionModel?: InspectionModel
	defaultInspectionModel: InspectionModel
	succeededInspectionCosts: SucceededInspectionCost[]
	inspectableBytes: number
}): number {
	// Price script and film work independently of source volume.
	const selectedInspectionModel = inspectionModel ?? toDefaultInspectionModel(inspectionKind, defaultInspectionModel)
	const defaultEstimateCents = toDefaultInspectionEstimateCents({
		inspectionKind,
		inspectableBytes,
		inspectionModel: selectedInspectionModel,
		defaultInspectionModel,
	})
	// Use complete package totals for Tech Stack.
	if (inspectionKind === "upgrades") {
		const completedCostsCents = succeededInspectionCosts
			.slice(0, 3)
			.map((completedInspectionCost) => completedInspectionCost.totalCostDollars * 100)
		return completedCostsCents.length
			? Math.max(MIN_INSPECTION_ESTIMATE_CENTS, Math.ceil(mean(completedCostsCents)))
			: defaultEstimateCents
	}
	// Price only the planned subjects at their expected sizes.
	const projectedSubjectBytes = projectInspectionBytes(inspectionKind, inspectableBytes)
	const selectedSubjectBytes = scopeBytes ?? projectedSubjectBytes
	const fixedEstimateCents = toDefaultInspectionEstimateCents({
		inspectionKind,
		inspectableBytes: 0,
		inspectionModel: selectedInspectionModel,
		defaultInspectionModel,
	})
	const priceSubjectBytes = (subjectBytes: number): number =>
		toPriceWeightedInspectionBytes(subjectBytes, selectedInspectionModel)
	// Compare work with completed reads on the same route.
	const projectedWeightedBytes = Object.values(projectedSubjectBytes).reduce(
		(weightedByteCount, subjectBytes) => weightedByteCount + priceSubjectBytes(subjectBytes),
		0,
	)
	const comparableInspections = succeededInspectionCosts
		.filter(
			(completedInspectionCost) =>
				completedInspectionCost.finderDollars !== undefined &&
				completedInspectionCost.subjectBytes &&
				Object.values(completedInspectionCost.subjectBytes).some((subjectBytes) => subjectBytes > 0) &&
				completedInspectionCost.finderDollars > 0 &&
				completedInspectionCost.totalCostDollars >= completedInspectionCost.finderDollars,
		)
		.slice(0, 3)
	// The fitted rate already includes overlapping areas per repository megabyte.
	if (!comparableInspections.length) {
		return Object.values(selectedSubjectBytes).some((bytes) => bytes > 0) ? defaultEstimateCents : fixedEstimateCents
	}
	const finishingCostsCents = comparableInspections.map(
		(completedInspectionCost) =>
			(completedInspectionCost.totalCostDollars - (completedInspectionCost.finderDollars ?? 0)) * 100,
	)
	// Learn one rate per shared subject, or use the complete aggregate of a known legacy roster.
	let estimatedCents = mean(finishingCostsCents)
	for (const [inspectionSubject, subjectBytes] of Object.entries(selectedSubjectBytes)) {
		if (!subjectBytes) {
			continue
		}
		// Recover a unit cost from each comparable read.
		const centsPerWeightedByte = comparableInspections.flatMap((completedInspectionCost) => {
			const previousSubjectBytes = completedInspectionCost.subjectBytes?.[inspectionSubject] ?? 0
			if (!previousSubjectBytes) {
				return []
			}
			// Keep measured zero-dollar subjects free.
			const subjectDollars = completedInspectionCost.subjectDollars?.[inspectionSubject]
			if (subjectDollars !== undefined && subjectDollars >= 0) {
				return [(100 * subjectDollars) / priceSubjectBytes(previousSubjectBytes)]
			}

			// Distribute legacy totals over their original subjects.
			const previousWeightedBytes = Object.values(completedInspectionCost.subjectBytes ?? {}).reduce(
				(weightedByteCount, priorSubjectBytes) => weightedByteCount + priceSubjectBytes(priorSubjectBytes),
				0,
			)
			return previousWeightedBytes ? [(100 * (completedInspectionCost.finderDollars ?? 0)) / previousWeightedBytes] : []
		})
		// Use the fitted rate for a subject absent from history.
		const defaultRate = projectedWeightedBytes
			? (defaultEstimateCents - fixedEstimateCents) / projectedWeightedBytes
			: 0
		const subjectRate = centsPerWeightedByte.length ? mean(centsPerWeightedByte) : defaultRate
		estimatedCents += priceSubjectBytes(subjectBytes) * subjectRate
	}
	// Round once after combining all subjects.
	return Math.max(MIN_INSPECTION_ESTIMATE_CENTS, Math.ceil(Number(estimatedCents.toFixed(6))))
}

// Preserve a documented per-kind mix when only the repository tree is available.
function projectInspectionBytes(inspectionKind: InspectionKind, inspectableBytes: number): Record<string, number> {
	const subjectFractions: Record<string, number> = {
		databaseQueries: 0.599,
		frontendRenderingAndBundle: 0.099,
		concurrencyAndJobs: 0.347,
		aiCalls: 0.122,
		capacityAndDeploys: 0.087,
		agentReadiness: 0.732,
		accessControl: 0.932,
		inputHandling: 0.932,
		cryptography: 0.538,
		configuration: 0.9,
		secrets: 0.925,
		injection: 0.888,
	}
	return Object.fromEntries(
		INSPECTION_KINDS[inspectionKind].subjects.map((subjectName) => [
			subjectName,
			Math.ceil(inspectableBytes * (subjectFractions[subjectName] ?? 1)),
		]),
	)
}

function mean(numbers: number[]): number {
	return numbers.reduce((runningTotal, sampleValue) => runningTotal + sampleValue, 0) / numbers.length
}

// whether a scheduled Inspection that succeeded or is under way started in a moment's UTC month
function hasScheduledInspectionInMonth(inspectionHistory: ScheduledInspectionHistoryRow[], moment: Date): boolean {
	return inspectionHistory.some(
		(inspection) =>
			inspection.trigger === "scheduled" &&
			inspection.status !== "failed" &&
			inspection.startedAt.getUTCFullYear() === moment.getUTCFullYear() &&
			inspection.startedAt.getUTCMonth() === moment.getUTCMonth(),
	)
}

// whether an Inspection is a scheduled one that failed
function isFailedScheduled(inspection: ScheduledInspectionHistoryRow): boolean {
	return inspection.trigger === "scheduled" && inspection.status === "failed"
}

// The first selected UTC weekday and time strictly after the previous start.
function weeklyMoment(after: number, schedule: InspectionSchedule): number {
	const date = new Date(after)
	const [hours = 0, minutes = 0] = schedule.scheduledTime.split(":").map(Number)
	const days = (daysOfWeek.indexOf(schedule.scheduledDayOfWeek) - date.getUTCDay() + 7) % 7
	const slot = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days, hours, minutes)
	return slot > after ? slot : slot + 7 * DAY_MS
}

// Retry at most once per scheduled slot. Ignore interleaved manual starts for retry identity.
function nextWeeklyInspection(history: ScheduledInspectionHistoryRow[], schedule: InspectionSchedule): Date {
	// the latest two scheduled Inspections, or the latest Inspection if none was scheduled
	const [latest, previous] = history.filter((entry) => entry.trigger === "scheduled")
	const anchor = latest ?? history[0]
	if (!anchor) {
		return new Date(0)
	}
	// retry a failed scheduled Inspection a day later unless it was the retry itself
	const start = anchor.startedAt.getTime()
	const retried =
		previous && isFailedScheduled(previous) && start < weeklyMoment(previous.startedAt.getTime(), schedule)
	if (latest && isFailedScheduled(latest) && !retried) {
		return new Date(start + SCHEDULED_RETRY_MS)
	}
	// otherwise the next weekly slot after the latest start
	return new Date(weeklyMoment(start, schedule))
}
