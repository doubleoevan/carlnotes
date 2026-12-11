// the comments under an announcement, and the route that adds one
import { Router } from "express"
import { query } from "../server/db"
import { requireSession } from "../server/session"
import { escapeHtml } from "./escapeHtml"

const MAX_COMMENT_LENGTH = 1000

// a comment with its author's name
type Comment = { author_name: string; body: string; created_at: Date }

export const commentRouter = Router()

// one comment, its author's name and its text escaped
export function renderComment(comment: Comment): string {
	return `<li class="comment"><strong>${escapeHtml(comment.author_name)}</strong><p>${escapeHtml(comment.body)}</p><time>${comment.created_at.toISOString()}</time></li>`
}

// an announcement's comments, oldest first
commentRouter.get("/announcements/:announcementId/comments", async (request, response) => {
	const comments = await query<Comment>(
		`select accounts.display_name as author_name, comments.body, comments.created_at
		 from comments join accounts on accounts.id = comments.account_id
		 where comments.announcement_id = $1 order by comments.created_at limit 200`,
		[request.params.announcementId],
	)
	response.type("html").send(`<ul class="comments">${comments.map(renderComment).join("")}</ul>`)
})

// add a comment as the signed-in customer
commentRouter.post("/api/announcements/:announcementId/comments", requireSession, async (request, response) => {
	const { body } = request.body
	if (typeof body !== "string" || body.length === 0 || body.length > MAX_COMMENT_LENGTH) {
		response.status(400).json({ error: `a comment is text of at most ${MAX_COMMENT_LENGTH} characters` })
		return
	}
	await query("insert into comments (announcement_id, account_id, body) values ($1, $2, $3)", [
		request.params.announcementId,
		request.session.accountId,
		body,
	])
	response.status(201).end()
})
