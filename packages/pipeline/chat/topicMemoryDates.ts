import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { matchesTopicMemoryDate, type TopicMemoryMatch, type TopicMemoryQuery } from "../selectTopicMemories"

type HistoryDateRange = Pick<TopicMemoryQuery, "dateField" | "from" | "to">
type CalendarPeriod = { firstDay: string; lastDay: string }

// require a complete date token so an invalid day never becomes an unrestricted year
const MONTH_NAMES = "january february march april may june july august september october november december".split(" ")
const PAST_PERIOD = "(?:yesterday|last (?:week|month|year))"
const CALENDAR_PERIOD = String.raw`(?:${PAST_PERIOD}|today|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{4}(?:-\d{1,2}){0,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (?:\d{1,2},? )?\d{4})\b(?![/-]\d)`
const HISTORY_PERIOD = new RegExp(
	String.raw`\b(?:(before|prior to|earlier than|after|later than|since|from|through|until|as of|up to|by|between|on|in|during|or)\s+|(?=${PAST_PERIOD}\b|${CALENDAR_PERIOD}\s+or\b))(${CALENDAR_PERIOD})(?:\s+(?:to|and|through|until)\s+(${CALENDAR_PERIOD}))?`,
	"gi",
)

// resolve calendar words in UTC on the same clock as Topic Memory dates
function toRelativePeriod(periodText: string): CalendarPeriod {
	const currentUtcDate = new Date()
	const currentUtcYear = currentUtcDate.getUTCFullYear()
	const currentUtcMonth = currentUtcDate.getUTCMonth()
	if (periodText === "last year") {
		return { firstDay: `${currentUtcYear - 1}-01-01`, lastDay: `${currentUtcYear - 1}-12-31` }
	}
	// use complete months and weeks, including across a year boundary
	if (periodText === "last month") {
		return {
			firstDay: toUtcDay(new Date(Date.UTC(currentUtcYear, currentUtcMonth - 1, 1))),
			lastDay: toUtcDay(new Date(Date.UTC(currentUtcYear, currentUtcMonth, 0))),
		}
	}
	if (periodText === "last week") {
		const daysSinceMonday = (currentUtcDate.getUTCDay() + 6) % 7
		const thisMondayMs = currentUtcDate.getTime() - daysSinceMonday * DAY_MS
		return {
			firstDay: toUtcDay(new Date(thisMondayMs - 7 * DAY_MS)),
			lastDay: toUtcDay(new Date(thisMondayMs - DAY_MS)),
		}
	}
	// match a single named day exactly
	const namedDay = toUtcDay(periodText === "today" ? currentUtcDate : new Date(currentUtcDate.getTime() - DAY_MS))
	return { firstDay: namedDay, lastDay: namedDay }
}

// normalize both ends of the reader's period without guessing a missing day
function toCalendarPeriod(periodText: string): CalendarPeriod | undefined {
	if (/^(?:today|yesterday|last )/i.test(periodText)) {
		return toRelativePeriod(periodText.toLowerCase())
	}
	// decline ambiguous numeric month and day order
	if (periodText.includes("/")) {
		return
	}
	// parse named months and ISO periods to the same precision
	const namedMonth = /^([a-z]+)\.? (?:(\d{1,2}),? )?(\d{4})$/i.exec(periodText)
	const [yearText, monthText, dayText] = periodText.split("-")
	const periodYear = Number(namedMonth?.[3] ?? yearText)
	const periodMonth = namedMonth
		? MONTH_NAMES.findIndex(
				(monthName) =>
					monthName === namedMonth[1]?.toLowerCase() || monthName.slice(0, 3) === namedMonth[1]?.toLowerCase(),
			) + 1
		: Number(monthText ?? 1)
	const periodDay = Number(namedMonth?.[2] ?? dayText ?? 1)
	// reject days the calendar would roll into the next month
	const periodStartDate = new Date(Date.UTC(periodYear, periodMonth - 1, periodDay))
	if (
		periodStartDate.getUTCFullYear() !== periodYear ||
		periodStartDate.getUTCMonth() !== periodMonth - 1 ||
		periodStartDate.getUTCDate() !== periodDay
	) {
		return
	}

	// keep an exact day, a whole month or a whole year
	const firstPeriodDay = toUtcDay(periodStartDate)
	const hasExactDay = !!(dayText || namedMonth?.[2])
	const lastPeriodMonth = monthText || namedMonth ? periodMonth : 12
	const lastPeriodDay = hasExactDay ? firstPeriodDay : toUtcDay(new Date(Date.UTC(periodYear, lastPeriodMonth, 0)))
	return { firstDay: firstPeriodDay, lastDay: lastPeriodDay }
}

function toHistoryDateRange(periodMatch: RegExpExecArray): HistoryDateRange | undefined {
	const [, periodRelation, periodText, endPeriodText] = periodMatch
	const firstPeriod = periodText && toCalendarPeriod(periodText)
	const lastPeriod = endPeriodText ? toCalendarPeriod(endPeriodText) : firstPeriod
	if (!firstPeriod || !lastPeriod || firstPeriod.firstDay > lastPeriod.lastDay) {
		return
	}
	// exclude the entire boundary period for strict comparisons
	switch (periodRelation?.toLowerCase()) {
		case "before":
		case "prior to":
		case "earlier than":
			return { to: toUtcDay(new Date(Date.parse(firstPeriod.firstDay) - DAY_MS)) }
		case "after":
		case "later than":
			return { from: toUtcDay(new Date(Date.parse(firstPeriod.lastDay) + DAY_MS)) }
		// apply inclusive start and end dates to named calendar periods
		case "since":
		case "from":
			return { from: firstPeriod.firstDay, to: endPeriodText ? lastPeriod.lastDay : undefined }
		// include the final possible day for an upper bound
		case "through":
		case "until":
		case "as of":
		case "up to":
		case "by":
			return { to: firstPeriod.lastDay }
		// require both limits for an explicit interval
		case "between":
			return endPeriodText ? { from: firstPeriod.firstDay, to: lastPeriod.lastDay } : undefined
	}
	// include the whole period for an exact day, month, year or bare alternative
	return { from: firstPeriod.firstDay, to: lastPeriod.lastDay }
}

type HistoryDateField = NonNullable<TopicMemoryQuery["dateField"]>

// carry the field named in the first bound to the next one unless it specifies another
function toHistoryDateField(clauseStart: string, previousDateField: HistoryDateField): HistoryDateField {
	const observationOrder = /\b(first|last) (?:observed|recorded|seen|saw)\b/i.exec(clauseStart)?.[1]?.toLowerCase()
	if (observationOrder) {
		return observationOrder === "first" ? "firstObserved" : "lastObserved"
	}
	return /\bevent\b/i.test(clauseStart) ? "event" : previousDateField
}

/**
 * Enforces an explicit calendar limit independently of a writer's narrower tool filters.
 */
export function toHistoryDateFilter(historyQuestion: string): ((topicMemory: TopicMemoryMatch) => boolean) | undefined {
	// keep alternatives separate and intersect only the limits within each alternative
	const alternativeDateRanges: HistoryDateRange[][] = []
	let requiredDateRanges: HistoryDateRange[] = []
	let previousPeriodEnd = 0
	let historyDateField: HistoryDateField = "event"
	// start a new set of limits after each explicit alternative
	for (const periodMatch of historyQuestion.matchAll(HISTORY_PERIOD)) {
		const isBareAlternative = periodMatch[1]?.toLowerCase() === "or"
		if (isBareAlternative && !requiredDateRanges.length) {
			continue
		}
		// group only alternatives that have an earlier date to compare
		const clauseStart = historyQuestion.slice(previousPeriodEnd, periodMatch.index)
		previousPeriodEnd = periodMatch.index + periodMatch[0].length
		if (!requiredDateRanges.length || /\bor\b/i.test(clauseStart) || isBareAlternative) {
			requiredDateRanges = []
			alternativeDateRanges.push(requiredDateRanges)
		}

		// refuse an invalid range even when another part of the question could match
		const historyDateRange = toHistoryDateRange(periodMatch)
		if (!historyDateRange) {
			return () => false
		}
		historyDateField = toHistoryDateField(clauseStart, historyDateField)
		requiredDateRanges.push({ ...historyDateRange, dateField: historyDateField })
	}

	// keep unbounded history on the ordinary ranking path
	if (!alternativeDateRanges.length) {
		return
	}
	return (topicMemory) =>
		alternativeDateRanges.some((alternativeRanges) =>
			alternativeRanges.every((historyDateRange) => matchesTopicMemoryDate(topicMemory, historyDateRange)),
		)
}
