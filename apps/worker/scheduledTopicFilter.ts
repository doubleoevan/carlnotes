// the filter that selects the Topics scheduled for a Scan, each Topic's last completed Scan that the filter reads,
// and the frequency window it waits between Scans

import type { Frequency } from "@carlnotes/contracts/enums"
import { DAY_MS, isUtcWeekend } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, eq, inArray, isNotNull, isNull, lt, max, notExists, or, type SQL, sql } from "drizzle-orm"

/**
 * Returns the start of each Topic's last completed Scan, as a subquery that a query joins laterally to its Topics, so
 * the start is read once for a Topic however many times the query names it. A running Scan never spends the
 * frequency window, and neither does a failed Scan that was handed to Temporal but never picked up.
 */
// biome-ignore lint/nursery/useExplicitReturnType: drizzle's subquery type is generated, and naming it here would break on an upgrade
export function toLastCompletedScans() {
	return db
		.select({ startedAt: max(scans.startedAt).as("last_completed_scan_started_at") })
		.from(scans)
		.where(
			sql`${scans.topicId} = ${topics.id} and ${scans.status} <> 'running' and not (${scans.status} = 'failed' and ${scans.dispatchedAt} is not null and ${scans.pickedUpAt} is null)`,
		)
		.as("last_completed_scans")
}

/**
 * Returns the filter that selects the Topics scheduled for a Scan now, given the start of each Topic's last completed
 * Scan.
 * A Topic is scheduled if it has no completed Scan, or if its last completed Scan is older than its frequency window.
 * A failed Scan counts as completed.
 * A scanned weekdays Topic is never scheduled on a UTC weekend, and an inspection Topic or a closing account's Topic is
 * never scheduled.
 */
export function toScheduledTopicFilter(
	now: Date,
	lastCompletedScanStartedAt: SQL.Aliased<Date | null>,
): SQL | undefined {
	// select a Topic never scanned or last scanned longer ago than its frequency window.
	// a scanned weekdays Topic skips the weekend
	const scheduledDailyFrequencies = isUtcWeekend(now) ? ["daily" as const] : ["daily" as const, "weekdays" as const]
	const scheduledFrequencyFilter = or(
		isNull(lastCompletedScanStartedAt),
		and(
			eq(topics.frequency, "weekly"),
			lt(lastCompletedScanStartedAt, new Date(now.getTime() - frequencyWindowMs("weekly"))),
		),
		and(
			inArray(topics.frequency, scheduledDailyFrequencies),
			lt(lastCompletedScanStartedAt, new Date(now.getTime() - frequencyWindowMs("daily"))),
		),
	)

	// a closing account's Topics wait for its close to delete them, so none of them is scheduled
	const openOwnerFilter = notExists(
		db
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.id, topics.ownerId), isNotNull(users.closingAt))),
	)

	// an inspection Topic runs Inspections on its own schedule and never a Scan
	return and(isNull(topics.inspectionKind), openOwnerFilter, scheduledFrequencyFilter)
}

// how long a Topic's frequency keeps it from re-scanning. daily and weekdays rescan after a day, weekly after a week
export function frequencyWindowMs(frequency: Frequency): number {
	return frequency === "weekly" ? 7 * DAY_MS : DAY_MS
}
