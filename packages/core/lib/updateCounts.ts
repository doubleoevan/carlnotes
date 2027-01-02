// the update count, its labels for a screen reader, and the groups that a tooltip or a long-press sheet lists
// it sums chat mentions, Comment Mentions, note changes, topic invitations, new Transfer Offers, and open reports

import type { ChatMention } from "@carlnotes/contracts/chat"
import { toChatMentionCount } from "@carlnotes/contracts/chat"
import type { UnseenCommentMention } from "@carlnotes/contracts/commentMentions"
import type { UnknownCase } from "@carlnotes/contracts/enums"
import type { TopicInviteBadge } from "@carlnotes/contracts/invites"
import { type NoteBadge, toNoteCount } from "@carlnotes/contracts/notes"
import { toCountLabel, toCountNoun } from "@carlnotes/contracts/text"
import type { TransferNotice, TransferOfferOutcome } from "@carlnotes/contracts/topicTransfers"
import { toNoteChangeLabel } from "./noteBadges"
import { CARL_NAME } from "./socialLabels"
import { toInspectionKindNamesText } from "./topicTransfer"

// how many lines a group lists before folding the rest into a count
const LISTED_UPDATE_LINE_COUNT = 4

// a run of text in an update line, keyed by where it starts. a label names a user, topic, team, or note and draws bold
type UpdateLinePart = { key: string; text: string; isLabel: boolean }
// one line of a group, keyed by the thing it names
export type UpdateLine = { key: string; parts: UpdateLinePart[] }
// one waiting group: its heading and its lines
export type UpdateSection = { heading: string; lines: UpdateLine[]; totalLineCount?: number }

// the groups a badge sums. only an admin has open reports, and a badge with no thread counts no Comment Mention
export type UpdateBadges = {
	chatMentions: ChatMention[]
	chatMentionCount?: number
	commentMentions?: UnseenCommentMention[]
	noteBadges: NoteBadge[]
	noteTotals?: import("../stores/noteBadgeStore").NoteTotals
	invites: TopicInviteBadge[]
	// the Transfer Offers on Activity. the count includes only the new offers
	transferNotices?: TransferNotice[]
	topicInviteCount?: number
	openReportCount?: number
}

/**
 * Returns the badge's count: the sum of the chat mentions, Comment Mentions, note changes, topic invitations, new
 * Transfer Offers, and open reports.
 */
export function toUpdateCount({
	chatMentions,
	chatMentionCount = toChatMentionCount(chatMentions),
	commentMentions = [],
	noteBadges,
	noteTotals,
	invites,
	transferNotices = [],
	topicInviteCount = invites.length,
	openReportCount = 0,
}: UpdateBadges): number {
	// combine mentions and unread notes
	return (
		chatMentionCount +
		commentMentions.length +
		(noteTotals ? noteTotals.unreadComments + noteTotals.unreadEdits : toNoteCount(noteBadges)) +
		// include invitations, Transfer Offers and open reports
		topicInviteCount +
		transferNotices.filter(({ isNew }) => isNew).length +
		openReportCount
	)
}

/**
 * Labels a Comment Mention badge.
 */
export function toCommentMentionLabel(commentMentionCount: number): string {
	return commentMentionCount === 1 ? "1 hot take mention" : `${commentMentionCount} hot take mentions`
}

/**
 * Labels a topic invitation badge.
 */
export function toTopicInviteLabel(inviteCount: number): string {
	return inviteCount === 1 ? "1 topic invite" : `${inviteCount} topic invites`
}

/**
 * Labels a summed badge with each waiting group's own heading, in the order the groups are listed.
 */
export function toUpdateLabel(updateBadges: UpdateBadges): string {
	return toUpdateSections(updateBadges)
		.map((section) => section.heading)
		.join(", ")
}

/**
 * Returns what a screen reader hears on a badge: the shown count, then each waiting group's own label.
 */
export function toUpdateAccessibleLabel(updateBadges: UpdateBadges): string {
	return ` ${toCountNoun(toUpdateCount(updateBadges), "update")}, ${toUpdateLabel(updateBadges)}`
}

/**
 * Returns a menu trigger's accessible name: its own name, then each waiting group's label.
 */
export function toMenuTriggerLabel(menuLabel: string, updateBadges: UpdateBadges): string {
	return [menuLabel, toUpdateLabel(updateBadges)].filter(Boolean).join(", ")
}

/**
 * Lists the waiting groups under their own headings: chats, Comment Mentions, notes, invitations, new Transfer Offers,
 * and open reports. It skips an empty group, and open reports have no lines.
 */
export function toUpdateSections({
	chatMentions,
	chatMentionCount = toChatMentionCount(chatMentions),
	commentMentions = [],
	noteBadges,
	noteTotals,
	invites,
	transferNotices = [],
	topicInviteCount = invites.length,
	openReportCount = 0,
}: UpdateBadges): UpdateSection[] {
	const noteChanges = noteTotals ? noteTotals.unreadComments + noteTotals.unreadEdits : toNoteCount(noteBadges)
	const newTransferNotices = transferNotices.filter(({ isNew }) => isNew)
	const sections = [
		chatMentionCount > 0 && {
			heading: toChatLabel(chatMentionCount),
			lines: toChatMentionLines(chatMentions),
			totalLineCount: chatMentionCount,
		},
		commentMentions.length > 0 && {
			heading: toCommentMentionLabel(commentMentions.length),
			lines: toCommentMentionLines(commentMentions),
		},
		noteChanges > 0 && {
			heading: toNoteLabel(noteChanges),
			lines: toNoteLines(noteBadges),
			...(noteTotals ? { totalLineCount: noteTotals.noteCount } : {}),
		},
		topicInviteCount > 0 && {
			heading: toTopicInviteLabel(topicInviteCount),
			lines: toTopicInviteLines(invites),
			totalLineCount: topicInviteCount,
		},
		newTransferNotices.length > 0 && {
			heading: toCountLabel(newTransferNotices.length, "inspection offer"),
			lines: newTransferNotices.map(toTransferNoticeLine),
		},
		openReportCount > 0 && { heading: toCountLabel(openReportCount, "open report"), lines: [] },
	]
	return sections.filter((section) => section !== false)
}

/**
 * Splits a group's lines into the first listed ones and the label counting the rest, or null if every line is listed.
 */
export function toListedLines<Line>(
	lines: Line[],
	listedLineCount = LISTED_UPDATE_LINE_COUNT,
	totalLineCount = lines.length,
): { listedLines: Line[]; moreLinesLabel: string | null } {
	const hiddenLineCount = totalLineCount - Math.min(lines.length, listedLineCount)
	return {
		listedLines: lines.slice(0, listedLineCount),
		moreLinesLabel: hiddenLineCount > 0 ? `and ${hiddenLineCount} more` : null,
	}
}

/**
 * Lists the topic invitations as lines, who invited the user to subscribe to what.
 */
export function toTopicInviteLines(topicInviteBadges: TopicInviteBadge[]): UpdateLine[] {
	return topicInviteBadges.map((topicInviteBadge) =>
		toUpdateLine(topicInviteBadge.inviteId, [
			toLabelPart(topicInviteBadge.inviterUsername),
			toTextPart(" invited you to follow "),
			toLabelPart(topicInviteBadge.topicName),
		]),
	)
}

/**
 * Returns the line of a Transfer Offer: who offers which Inspections, or how the user's own offer ended.
 */
export function toTransferNoticeLine({
	offerToken,
	otherPersonName,
	repositoryName,
	inspectionKinds,
	offerOutcome,
}: TransferNotice): UpdateLine {
	const inspectionKindNamesText = toInspectionKindNamesText(
		inspectionKinds.map((inspectionKind) => ({ inspectionKind })),
	)
	const inspectionNoun = inspectionKinds.length === 1 ? "inspection" : "inspections"
	return toUpdateLine(offerToken, [
		toLabelPart(otherPersonName),
		toTextPart(
			` ${TRANSFER_NOTICE_VERBS[offerOutcome ?? "open"]} the ${inspectionKindNamesText} ${inspectionNoun} of `,
		),
		repositoryName ? toLabelPart(repositoryName) : toTextPart("a private repository"),
	])
}

// what the other person did with the offer, by its outcome. open means that the offer has no outcome yet
const TRANSFER_NOTICE_VERBS: Record<TransferOfferOutcome | UnknownCase | "open", string> = {
	open: "offers you",
	accepted: "took over",
	declined: "turned down",
	expired: "didn't answer your offer of",
	withdrawn: "withdrew",
	unknown: "answered your offer of",
}

// the Comment Mention lines: who mentioned the user, on which page, and the Comment's first line
function toCommentMentionLines(commentMentions: UnseenCommentMention[]): UpdateLine[] {
	return commentMentions.map((commentMention) =>
		toUpdateLine(commentMention.commentId, [
			toLabelPart(commentMention.author?.username ?? CARL_NAME),
			toTextPart(" mentioned you on "),
			toLabelPart(commentMention.page.name),
			toTextPart(`: ${commentMention.text}`),
		]),
	)
}

// the chat mention lines: who wrote each chat mention and how it starts
function toChatMentionLines(chatMentions: ChatMention[]): UpdateLine[] {
	return chatMentions.map((chatMention) =>
		toUpdateLine(`${chatMention.teamId}-${chatMention.chatMessageId}`, [
			toLabelPart(chatMention.authorUsername),
			toTextPart(chatMention.isReply ? " replied to you: " : " mentioned you: "),
			toTextPart(chatMention.excerpt),
		]),
	)
}

// the note lines: each note, the page holding it, and what changed
function toNoteLines(noteBadges: NoteBadge[]): UpdateLine[] {
	return noteBadges.map((noteBadge) =>
		toUpdateLine(noteBadge.noteId, [
			toLabelPart(noteBadge.noteName),
			toTextPart(" in "),
			toLabelPart(noteBadge.pageName),
			toTextPart(`: ${toNoteChangeLabel(noteBadge)}`),
		]),
	)
}

// the chat and note groups' headings
function toChatLabel(count: number): string {
	return count === 1 ? "1 chat for you" : `${count} chats for you`
}
function toNoteLabel(noteCount: number): string {
	return noteCount === 1 ? "1 unread note change" : `${noteCount} unread note changes`
}

// a line from its parts, each part keyed by where it starts in the line, which tells apart two labels with one text
function toUpdateLine(key: string, parts: Omit<UpdateLinePart, "key">[]): UpdateLine {
	let offset = 0
	const keyedParts = parts.map((part) => {
		const keyedPart = { ...part, key: `${key}-${offset}` }
		offset += part.text.length
		return keyedPart
	})

	// the line under the key the badge lists it by
	return { key, parts: keyedParts }
}

// a named thing in a line, and the plain text around it
function toLabelPart(text: string): Omit<UpdateLinePart, "key"> {
	return { text, isLabel: true }
}
function toTextPart(text: string): Omit<UpdateLinePart, "key"> {
	return { text, isLabel: false }
}
