// values turned into the text a user sees: dates, durations, money, sizes, and counts

import { UNKNOWN_CASE } from "@carlnotes/contracts/enums"
import { toCountLabel, toCountNoun } from "@carlnotes/contracts/text"
import { DAY_MS } from "@carlnotes/contracts/time"
import type { TopicDetails, TopicScan } from "@carlnotes/contracts/topics"
import type { UpdatesFinding } from "@carlnotes/contracts/updates"

// the label of a button that has Carl write or draw something again: an image, a discussion, or a take
export const REGENERATE_LABEL = "Regenerate"

/**
 * An ISO date as its month and year: Jul 2026. Empty for a null date.
 */
export function toMonthYearLabel(dateString: string | null): string {
	if (!dateString) {
		return ""
	}
	return new Date(dateString).toLocaleDateString(undefined, { month: "short", year: "numeric" })
}

/**
 * An ISO date in the local time zone's short numeric form, such as 10/23/2026. "None" for a null date.
 */
export function toDateLabel(dateString: string | null): string {
	return dateString ? new Date(dateString).toLocaleDateString() : "None"
}

/**
 * An ISO date as its month and day, Oct 22, in the local time zone, or in UTC so the day never shifts with the zone.
 */
export function toMonthDayLabel(dateString: string, { timeZone }: { timeZone?: "UTC" } = {}): string {
	return new Date(dateString).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone })
}

/**
 * Formats a Scan's completion time, or its start while running, in the local time zone.
 */
export function toScanTimestamp(scan: Pick<TopicScan, "finishedAt" | "startedAt">): string {
	// use the same date and time in both Brew diaries
	const scannedAt = scan.finishedAt ?? scan.startedAt
	const formattedTime = new Date(scannedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
	const time = formattedTime.toLowerCase().replace(/\s+/g, " ")
	return `${toMonthDayLabel(scannedAt)} · ${time}`
}

/**
 * The short age label for an ISO date: today, 3d, 2w, 5mo, or 2y. Empty for a null date.
 */
export function toAgeLabel(dateString: string | null): string {
	if (!dateString) {
		return ""
	}
	// bucket the elapsed days into the coarsest readable unit
	const elapsedDayCount = Math.floor((Date.now() - new Date(dateString).getTime()) / DAY_MS)
	if (elapsedDayCount < 1) {
		return "today"
	}
	// days, then weeks
	if (elapsedDayCount < 7) {
		return `${elapsedDayCount}d`
	}
	if (elapsedDayCount < 30) {
		return `${Math.floor(elapsedDayCount / 7)}w`
	}
	// months, then years
	if (elapsedDayCount < 365) {
		return `${Math.floor(elapsedDayCount / 30)}mo`
	}
	return `${Math.floor(elapsedDayCount / 365)}y`
}

/**
 * The milliseconds between a scan's start and finish. Null while it has no finish time yet.
 */
export function durationMsBetween(startedAt: string, finishedAt: string | null): number | null {
	return finishedAt === null ? null : new Date(finishedAt).getTime() - new Date(startedAt).getTime()
}

/**
 * A short duration label from milliseconds: 45s, 3 min, or 4.4 min. Empty for a null, non-finite, or negative span.
 */
export function toDurationLabel(milliseconds: number | null): string {
	// a missing, non-finite, or negative span renders as nothing
	if (milliseconds === null || !Number.isFinite(milliseconds) || milliseconds < 0) {
		return ""
	}
	// under a minute reads in whole seconds, floored so a near-minute span never rounds up into the minute format
	if (milliseconds < 60_000) {
		return `${Math.floor(milliseconds / 1000)}s`
	}
	// otherwise minutes to one decimal, dropping a trailing .0 so whole minutes read cleanly
	const minutes = Math.round((milliseconds / 60_000) * 10) / 10
	return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} min`
}

/**
 * Returns a dollar label from an amount: $0.15, $1.20, $1,155.15. Null, NaN, or a missing value all read as $0.00.
 */
export function toDollarLabel(dollars: number | null): string {
	// coerce null or a non-number (seed rows have no cost) to zero before formatting
	const amount = Number.isFinite(dollars) ? (dollars as number) : 0
	return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * A duration label to one decimal under ten seconds, as in "0.4s" and "3.2s", and toDurationLabel's from ten seconds up.
 */
export function toExactDurationLabel(milliseconds: number | null): string {
	if (milliseconds !== null && Number.isFinite(milliseconds) && milliseconds >= 0 && milliseconds < 10_000) {
		return `${(milliseconds / 1000).toFixed(1)}s`
	}
	return toDurationLabel(milliseconds)
}

/**
 * A dollar label precise enough for a sub-cent cost: "$0" for zero, three decimals under a dollar, and two from a dollar
 * up.
 */
export function toExactDollarLabel(dollars: number | null): string {
	const amount = Number.isFinite(dollars) ? (dollars as number) : 0
	if (amount === 0) {
		return "$0"
	}
	return `$${amount.toFixed(amount < 1 ? 3 : 2)}`
}

/**
 * A dollar label from a cents figure: $0.15, $12.00. An em dash for an unavailable (null) value.
 */
export function toCentsLabel(cents: number | null): string {
	return cents === null ? "—" : toDollarLabel(cents / 100)
}

/**
 * A dollar label from a cents figure, in whole dollars if it has no cents, as in $65 or $3,000, and to the cent
 * otherwise.
 */
export function toWholeDollarLabel(cents: number): string {
	return cents % 100 === 0 ? `$${(cents / 100).toLocaleString("en-US")}` : toCentsLabel(cents)
}

/**
 * A share of a whole as a rounded percent: 0.6 is 60.
 */
export function toSharePercent(share: number): number {
	return Math.round(share * 100)
}

/**
 * A share of a whole as a rounded percent label: 0.6 is 60%.
 */
export function toSharePercentLabel(share: number): string {
	return `${toSharePercent(share)}%`
}

/**
 * A 12-hour label from a "HH:MM" 24-hour time, the hour unpadded the way a clock reads it: "9:00 AM".
 */
export function toTimeLabel(time: string): string {
	const [hours = 0, minutes = 0] = time.split(":").map(Number)
	return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
}

/**
 * The schedule sentence for a topic's frequency, time, and (for weekly) day: "Daily at 9:00 AM",
 * "Weekly on Monday at 9:00 AM".
 */
export function toScheduleLabel(
	frequency: TopicDetails["frequency"],
	scheduledTime: string,
	scheduledDayOfWeek: TopicDetails["scheduledDayOfWeek"],
): string {
	const time = toTimeLabel(scheduledTime)
	// an unknown frequency names the time alone
	if (frequency === UNKNOWN_CASE) {
		return `Scheduled at ${time}`
	}

	// only weekly includes a day, capitalized for display, and left off for an unknown day
	if (frequency === "weekly") {
		return scheduledDayOfWeek === UNKNOWN_CASE
			? `Weekly at ${time}`
			: `Weekly on ${capitalize(scheduledDayOfWeek)} at ${time}`
	}
	return `${capitalize(frequency)} at ${time}`
}

/**
 * A word with its first letter capitalized, for display.
 */
export function capitalize(word: string): string {
	return word.charAt(0).toUpperCase() + word.slice(1)
}

/**
 * A count of Brews with the right plural
 */
export function toBrewsWord(count: number): string {
	return toCountNoun(count, "Brew")
}

/**
 * The file size a base64 data url limit allows, for the toast that names it.
 */
export function toDataUrlSizeLabel(maxChars: number): string {
	// base64 writes every 3 bytes as 4 characters, so the file a limit allows is three quarters of it
	return toBytesLabel(Math.floor((maxChars * 3) / 4))
}

// human-readable bytes for the attributed-storage column and the admin page's storage total
export function toBytesLabel(bytes: number): string {
	if (bytes < 1024) {
		return `${bytes} B`
	}
	// step up through the units until the value fits under 1024
	const units = ["KB", "MB", "GB", "TB"]
	let size = bytes / 1024
	let unitIndex = 0
	while (size >= 1024 && unitIndex < units.length - 1) {
		size /= 1024
		unitIndex += 1
	}

	// one decimal reads cleanly at every unit
	return `${size.toFixed(1)} ${units[unitIndex]}`
}

/**
 * Returns a number of seconds as minutes and seconds, with the hours if there are any, such as 3:50 or 1:02:03.
 */
export function toClockLabel(totalSeconds: number): string {
	// split the seconds into whole hours, minutes, and seconds
	const wholeSeconds = Math.max(0, Math.floor(totalSeconds))
	const hours = Math.floor(wholeSeconds / 3600)
	const minutes = Math.floor((wholeSeconds % 3600) / 60)
	const paddedSeconds = String(wholeSeconds % 60).padStart(2, "0")
	return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${paddedSeconds}` : `${minutes}:${paddedSeconds}`
}

/**
 * Returns a podcast episode's duration in whole minutes, such as 28 min. Never less than 1 min.
 */
export function toPodcastEpisodeDurationLabel(durationSeconds: number | null): string {
	return `${Math.max(1, Math.round((durationSeconds ?? 0) / 60))} min`
}

/**
 * Returns the day that a podcast episode published, such as Sep 25, in the local time zone. Empty for a null date.
 */
function toPodcastEpisodeDateLabel(publishedAt: string | null): string {
	return publishedAt ? toMonthDayLabel(publishedAt) : ""
}

/**
 * Returns a podcast episode's number and title, such as E14 · The quiet burrs. A recording with no number, as a Topic
 * Post's discussion is, reads as its title alone.
 */
export function toPodcastEpisodeTitleLabel(podcastEpisode: {
	episodeNumber: number | null
	title: string | null
}): string {
	// a recording with no number reads as its title
	if (podcastEpisode.episodeNumber === null) {
		return podcastEpisode.title ?? ""
	}
	return `E${podcastEpisode.episodeNumber} · ${podcastEpisode.title}`
}

/**
 * Returns a podcast episode's publish day and its duration, such as Oct 3 and 24 min.
 */
export function toPodcastEpisodeDayAndDurationLabels(podcastEpisode: {
	publishedAt: string | null
	durationSeconds: number | null
}): string[] {
	return [
		toPodcastEpisodeDateLabel(podcastEpisode.publishedAt),
		toPodcastEpisodeDurationLabel(podcastEpisode.durationSeconds),
	]
}

/**
 * Returns a podcast episode's day, duration, and chapter count, such as Nov 8 · 35 min · 15 chapters as labels.
 */
export function toPodcastEpisodeDayDurationAndChapterLabels(podcastEpisode: {
	publishedAt: string | null
	durationSeconds: number | null
	chapterCount: number
}): string[] {
	return [...toPodcastEpisodeDayAndDurationLabels(podcastEpisode), toCountLabel(podcastEpisode.chapterCount, "chapter")]
}

/**
 * Returns a pasted text attachment's length, such as 12,480 chars.
 */
export function toCharacterCountLabel(text: string): string {
	return `${text.length.toLocaleString()} chars`
}

/**
 * Returns how long a list's Finding takes, such as "8 min read" or "12 min watch". The label is at least one minute.
 */
export function toReadingTimeLabel({
	readingMinutes,
	resourceKind,
}: Pick<UpdatesFinding, "readingMinutes" | "resourceKind">): string {
	return `${Math.max(1, Math.round(readingMinutes))} min ${resourceKind === "unknown" ? "read" : resourceKind}`
}

// the label of the control that stops a running Scan
export const STOP_SCAN_LABEL = "Stop this Brew"

// the label of a running Scan
export const SCAN_RUNNING_LABEL = "Carl is Brewing…"

/**
 * A section's count with its noun, for the far right of the section's title. Nothing for a count of zero, and nothing
 * for a count that is not known yet.
 */
export function toSectionCountLabel(count: number | null | undefined, noun: string): string | undefined {
	return count ? toCountLabel(count, noun) : undefined
}

/**
 * Returns the name a topic's owner column shows and sorts by: its team's, or else its owner's username.
 */
export function toTopicOwnerName(row: { team: { name: string } | null; owner: { username: string } }): string {
	return row.team?.name ?? row.owner.username
}
/**
 * Formats the difference between an estimate and the remaining Budget.
 */
export function toInspectionOverageLabel(overBudgetCents: number): string {
	return `${toCentsLabel(overBudgetCents)} over your remaining Budget`
}
