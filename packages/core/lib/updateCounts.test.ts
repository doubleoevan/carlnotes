// update count tests: the sum, the labels a screen reader hears, and the groups in their order

import { expect, test } from "bun:test"
import type { ChatMention } from "@carlnotes/contracts/chat"
import type { TopicInviteBadge } from "@carlnotes/contracts/invites"
import type { NoteBadge } from "@carlnotes/contracts/notes"
import {
	toCommentMentionLabel,
	toListedLines,
	toMenuTriggerLabel,
	toUpdateAccessibleLabel,
	toUpdateCount,
	toUpdateLabel,
	toUpdateSections,
} from "./updateCounts"

// one chat mention, two note changes on one note, and one invitation
const CHAT_MENTIONS: ChatMention[] = [
	{ teamId: "team-1", chatMessageId: 7, authorUsername: "carlos", isReply: true, excerpt: "try the eval runner" },
]
const NOTE_BADGES: NoteBadge[] = [
	{
		noteId: "note-1",
		topicId: "topic-1",
		teamId: null,
		teamIds: [],
		noteName: "Reading list",
		pageName: "LLM tooling",
		unreadEdits: 1,
		unreadComments: 1,
	},
]
const INVITES: TopicInviteBadge[] = [
	{ inviteId: "invite-1", topicId: "topic-2", topicName: "Robotaxi", inviterUsername: "Silky-Brew" },
]
const UPDATE_BADGES = { chatMentions: CHAT_MENTIONS, noteBadges: NOTE_BADGES, invites: INVITES }

// the count sums a note's two numbers with the chats, the invitations, and an admin's open reports
test("the update count sums every group", () => {
	expect(toUpdateCount(UPDATE_BADGES)).toBe(4)
	expect(toUpdateCount({ ...UPDATE_BADGES, openReportCount: 2 })).toBe(6)
	expect(toUpdateCount({ chatMentions: [], noteBadges: [], invites: [] })).toBe(0)
})

// the labels name each waiting group, and skip an empty one
test("a badge counts the mentions beyond the room previews", () => {
	const chatMentions = CHAT_MENTIONS.map((row) => ({ ...row, additionalMentionCount: 6 }))
	const [section] = toUpdateSections({ chatMentions, noteBadges: [], invites: [] })
	expect(section?.heading).toBe("7 chats for you")
	expect(toListedLines(section?.lines ?? [], undefined, section?.totalLineCount).moreLinesLabel).toBe("and 6 more")
})

test("the labels name the waiting groups in order", () => {
	expect(toUpdateLabel(UPDATE_BADGES)).toBe("1 chat for you, 2 unread note changes, 1 topic invite")
	expect(toUpdateLabel({ ...UPDATE_BADGES, noteBadges: [] })).toBe("1 chat for you, 1 topic invite")
	expect(toUpdateAccessibleLabel(UPDATE_BADGES)).toBe(" updates, 1 chat for you, 2 unread note changes, 1 topic invite")
	expect(toMenuTriggerLabel("Menu", { chatMentions: [], noteBadges: [], invites: [] })).toBe("Menu")
})

// the sections list chats, then notes, then invitations, each line naming its things as labels
test("the sections list each group under its heading", () => {
	const sections = toUpdateSections(UPDATE_BADGES)
	expect(sections.map((section) => section.heading)).toEqual([
		"1 chat for you",
		"2 unread note changes",
		"1 topic invite",
	])
	expect(sections[0]?.lines[0]?.parts.map((part) => part.text).join("")).toBe(
		"carlos replied to you: try the eval runner",
	)
	expect(sections[1]?.lines[0]?.parts.filter((part) => part.isLabel).map((part) => part.text)).toEqual([
		"Reading list",
		"LLM tooling",
	])
	expect(toUpdateSections({ chatMentions: [], noteBadges: [], invites: INVITES })).toHaveLength(1)
})

// open reports are a heading of their own, with no lines
test("the open reports list last under their count", () => {
	const sections = toUpdateSections({ ...UPDATE_BADGES, openReportCount: 2 })
	expect(sections.at(-1)).toEqual({ heading: "2 open reports", lines: [] })
	expect(toUpdateSections(UPDATE_BADGES).map((section) => section.heading)).not.toContain("0 open reports")
})

test("a Comment Mention counts in the badge and lists who mentioned the user where", () => {
	const commentMentions = [
		{
			commentId: "comment-1",
			author: { userId: "user-ben", username: "ben" },
			text: "look at this @ava",
			createdAt: "2026-11-09T12:00:00.000Z",
			topicId: "topic-1",
			target: { kind: "topic" as const, id: "topic-1" },
			page: { kind: "topic" as const, id: "topic-1", name: "Home espresso" },
			path: "/topics/topic-1/home-espresso?comment=comment-1",
		},
	]
	const updateBadges = { chatMentions: [], commentMentions, noteBadges: [], invites: [] }
	expect(toUpdateCount(updateBadges)).toBe(1)
	expect(toUpdateLabel(updateBadges)).toBe("1 hot take mention")
	expect(toCommentMentionLabel(2)).toBe("2 hot take mentions")

	// the line names the author and the page in bold, around the Comment's first line
	const [line] = toUpdateSections(updateBadges)[0]?.lines ?? []
	expect(line?.parts.map((part) => part.text).join("")).toBe("ben mentioned you on Home espresso: look at this @ava")
	expect(line?.parts.filter((part) => part.isLabel).map((part) => part.text)).toEqual(["ben", "Home espresso"])
})
