// the release notes rules that hold without a database: the summary split, the webhook's signature check,
// and what a GitHub release object becomes as a row
import { expect, spyOn, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { toHmacDigest } from "@carlnotes/server/hmac"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { isSignedByGitHub, releasesRoute, toReleaseSummary, toReleaseUpsert } from "./releases"
import { toPreviewBody } from "./releases.preview"
import { syncReleases } from "./releases.sync"

// the header GitHub signs with, and the signature it would send for a body
const SIGNATURE_HEADER = "x-hub-signature-256"
function toSignature(body: string): string {
	return `sha256=${toHmacDigest({ value: body, secret: "shhh", encoding: "hex" })}`
}

// a published release as GitHub sends it
const PUBLISHED_RELEASE = {
	tag_name: "v0.4.0",
	name: "v0.4.0 — The topic feed",
	body: "The summary.\n\n<!-- more -->\n\n<details>the list</details>",
	created_at: "2026-07-21T00:00:00Z",
	html_url: "https://github.com/carlnotes/carlnotes/releases/tag/v0.4.0",
	prerelease: false,
	draft: false,
}

test("a sync writes a whole page once and logs releases only after success", async () => {
	// Include one draft in a full page and two releases for the first tag.
	const page = Array.from({ length: 100 }, (_, index) => ({
		...PUBLISHED_RELEASE,
		tag_name: "v" + Math.max(index, 1),
		name: "Release " + index,
		draft: index === 99,
	}))
	const fetchReleases = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(page))
	const log = spyOn(console, "log").mockImplementation(() => {})
	try {
		// Keep the last title and count both entries.
		const queries = stubConnectionPool()
		expect(await syncReleases()).toEqual({ storedReleaseCount: 99, skippedReleaseCount: 1 })
		expect(queries).toHaveLength(1)
		expect(queries[0]?.values).toContain("Release 1")
		expect(queries[0]?.values).not.toContain("Release 0")
		expect(log).toHaveBeenCalledTimes(99)

		// Skip a page with no releases, then propagate a failed write.
		fetchReleases.mockResolvedValueOnce(Response.json([]))
		expect(await syncReleases()).toEqual({ storedReleaseCount: 0, skippedReleaseCount: 0 })
		expect(queries).toHaveLength(1)
		// Fail a second full page without logging it.
		fetchReleases.mockResolvedValueOnce(Response.json(page))
		stubConnectionPool(() => {
			throw new Error("unavailable")
		})
		await expect(syncReleases()).rejects.toThrow()
		expect(log).toHaveBeenCalledTimes(99)
	} finally {
		// Restore the original clients after both outcomes.
		log.mockRestore()
		fetchReleases.mockRestore()
		restoreConnectionPool()
	}
})

test("the index links to older releases on a date tie and hides the link on the last page", async () => {
	// Return a full page with one extra row, then the final release alone.
	const at = "2026-01-01T00:00:00.000001Z"
	const rows = Array.from({ length: 51 }, (_, i) => [
		`v${100 - i}`,
		at,
		`Version ${100 - i}`,
		PUBLISHED_RELEASE.body,
		at,
	])
	const queries = stubConnectionPool(({ values }) => (values.includes("v51") ? rows.slice(-1) : rows))
	try {
		// Show the summary and page by tag when the timestamps match.
		const page = await (await releasesRoute.request("/releases")).text()
		const older = page.match(/href="([^"]+)">Older releases</)?.[1]
		expect(older).toBeTruthy()
		expect(page).toContain("Version 51")
		expect(page).not.toContain("Version 50")
		expect(page).not.toContain("the list")

		// Make the final release reachable once and reject a malformed cursor.
		const last = await (await releasesRoute.request(older ?? "/releases")).text()
		expect(last).toContain("Version 50")
		expect(last).not.toContain("Older releases")
		expect(queries[1]?.values).toEqual([false, at, "v51", 51])
		// Reject invalid boundaries.
		expect((await releasesRoute.request("/releases?cursor=bad")).status).toBe(400)
	} finally {
		restoreConnectionPool()
	}
})

test("a preview inlines the same image at both repository addresses", async () => {
	// include both owners and a link to an unrelated repository
	const imagePath = "apps/docs/src/assets/screenshots/hot-takes-podcast-count.png"
	const currentImage = `https://raw.githubusercontent.com/carlnotes/carlnotes/main/${imagePath}`
	const previousImage = `https://raw.githubusercontent.com/doubleoevan/carlnotes/main/${imagePath}`
	const unrelatedImage = `https://raw.githubusercontent.com/other/carlnotes/main/${imagePath}`

	// check the exact Markdown around each inlined image
	const preview = await toPreviewBody(`![new](${currentImage}) ![old](${previousImage}) ![other](${unrelatedImage})`)
	const imageUrl = `data:image/png;base64,${await readFile(imagePath, "base64")}`
	expect(preview).toBe(`![new](${imageUrl}) ![old](${imageUrl}) ![other](${unrelatedImage})`)
})

// the index shows what leads a body, never the generated list folded under the sentinel
test("the summary is what sits above the sentinel", () => {
	expect(toReleaseSummary(PUBLISHED_RELEASE.body).trim()).toBe("The summary.")
})

// a body written without the sentinel is still readable instead of empty
test("a body with no sentinel is its own summary", () => {
	expect(toReleaseSummary("Just the summary.")).toBe("Just the summary.")
})

// a row is dated by the commit the tag points at, not by when someone pressed publish
test("a published release becomes a row", () => {
	const row = toReleaseUpsert(PUBLISHED_RELEASE)
	expect(row?.tag).toBe("v0.4.0")
	expect(row?.htmlUrl).toBe(PUBLISHED_RELEASE.html_url)
	expect(row?.isPrerelease).toBe(false)
	expect(row?.releasedAt).toEqual(new Date("2026-07-21T00:00:00Z"))
})

// a draft never appears on the page, so it never reaches the table either
test("a draft is not a row", () => {
	expect(toReleaseUpsert({ ...PUBLISHED_RELEASE, draft: true })).toBeNull()
})

// an untitled release still needs something to show, and GitHub shows the tag
test("an untitled release falls back to its tag", () => {
	expect(toReleaseUpsert({ ...PUBLISHED_RELEASE, name: null })?.name).toBe("v0.4.0")
})

// a prerelease is stored with its flag, so promoting it later takes no special write
test("a prerelease is stored as one", () => {
	expect(toReleaseUpsert({ ...PUBLISHED_RELEASE, prerelease: true })?.isPrerelease).toBe(true)
})

// an unsigned request is rejected, and so is one that arrives with no secret configured
test("an unsigned request fails closed", () => {
	const restoreEnvSettings = saveEnvSettings(["GITHUB_WEBHOOK_SECRET"])
	try {
		Bun.env.GITHUB_WEBHOOK_SECRET = "shhh"
		expect(isSignedByGitHub("{}", undefined)).toBe(false)
		expect(isSignedByGitHub("{}", "sha256=deadbeef")).toBe(false)

		// with no secret set the route rejects instead of trusting the payload
		Bun.env.GITHUB_WEBHOOK_SECRET = ""
		expect(isSignedByGitHub("{}", "sha256=deadbeef")).toBe(false)
	} finally {
		restoreEnvSettings()
	}
})

// a form-encoded webhook is the misconfiguration most likely to reach us, so it says so
test("a form encoded body is rejected with the reason", async () => {
	const restoreEnvSettings = saveEnvSettings(["GITHUB_WEBHOOK_SECRET"])
	try {
		Bun.env.GITHUB_WEBHOOK_SECRET = "shhh"
		const body = "payload=%7B%22action%22%3A%22published%22%7D"
		const response = await releasesRoute.request("/api/webhooks/github", {
			method: "POST",
			body,
			headers: { [SIGNATURE_HEADER]: toSignature(body) },
		})

		// the reason names the setting to change instead of leaving a bare failure
		expect(response.status).toBe(400)
		expect(await response.text()).toContain("application/json")
	} finally {
		restoreEnvSettings()
	}
})

// promoting a prerelease fires released instead of published, and the promoted release is still stored
test("a promoted prerelease is stored", async () => {
	const restoreEnvSettings = saveEnvSettings(["GITHUB_WEBHOOK_SECRET"])
	try {
		Bun.env.GITHUB_WEBHOOK_SECRET = "shhh"
		const promotedText = await postWebhook({
			action: "released",
			release: { ...PUBLISHED_RELEASE, prerelease: false },
		})

		// the route stores the promoted release under its tag
		expect(promotedText).toBe(JSON.stringify({ stored: "v0.4.0" }))
	} finally {
		restoreEnvSettings()
	}
})

// the signature GitHub actually sends is accepted
test("a correctly signed request passes", () => {
	const restoreEnvSettings = saveEnvSettings(["GITHUB_WEBHOOK_SECRET"])
	try {
		Bun.env.GITHUB_WEBHOOK_SECRET = "shhh"

		// the same HMAC GitHub computes over the raw body
		const body = JSON.stringify({ action: "published" })
		expect(isSignedByGitHub(body, toSignature(body))).toBe(true)
	} finally {
		restoreEnvSettings()
	}
})

// post one signed webhook payload with the pool's query swapped for a stub that accepts the write,
// and read the response text
async function postWebhook(payload: object): Promise<string> {
	const body = JSON.stringify(payload)
	stubConnectionPool()

	// post the delivery signed the way GitHub signs one
	try {
		const response = await releasesRoute.request("/api/webhooks/github", {
			method: "POST",
			body,
			headers: { [SIGNATURE_HEADER]: toSignature(body) },
		})
		return await response.text()
	} finally {
		// put the pool's own query back, no matter how the post ends
		restoreConnectionPool()
	}
}

// an edit to a published release is stored, so a fixed typo reaches the page without a sync
test("an edit to a published release is stored", async () => {
	const restoreEnvSettings = saveEnvSettings(["GITHUB_WEBHOOK_SECRET"])
	try {
		Bun.env.GITHUB_WEBHOOK_SECRET = "shhh"
		// the edited release is stored under its tag
		expect(await postWebhook({ action: "edited", release: PUBLISHED_RELEASE })).toBe(
			JSON.stringify({ stored: "v0.4.0" }),
		)
	} finally {
		restoreEnvSettings()
	}
})

// an edited draft is not on the page yet, and an action that changes nothing a user sees is acknowledged and dropped
test("an edited draft and an unknown action are dropped", async () => {
	const restoreEnvSettings = saveEnvSettings(["GITHUB_WEBHOOK_SECRET"])
	try {
		Bun.env.GITHUB_WEBHOOK_SECRET = "shhh"
		const draftText = await postWebhook({ action: "edited", release: { ...PUBLISHED_RELEASE, draft: true } })
		expect(draftText).toBe(JSON.stringify({ ignored: "draft" }))
		// post an action outside the stored set
		const createdText = await postWebhook({ action: "created", release: PUBLISHED_RELEASE })
		expect(createdText).toBe(JSON.stringify({ ignored: "created" }))
	} finally {
		restoreEnvSettings()
	}
})
