// the note contracts: a note, a page's notes, an opened note with its body and version, a save's results, a comment,
// and the badges
import { z } from "zod"
import { noteVisibilities } from "./enums"
import { profileIdentity, userIdentity } from "./profiles"

// one note's unread counts for the signed-in user
const noteBadge = z.object({
	noteId: z.string(),
	// the page the note sits on, exactly one of the two
	topicId: z.string().nullable(),
	teamId: z.string().nullable(),
	// every team the page belongs to, so a team badge counts its topics' notes as well as its own
	teamIds: z.array(z.string()),
	// the note's own name, and the topic or team holding it, both named in the badge's tooltip
	noteName: z.string(),
	pageName: z.string(),
	// 1 when somebody else changed the body since the user last opened it, however many edits it took
	unreadEdits: z.number(),
	// the comments written since then by somebody else
	unreadComments: z.number(),
})

export type NoteBadge = z.infer<typeof noteBadge>

/**
 * Sums the unread edits and comments of every note badge.
 */
export function toNoteCount(noteBadges: Pick<NoteBadge, "unreadEdits" | "unreadComments">[]): number {
	return noteBadges.reduce((total, noteBadge) => total + noteBadge.unreadEdits + noteBadge.unreadComments, 0)
}

// Keep the total for each page independent of the list of individual notes.
export const noteBadgesQuery = z.object({ cursor: z.string().min(1).max(512).optional() })
const notePageTotal = noteBadge
	.pick({ topicId: true, teamId: true, teamIds: true, unreadEdits: true, unreadComments: true })
	.extend({ noteCount: z.number() })
export type NotePageTotal = z.infer<typeof notePageTotal>
export const noteBadgesResponse = z.object({
	badges: z.array(noteBadge),
	version: z.string().optional(),
	totals: z.array(notePageTotal).optional(),
	nextCursor: z.string().nullable().optional(),
})
export type NoteBadgesResponse = z.infer<typeof noteBadgesResponse>

// the longest HTML body a note keeps. the save route's own body limit admits any UTF-8 encoding of a string this long
export const NOTE_HTML_MAX_CHARS = 512 * 1024

// the longest comment a note takes
export const NOTE_COMMENT_MAX_CHARS = 2000

// the longest name a note takes
export const NOTE_NAME_MAX_CHARS = 120

// the visibility values a note can use
export type NoteVisibility = (typeof noteVisibilities)[number]

// the table's note summary with the server's current permissions
export const note = z.object({
	id: z.string(),
	name: z.string(),
	visibility: z.enum(noteVisibilities),
	createdAt: z.string(),
	updatedAt: z.string(),
	canEdit: z.boolean(),
	// whether the user created it, which alone allows changing its visibility
	isNoteOwner: z.boolean(),
	// whether the user may delete it: its owner, or an admin
	canDelete: z.boolean(),
	// who created it. null once the account closed
	owner: userIdentity.nullable(),
})

export type Note = z.infer<typeof note>

// the notes payload for one page
export const notesResponse = z.object({
	// the page's display name, substituted into the empty state
	pageName: z.string(),
	// the visibilities the user may create a note in. empty for a visitor
	creatableVisibilities: z.array(z.enum(noteVisibilities)),
	notes: z.array(note),
	totalCount: z.number().optional(),
	visibilityCounts: z.object({ private: z.number(), team: z.number(), public: z.number() }).optional(),
	nextCursor: z.string().optional(),
})

export type NotesResponse = z.infer<typeof notesResponse>

// one note opened in its dialog: the stored HTML body, which the editor and the reader both render, and the version
// the next save names
export const noteResponse = note.extend({ html: z.string(), version: z.number() })

export type NoteResponse = z.infer<typeof noteResponse>

// a save the api kept: the version the body is stored at now
export const noteBodyResponse = z.object({ version: z.number() })

// a save that lost to a newer version: the version stored now and who saved it, null for a closed account
const noteConflict = z.object({ version: z.number(), lastEditorUsername: z.string().nullable() })

export type NoteConflict = z.infer<typeof noteConflict>

// the 409 body of a lost save
export const noteBodyConflictResponse = noteConflict.extend({ error: z.literal("conflict") })

export type NoteBodyConflictResponse = z.infer<typeof noteBodyConflictResponse>

// how a body save ended: kept at a version or lost to a newer one, which the api decides, or too large for the api
// to keep or never arrived, which the api client reports
export type NoteBodySaveResult =
	| { status: "saved"; version: number }
	| ({ status: "conflict" } & NoteConflict)
	| { status: "tooLarge" }
	| { status: "unavailable" }
	| { status: "failed" }

// one comment on a note's thread. a closed account leaves no author
export const noteComment = z.object({
	id: z.string(),
	body: z.string(),
	createdAt: z.string(),
	author: profileIdentity.nullable(),
	// whether the user may delete it: its author
	canDelete: z.boolean(),
})

export type NoteComment = z.infer<typeof noteComment>

// one page of the comment thread, oldest first, and the cursor of the older comments before it, null at the first
// comment
export const noteCommentsResponse = z.object({ comments: z.array(noteComment), nextCursor: z.string().nullable() })

export type NoteCommentsResponse = z.infer<typeof noteCommentsResponse>
