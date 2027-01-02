// the releases table's reads and writes, the two pages rendered from them, and the routes that serve
// those: /releases, each release's own page, the /changelog redirect, and the signed GitHub webhook.
// a release is authored on GitHub and read here

import { db } from "@carlnotes/db"
import { releases } from "@carlnotes/db/schema/releases"
import { appUrl } from "@carlnotes/server/appUrl"
import { isSameSignature, toHmacDigest } from "@carlnotes/server/hmac"
import { and, desc, eq, sql } from "drizzle-orm"
import { Hono } from "hono"
import type { z } from "zod"
import { toContentHtml, toPageHtml } from "./content"
import { parseJsonCursor, timedRowCursor, toCursorTimestamp, toTimedRowCursorFilter, toTimedRowPage } from "./cursors"

// what a release body puts above its auto-generated pull request list. the index renders only what
// sits above it, and a body written without it renders whole
const SUMMARY_SENTINEL = "<!-- more -->"

// the actions that put a release on the page or change one already there. published fires on a first publish,
// released on a prerelease promoted to a full release, and edited on a change to the title or body
const STORE_RELEASE_ACTIONS = new Set(["published", "released", "edited"])

// the header GitHub signs its webhook payload with, and the prefix that signature includes
const SIGNATURE_HEADER = "x-hub-signature-256"
const SIGNATURE_PREFIX = "sha256="

// the paths of the release index and of one release's page
export const RELEASES_PATH = "/releases"
export const RELEASE_PATH = "/releases/:tag"

// one release as the pages and the feed read it
type ReleaseRow = Pick<typeof releases.$inferSelect, "name" | "body" | "tag" | "releasedAt">
const RELEASE_PAGE_SIZE = 50
const releaseCursor = timedRowCursor.refine(({ id }) => id.length > 0 && !id.includes("\0"))

// what a write needs, which is the same shape the webhook and the sync script both produce
export type ReleaseUpsert = {
	tag: string
	name: string
	body: string
	releasedAt: Date
	htmlUrl: string
	isPrerelease: boolean
}

/**
 * Store a webhook delivery or preview under its tag, replacing an earlier delivery.
 */
export async function saveRelease(release: ReleaseUpsert): Promise<void> {
	await db
		.insert(releases)
		.values(release)
		.onConflictDoUpdate({
			target: releases.tag,
			// every field but the tag is refreshed, so a re-run corrects whatever drifted
			set: {
				name: release.name,
				body: release.body,
				releasedAt: release.releasedAt,
				htmlUrl: release.htmlUrl,
				isPrerelease: release.isPrerelease,
			},
		})

	// every store is logged, so the page falling behind GitHub is visible in the platform logs
	console.log("release stored", release.tag)
}

/** Write one GitHub page atomically, keeping the last entry for each tag. */
export async function saveReleases(page: ReleaseUpsert[]): Promise<void> {
	// Do not ask PostgreSQL to update the same row twice in one statement.
	if (page.length === 0) {
		return
	}
	const byTag = new Map(page.map((release) => [release.tag, release]))
	await db
		.insert(releases)
		.values([...byTag.values()])
		.onConflictDoUpdate({
			target: releases.tag,
			// Refresh each field from that tag's incoming row.
			set: {
				name: sql`excluded.name`,
				body: sql`excluded.body`,
				releasedAt: sql`excluded.released_at`,
				htmlUrl: sql`excluded.html_url`,
				isPrerelease: sql`excluded.is_prerelease`,
			},
		})

	// Log each accepted release only after the whole page succeeds.
	for (const release of page) {
		console.log("release stored", release.tag)
	}
}

/** Load one page of public releases. Only the index needs to know if another page follows. */
export async function loadReleases({
	before = null,
	includeNext = false,
}: {
	before?: z.infer<typeof releaseCursor> | null
	includeNext?: boolean
} = {}): Promise<{ rows: ReleaseRow[]; nextCursor: string | null }> {
	// Keep the feed to 50 and let the index request one extra row.
	const pageRowsPlusOne = await db
		.select({
			id: releases.tag,
			at: toCursorTimestamp(releases.releasedAt),
			name: releases.name,
			body: releases.body,
			releasedAt: releases.releasedAt,
		})
		.from(releases)
		.where(
			and(
				eq(releases.isPrerelease, false),
				// Match the date and tag together, including ties at the page boundary.
				toTimedRowCursorFilter({
					timedRowCursor: before,
					timeColumn: releases.releasedAt,
					idColumn: releases.tag,
					direction: "before",
				}),
			),
		)
		.orderBy(desc(releases.releasedAt), desc(releases.tag))
		.limit(includeNext ? RELEASE_PAGE_SIZE + 1 : RELEASE_PAGE_SIZE)

	// Return the tag by its domain name outside the cursor helpers.
	const { pageRows, nextCursor } = toTimedRowPage({ pageRowsPlusOne, pageSize: RELEASE_PAGE_SIZE })
	const rows = pageRows.map(({ id, name, body, releasedAt }) => ({ tag: id, name, body, releasedAt }))
	return { rows, nextCursor }
}

/**
 * The summary a release leads with: what sits above the sentinel, or the whole body without one.
 */
export function toReleaseSummary(body: string): string {
	const sentinelAt = body.indexOf(SUMMARY_SENTINEL)
	return sentinelAt === -1 ? body : body.slice(0, sentinelAt)
}

/**
 * Returns a release page's path, with its tag encoded.
 */
export function toReleasePath(tag: string): string {
	return `${RELEASES_PATH}/${encodeURIComponent(tag)}`
}

/**
 * Whether a signature header matches the body under the signing secret. False when either is missing,
 * so an unsigned request and an unconfigured environment both fail closed.
 */
export function isSignedByGitHub(body: string, signature: string | undefined): boolean {
	const secret = Bun.env.GITHUB_WEBHOOK_SECRET
	if (!secret || !signature?.startsWith(SIGNATURE_PREFIX)) {
		return false
	}

	// compare the same HMAC GitHub computed over the raw body, in constant time
	const expectedSignature = SIGNATURE_PREFIX + toHmacDigest({ value: body, secret, encoding: "hex" })
	return isSameSignature({ expectedSignature, signature })
}

// the release payload GitHub sends, narrowed to what a row needs
type ReleasePayload = {
	action?: string
	release?: {
		// the tag a row is keyed by, the title, and the body Markdown
		tag_name?: string
		name?: string | null
		body?: string | null
		// created_at is the target commit's date, which is the day the work shipped.
		// a draft never reaches the table, and a prerelease is stored but filtered out of every read
		created_at?: string | null
		html_url?: string
		prerelease?: boolean
		draft?: boolean
	}
}

/**
 * One GitHub release object as a row, or null when it is a draft or is missing what a row needs.
 */
export function toReleaseUpsert(release: ReleasePayload["release"]): ReleaseUpsert | null {
	if (!release || release.draft || !release.tag_name || !release.created_at || !release.html_url) {
		return null
	}
	// an untitled release falls back to its tag, which GitHub shows the same way
	return {
		tag: release.tag_name,
		name: release.name || release.tag_name,
		body: release.body ?? "",
		releasedAt: new Date(release.created_at),
		htmlUrl: release.html_url,
		isPrerelease: release.prerelease ?? false,
	}
}

// one release as a card on the index: its name, its date, and the summary above the sentinel
function toReleaseCard(release: ReleaseRow): string {
	const releasedOn = release.releasedAt.toISOString().slice(0, 10)

	// return the card, linked to the release's own page
	return `
		<article class="post-card">
			<h2><a href="${toReleasePath(release.tag)}">${Bun.escapeHTML(release.name)}</a></h2>
			<div class="post-date">${releasedOn}</div>
			${toPageHtml(toReleaseSummary(release.body))}
		</article>`
}

/**
 * Render one page of releases with a link to older entries when there are more.
 */
async function serveReleaseIndex(before: z.infer<typeof releaseCursor> | null): Promise<string> {
	// Only the last card of a complete page can lead to an older one.
	const { rows, nextCursor } = await loadReleases({ before, includeNext: true })
	const releaseCards = rows.map(toReleaseCard).join("")
	const older = nextCursor ? `<p><a href="${RELEASES_PATH}?cursor=${nextCursor}">Older releases</a></p>` : ""
	return toContentHtml({
		title: "Releases",
		description: "What shipped, and what changed.",
		canonicalUrl: `${appUrl()}/releases`,
		jsonLd: "",
		bodyHtml: `
			<h1>Releases</h1>
			${releaseCards}${older}`,
	})
}

/**
 * One release's own page, rendered whole, or null for a tag no published release holds.
 */
async function serveRelease(tag: string): Promise<string | null> {
	// select the release for this tag
	const [release] = await db
		.select()
		.from(releases)
		.where(and(eq(releases.tag, tag), eq(releases.isPrerelease, false)))
		.limit(1)
	// return null when no release matches
	if (!release) {
		return null
	}

	// the whole body renders here, generated list included, to show a user this one release
	const releasedOn = release.releasedAt.toISOString().slice(0, 10)
	return toContentHtml({
		title: release.name,
		description: `What shipped in ${release.name}.`,
		canonicalUrl: `${appUrl()}${toReleasePath(release.tag)}`,
		jsonLd: "",
		bodyHtml: `
			<article>
				<h1>${Bun.escapeHTML(release.name)}</h1>
				<div class="post-date">${releasedOn}</div>
				${toPageHtml(release.body)}
				<p><a href="${Bun.escapeHTML(release.htmlUrl)}">This release on GitHub</a></p>
			</article>`,
	})
}

// the release routes: the index, one release's page, and the webhook that writes the table
export const releasesRoute = new Hono()
	.get(RELEASES_PATH, async (context) => {
		// Reject malformed boundaries instead of silently returning the first page.
		const cursor = context.req.query("cursor")
		const before = cursor ? parseJsonCursor(releaseCursor, cursor) : null
		if (cursor !== undefined && !before) {
			return context.text("Invalid release cursor", 400)
		}
		return context.html(await serveReleaseIndex(before))
	})
	// Render the full text only for an individual release.
	.get(RELEASE_PATH, async (context) => {
		const page = await serveRelease(context.req.param("tag"))
		return page ? context.html(page) : context.notFound()
	})
	// the changelog path is the conventional one, so a link written against it reaches the page
	.get("/changelog", (context) => context.redirect(RELEASES_PATH, 301))
	.post("/api/webhooks/github", async (context) => {
		// the raw body is what the signature covers, so it is read before anything parses it
		const body = await context.req.text()
		if (!isSignedByGitHub(body, context.req.header(SIGNATURE_HEADER))) {
			return context.json({ rejected: "signature" }, 401)
		}

		// a webhook set to form encoding sends payload=<encoded>, which is not json. the reply names the
		// content type to change
		let payload: ReleasePayload
		try {
			payload = JSON.parse(body) as ReleasePayload
		} catch {
			return context.json(
				{ rejected: "expected a json body, so set the webhook content type to application/json" },
				400,
			)
		}

		// a publish, a promotion, and an edit write. every other action is ignored
		if (!payload.action || !STORE_RELEASE_ACTIONS.has(payload.action)) {
			return context.json({ ignored: payload.action ?? "unknown" })
		}
		// a draft is not on the page yet
		const release = toReleaseUpsert(payload.release)
		if (!release) {
			return context.json({ ignored: "draft" })
		}
		await saveRelease(release)
		return context.json({ stored: release.tag })
	})
