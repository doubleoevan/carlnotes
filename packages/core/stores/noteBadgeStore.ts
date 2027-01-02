// the unread note counts the poll last read, plus the notes opened this session that already cleared
import { fetchNoteBadges } from "@carlnotes/client/noteClient"
import type { NoteBadge, NotePageTotal } from "@carlnotes/contracts/notes"
import { useEffect, useSyncExternalStore } from "react"
import { toStoreListeners } from "./storeListeners"

// the notes opened this session, which clear their badge before the next poll confirms it
const openedNoteIds = new Set<string>()
const readTokens = new Map<string, number>()
let nextReadToken = 0
let accountId: string | null = null
let generation = 0
// what the poll last read
let noteBadges: NoteBadge[] = []
let pageTotals: NotePageTotal[] = []
let nextCursor: string | null = null
let firstPageSnapshot: string | undefined
// Share one detail request across visible rows.
let detailReaderCount = 0
let badgeVersion = 0
let loadingVersion: number | undefined
const { publish, useStoreVersion, subscribe } = toStoreListeners()
const currentBadgeVersion = () => badgeVersion

/**
 * Marks a note opened, which clears its badges everywhere they show.
 */
export function markNoteOpened(noteId: string): number {
	const token = ++nextReadToken
	readTokens.set(noteId, token)
	openedNoteIds.add(noteId)
	publish()
	return token
}

/**
 * Resets account-owned counts and invalidates requests from the previous account.
 */
export function resetNoteBadges(nextAccountId: string | null): number {
	// the new account's generation, with the previous account's badges and marks cleared
	accountId = nextAccountId
	generation += 1
	noteBadges = []
	pageTotals = []
	firstPageSnapshot = undefined
	nextCursor = null
	badgeVersion++
	// Clear tentative reads from the previous account.
	openedNoteIds.clear()
	readTokens.clear()
	publish()
	return generation
}

/**
 * Checks a captured request lifetime before it updates shared counts.
 */
export function isNoteBadgeAccount(userId: string, expectedGeneration?: number): boolean {
	return accountId === userId && (expectedGeneration === undefined || expectedGeneration === generation)
}

/**
 * Captures the current account lifetime for an acknowledgement or badge refresh.
 */
export function toNoteBadgeGeneration(): number {
	return generation
}

/**
 * Releases tentative suppression after acknowledgement/refetch or failure, never suppressing future edits forever.
 */
export function settleNoteOpened(noteId: string, token: number): void {
	if (readTokens.get(noteId) !== token) {
		return
	}
	readTokens.delete(noteId)
	openedNoteIds.delete(noteId)
	publish()
}

/**
 * Replaces the note badge counts with what the poll last read.
 */
export function setNoteBadges(
	updatedNoteBadges: NoteBadge[],
	totals?: NotePageTotal[],
	cursor?: string | null,
	version?: string,
): void {
	// Older clients and stories can supply a complete list without totals.
	const updatedTotals = totals ?? updatedNoteBadges.map((badge) => ({ ...badge, noteCount: 1 }))
	const snapshot = JSON.stringify([updatedNoteBadges, updatedTotals, cursor ?? null, version])
	if (firstPageSnapshot === snapshot) {
		// Resume a failed continuation only while a reader still needs the details.
		if (detailReaderCount > 0) {
			void loadNoteBadgeDetails(hasDetailReader)
		}
		return
	}
	firstPageSnapshot = snapshot

	// Invalidate any active detail read before publishing a different page.
	noteBadges = [...updatedNoteBadges]
	pageTotals = updatedTotals
	nextCursor = cursor ?? null
	badgeVersion++

	// Release a local mark only after a complete read confirms that the note is gone.
	if (!nextCursor) {
		for (const noteId of openedNoteIds) {
			if (!updatedNoteBadges.some((badge) => badge.noteId === noteId)) {
				openedNoteIds.delete(noteId)
			}
		}
	}
	// Notify rows after removing stale marks.
	publish()
}

/** Load names and row counts when someone opens a badge list or the notes table. */
export async function loadNoteBadgeDetails(shouldContinue: () => boolean = () => true): Promise<void> {
	// Share a single walk among all the mounted rows and invalidate it on account changes or refresh.
	if (!nextCursor || loadingVersion === badgeVersion) {
		return
	}
	const version = badgeVersion
	loadingVersion = version
	try {
		// Ignore any continuation that arrived after the account or first page changed.
		while (nextCursor && version === badgeVersion && shouldContinue()) {
			const cursor: string = nextCursor
			const page = await fetchNoteBadges(cursor)
			if (version !== badgeVersion || cursor === page.nextCursor) {
				return
			}

			// Preserve grouped totals while the list fills in.
			noteBadges.push(...page.badges)
			nextCursor = page.nextCursor ?? null
			publish()
		}
	} catch {
		// Keep the counts and retry on the next foreground read or open.
	} finally {
		if (loadingVersion === version) {
			loadingVersion = undefined
		}
	}
}

type PageIdentity = Pick<NotePageTotal, "teamId" | "topicId" | "teamIds">
export type NoteTotals = Pick<NotePageTotal, "noteCount" | "unreadEdits" | "unreadComments">

// Sum each eligible page once and subtract only the opened notes awaiting acknowledgement.
function sumNoteTotals(matches: (page: PageIdentity) => boolean): NoteTotals {
	const totals = { unreadEdits: 0, unreadComments: 0, noteCount: 0 }
	// Count each matching group before applying local reads.
	for (const page of pageTotals) {
		if (matches(page)) {
			totals.unreadEdits += page.unreadEdits
			totals.unreadComments += page.unreadComments
			totals.noteCount += page.noteCount
		}
	}

	// The individual counts come from the same account's latest detail read.
	for (const badge of noteBadges) {
		if (openedNoteIds.has(badge.noteId) && matches(badge)) {
			// Remove the same counts shown on the opened row.
			totals.unreadEdits -= badge.unreadEdits
			totals.unreadComments -= badge.unreadComments
			totals.noteCount--
		}
	}
	return totals
}

// Sum only the groups each menu row owns.
export function useNoteTotals(group: "all" | "topic" | "team"): NoteTotals {
	useStoreVersion()
	return sumNoteTotals((page) => group === "all" || (group === "topic" ? page.topicId !== null : page.teamId !== null))
}

// Keep the page count accurate even if its notes have not loaded yet.
export function usePageNoteTotals(topicId: string | null, teamId: string | undefined): NoteTotals {
	useStoreVersion()
	return sumNoteTotals((page) =>
		topicId ? page.topicId === topicId : teamId !== undefined && page.teamIds.includes(teamId),
	)
}

function toCount(matches: (page: PageIdentity) => boolean): number {
	const { unreadEdits, unreadComments } = sumNoteTotals(matches)
	return unreadEdits + unreadComments
}

/**
 * The unread badges waiting on one page. A topic id shows its topic badges.
 * A team id shows its team's notes and the notes on every topic of the team.
 */
export function toPageNoteBadges(topicId: string | null, teamId: string | undefined): NoteBadge[] {
	return noteBadges.filter(
		(badge) =>
			!openedNoteIds.has(badge.noteId) &&
			(topicId ? badge.topicId === topicId : teamId !== undefined && badge.teamIds.includes(teamId)),
	)
}

/** The unread note badges waiting on one page, with each note's unread edits and comments. */
export function usePageNoteBadges(topicId: string | null, teamId: string | undefined): NoteBadge[] {
	useStoreVersion()
	return toPageNoteBadges(topicId, teamId)
}

/**
 * The unread note count waiting on a topic, its edits and comments summed.
 */
export function toTopicNoteCount(topicId: string): number {
	return toCount((badge) => badge.topicId === topicId)
}

/**
 * Every unread note count the user has, across topics and teams alike.
 */
export function toAllNoteCount(): number {
	return toCount(() => true)
}

/**
 * Every unread note count waiting on team-page notes.
 */
export function toAllTeamNoteCount(): number {
	return toCount((badge) => badge.teamId !== null)
}

/**
 * One note's two numbers, kept separate for the note's own row. Zeroes for a note with nothing waiting.
 */
export function toNoteBadge(noteId: string): { unreadEdits: number; unreadComments: number } {
	const noteBadge = openedNoteIds.has(noteId) ? undefined : noteBadges.find((badge) => badge.noteId === noteId)
	return { unreadEdits: noteBadge?.unreadEdits ?? 0, unreadComments: noteBadge?.unreadComments ?? 0 }
}

/** Reads every unread note badge the user has, with the notes opened this session left out. */
export function useAllNoteBadges(): NoteBadge[] {
	useStoreVersion()
	return noteBadges.filter((noteBadge) => !openedNoteIds.has(noteBadge.noteId))
}

function hasDetailReader(): boolean {
	return detailReaderCount > 0
}

/** Request detail pages only while individual notes or their names are visible. */
export function useNoteBadgeDetails(): void {
	const expectedVersion = useSyncExternalStore(subscribe, currentBadgeVersion, currentBadgeVersion)
	useEffect(() => {
		detailReaderCount++
		if (expectedVersion === badgeVersion) {
			void loadNoteBadgeDetails(hasDetailReader)
		}
		// Stop before requesting another page after the last row closes.
		return () => {
			detailReaderCount--
		}
	}, [expectedVersion])
}

/** One note's two numbers. */
export function useNoteBadge(noteId: string): { unreadEdits: number; unreadComments: number } {
	useStoreVersion()
	useNoteBadgeDetails()
	return toNoteBadge(noteId)
}
