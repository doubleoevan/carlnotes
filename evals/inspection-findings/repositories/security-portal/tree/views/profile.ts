// a customer's public profile page, and the route that saves their bio
import { Router } from "express"
import { query } from "../server/db"
import { requireSession } from "../server/session"
import { escapeHtml } from "./escapeHtml"

const MAX_BIO_LENGTH = 2000

// a profile as its page shows it
type Profile = { display_name: string; bio: string }

export const profileRouter = Router()

// a customer's bio, keeping the line breaks they typed
export function renderBio(bio: string): string {
	return `<section class="bio">${bio.replaceAll("\n", "<br>")}</section>`
}

// the profile page: the display name, then the bio
function renderProfilePage(profile: Profile): string {
	const displayName = escapeHtml(profile.display_name)
	return `<!doctype html><html><head><title>${displayName}</title></head><body><h1>${displayName}</h1>${renderBio(profile.bio)}</body></html>`
}

// the public profile of the customer with a handle
profileRouter.get("/u/:handle", async (request, response) => {
	const [profile] = await query<Profile>("select display_name, bio from accounts where handle = $1", [
		request.params.handle,
	])
	if (!profile) {
		response.status(404).end()
		return
	}
	response.type("html").send(renderProfilePage(profile))
})

// save the signed-in customer's bio
profileRouter.post("/api/profile/bio", requireSession, async (request, response) => {
	const { bio } = request.body
	if (typeof bio !== "string" || bio.length > MAX_BIO_LENGTH) {
		response.status(400).json({ error: `a bio is text of at most ${MAX_BIO_LENGTH} characters` })
		return
	}

	// the bio replaces the one before it
	await query("update accounts set bio = $1 where id = $2", [bio, request.session.accountId])
	response.status(204).end()
})
