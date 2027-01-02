// Run with the actual development GitHub App settings and disposable local Postgres.
// GET /app verifies the real identity. No installation, repository or user authorization changes on GitHub.
import { expect, test } from "bun:test"
import { createHmac } from "node:crypto"
import { db } from "@carlnotes/db"
import { toDiscoverableRepositoryFilter } from "@carlnotes/db/contentFilters"
import { replaceGitHubRepositoryGrants } from "@carlnotes/db/inspectionMetadata"
import {
	githubAppDeliveries,
	githubRepositoryGrants,
	githubSetupStates,
	inspectionRepositories,
} from "@carlnotes/db/schema/inspectionRepositories"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { loadViewableNonPublicTopicIds } from "@carlnotes/db/topicViewAccess"
import { eq, inArray } from "drizzle-orm"
import { Hono } from "hono"
import { billingRoute } from "../billingRoute"
import type { AppEnv } from "../currentUser"
import { toTextMatchQuery } from "../podcast/podcastEpisodeSearch"
import { podcastEpisodesRoute } from "../podcast/podcastEpisodes"
import { topicVideosRoute } from "../podcast/topicVideoRoutes"
import { toAcceptedTermsFields, toSignedInApp } from "../testSession"
import { searchTopics } from "../topic/search"
import { topicsRoute } from "../topic/topicsRoute"
import { githubAppRoute } from "./githubAppRoute"

// A cached poll, media URL or crawler head must not retain access after the grant goes away.
async function verifyPrivateReads(ownerId: string, topicId: string): Promise<void> {
	const id = crypto.randomUUID()
	const marker = crypto.randomUUID()
	await db.insert(podcastEpisodes).values({
		id,
		topicId,
		billedUserId: ownerId,
		kind: "inspection",
		status: "published",
		season: 2026,
		episodeNumber: 1,
		publishedAt: new Date(),
		title: "Private inspection",
		description: "Private",
		privateInspectionTitle: marker,
		privateInspectionDescription: marker,
		script: { coldOpen: [], segments: [], signOff: [] },
	})
	// combine visitor routes for each media type
	const visitor = new Hono<AppEnv>()
		.route("/", topicsRoute)
		.route("/", podcastEpisodesRoute)
		.route("/", topicVideosRoute)
	// prepare the owner and content paths
	const owner = toSignedInApp(visitor, ownerId)
	const topic = `/topics/${topicId}`
	const episode = `/episodes/${id}`
	const reads = [
		topic,
		`${topic}?poll=1`,
		`${topic}/page`,
		`${topic}/episodes?season=2026`,
		`${topic}/episodes/2026/1`,
		`${topic}/episodes/2026/1/page`,
		episode,
		`${episode}/transcript.html`,
		`${episode}/chapters.json`,
	]
	const denied = [
		...reads,
		`${episode}/audio.mp3`,
		`${episode}/video.mp4`,
		`${episode}/captions.vtt`,
		`${episode}/preview.png`,
	]
	// after the access ends, the owner alone gets the recovery page in place of the Topic's page
	const recoveryStatusByPath: Record<string, number> = {
		[topic]: 403,
		[`${topic}?poll=1`]: 403,
		[`${topic}/page`]: 200,
	}
	// A live grant allows private responses, including the owner's title.
	for (const path of reads) {
		const response = await owner.request(path)
		expect(response.status).toBe(200)
		expect(response.headers.get("cache-control")).toContain("private")
		if (path === episode) {
			expect(await response.text()).toContain(marker)
		}
	}
	// Direct access never includes discovery, even for an admin. Prove the search text itself matches.
	const request = { query: "private inspection", limit: 5 }
	expect(await toTextMatchQuery({ ...request, viewFilter: undefined })).toHaveLength(1)
	expect(await toTextMatchQuery({ ...request, viewFilter: toDiscoverableRepositoryFilter() })).toHaveLength(0)
	for (const userId of [null, ownerId]) {
		for (const isAdmin of [false, true]) {
			expect(await searchTopics({ ...request, userId, isAdmin, topicKind: "inspection" })).toHaveLength(0)
		}
	}

	// Accepting an invitation opens the Topic and its image for the subscriber with a live grant.
	const readerId = crypto.randomUUID()
	await db.insert(users).values({
		id: readerId,
		name: readerId,
		email: readerId + "@example.com",
		username: readerId,
		usernameNormalized: readerId,
		...toAcceptedTermsFields(),
	})
	try {
		// set the topic visibility and subscription
		await db.update(topics).set({ visibility: "invite" }).where(eq(topics.id, topicId))
		await db.insert(subscriptions).values({ topicId, subscriberUserId: readerId })
		const reader = toSignedInApp(visitor, readerId)
		// compare owner and reader access
		expect((await owner.request(topic)).status).toBe(200)
		expect((await reader.request(topic)).status).toBe(200)
		expect(await loadViewableNonPublicTopicIds(readerId, [topicId])).toEqual(new Set([topicId]))
		expect(await toTextMatchQuery({ ...request, viewFilter: toDiscoverableRepositoryFilter() })).toHaveLength(0)
		// Revocation closes both individual reads and batched image reads.
		await db
			.update(githubRepositoryGrants)
			.set({ revokedAt: new Date() })
			.where(eq(githubRepositoryGrants.ownerId, ownerId))
		// check visibility after revocation
		expect(await loadViewableNonPublicTopicIds(readerId, [topicId])).toEqual(new Set())
		for (const app of [visitor, toSignedInApp(visitor, crypto.randomUUID()), owner, reader]) {
			for (const path of denied) {
				// request every restricted path
				const response = await app.request(path, { headers: { Range: "bytes=0-31" } })
				const recoveryStatus = app === owner ? recoveryStatusByPath[path] : undefined
				expect(response.status, path).toBe(recoveryStatus ?? 404)
				expect(await response.text()).not.toContain(marker)
			}
		}
	} finally {
		// remove the test account
		await db.delete(users).where(eq(users.id, readerId))
	}
}

// Use the actual billing route against local plan rows. No checkout or product changes.
async function verifyInspectionReturn(ownerId: string): Promise<void> {
	const path = "/inspection-return?result=success"
	const app = toSignedInApp(billingRoute, ownerId)
	expect((await billingRoute.request("/inspect-private")).headers.get("location")).toBe(
		"/signup?next=%2Fapi%2Finspect-private",
	)
	const start = await app.request("/inspect-private")
	expect(start.headers.get("location")).toBe("/topics?inspect=new")
	const cookie = start.headers.get("set-cookie")?.split(";")[0] ?? ""
	expect(cookie.startsWith("private-inspection=")).toBe(true)
	const options = { headers: { cookie } }
	// A pending purchase, cancellation or forged intent cannot open the picker.
	const pending = await app.request(path, options)
	expect(pending.headers.get("location")).toBe("/plans?inspection=pending")
	expect(pending.headers.has("set-cookie")).toBe(false)
	expect((await app.request("/inspection-return?result=cancel", options)).headers.get("location")).toBe("/plans")
	expect((await app.request(path, { headers: { cookie: `${cookie}x` } })).headers.get("location")).toBe("/plans")
	expect((await toSignedInApp(billingRoute, crypto.randomUUID()).request(path, options)).headers.get("location")).toBe(
		"/plans",
	)
	// Only a verified Enterprise entitlement in storage authorizes the return.
	await db.update(users).set({ plan: "enterprise" }).where(eq(users.id, ownerId))
	const approved = await app.request(path, options)
	expect(approved.headers.get("location")).toBe("/topics?inspect=new")
	expect(approved.headers.get("set-cookie")).toContain("Max-Age=0")
	expect((await app.request("/inspect-private")).headers.get("location")).toBe("/topics?inspect=new")
}

async function verifySetup(ownerId: string): Promise<void> {
	// Take the signed installation URL through setup and stop before granting any GitHub account access.
	const app = toSignedInApp(githubAppRoute, ownerId)
	const connect = await app.request("/github-app/connect", { method: "POST" })
	expect(connect.status).toBe(200)
	const url = new URL((await connect.json()).url)
	expect(url.pathname).toBe("/apps/carlnotes-dev/installations/new")
	// An expired setup cannot begin OAuth, even if its signature still matches.
	await db
		.update(githubSetupStates)
		.set({ expiresAt: new Date(0) })
		.where(eq(githubSetupStates.ownerId, ownerId))
	expect(
		(await app.request(`/github-app/setup?installation_id=123&state=${url.searchParams.get("state")}`)).status,
	).toBe(400)
	const fresh = new URL((await (await app.request("/github-app/connect", { method: "POST" })).json()).url)
	const setup = `/github-app/setup?installation_id=123&state=${fresh.searchParams.get("state")}`
	// A different browser session for the same owner cannot consume either state.
	const otherSession = toSignedInApp(
		new Hono<AppEnv>()
			.use(async (c, next) => {
				c.set("sessionId", crypto.randomUUID())
				await next()
			})
			.route("/", githubAppRoute),
		ownerId,
	)
	// check session isolation
	expect((await otherSession.request(setup)).status).toBe(400)
	expect((await app.request(`${setup}x`)).status).toBe(400)
	// compare concurrent setup attempts
	const attempts = await Promise.all([app.request(setup), app.request(setup)])
	expect(attempts.map((response) => response.status).sort()).toEqual([302, 400])
	const target = new URL(attempts.find((response) => response.status === 302)?.headers.get("location") ?? "")
	// check the redirect target
	expect(target.pathname).toBe("/login/oauth/authorize")
	expect(target.searchParams.get("code_challenge_method")).toBe("S256")
	expect(target.searchParams.get("redirect_uri")).toBe("http://localhost:5173/api/github-app/callback")
	// extract state for the callback
	const callbackState = target.searchParams.get("state")
	expect(callbackState).not.toBe(fresh.searchParams.get("state"))
	const callback = `/github-app/callback?state=${callbackState}`
	// An invalid code cannot grant access. Reject a replay even when GitHub rejected the app credentials first.
	expect((await otherSession.request(`${callback}&code=wrong-session`)).status).toBe(400)
	const rejected = await app.request(`${callback}&code=invalid-diagnostic-code`)
	expect([403, 503]).toContain(rejected.status)
	expect(await rejected.json()).toEqual({
		error:
			rejected.status === 503
				? "CarlNotes can’t connect to GitHub right now. Please try again later."
				: "Could not verify your selected repositories. Reconnect GitHub.",
	})
	expect((await app.request(`${callback}&code=already-consumed`)).status).toBe(400)
	expect(await (await app.request("/github-app/repositories")).json()).toEqual({ repositories: [], nextCursor: null })
}

// Exercise a second insert batch, repeat IDs, renames, deselection and a separate installation.
async function verifyGrantSelection(ownerId: string, secret: string, ids: string[]): Promise<string> {
	const app = toSignedInApp(githubAppRoute, ownerId)
	const selection = Array.from({ length: 501 }, (_, index) => ({
		id: index + 1,
		full_name: `selected/repo-${index + 1}`,
		private: false,
	}))
	await replaceGitHubRepositoryGrants(ownerId, 987, selection)
	// read the repository list through the app
	const read = async (): Promise<{ id: string; fullName: string; isPrivate: boolean }[]> => {
		const repositories: { id: string; fullName: string; isPrivate: boolean }[] = []
		let cursor: string | null = null
		do {
			// Follow only this owner's active grants, including a short final page.
			const response = await app.request(`/github-app/repositories${cursor ? "?cursor=" + cursor : ""}`)
			expect(response.status).toBe(200)
			expect(response.headers.get("Cache-Control")).toContain("no-store")
			// Collect only the visible page.
			const page = await response.json()
			expect(page.repositories.length).toBeLessThanOrEqual(100)
			repositories.push(...page.repositories)
			cursor = page.nextCursor
		} while (cursor)
		return repositories
	}
	// find the expected grant
	const first = await read()
	expect(first).toHaveLength(501)
	expect(new Set(first.map((row) => row.id)).size).toBe(501)
	expect((await app.request("/github-app/repositories?cursor=1e3")).status).toBe(400)
	const grant = first.find((repository) => repository.fullName === "selected/repo-123")
	if (!grant) {
		throw new Error("Missing selected repository")
	}

	// The same installation can drop everything without disturbing another installation.
	const renamed = { id: 123, full_name: "private/example", private: true }
	await replaceGitHubRepositoryGrants(ownerId, 654, [{ id: 876, full_name: "other/repo", private: true }])
	await replaceGitHubRepositoryGrants(ownerId, 987, [renamed, renamed])
	expect(await read()).toHaveLength(2)
	await replaceGitHubRepositoryGrants(ownerId, 654, [])
	expect(await read()).toEqual([{ id: grant.id, fullName: renamed.full_name, isPrivate: true }])
	// Deliver real signed local requests before a Topic exists. No external installation is changed.
	const deliver = async (event: string, action: string, deliveryId: string = crypto.randomUUID()): Promise<void> => {
		const body = JSON.stringify({ installation: { id: 987 }, action, repositories_removed: [{ id: 123 }] })
		const signature = createHmac("sha256", secret).update(body).digest("hex")
		ids.push(deliveryId)
		const response = await githubAppRoute.request("/webhooks/github-app", {
			method: "POST",
			body,
			headers: {
				"x-github-event": event,
				"x-github-delivery": deliveryId,
				"x-hub-signature-256": `sha256=${signature}`,
			},
		})
		expect(response.status).toBe(200)
	}

	// Replaying a removal after reconnect must not revoke the fresh selection.
	const removed = crypto.randomUUID()
	await deliver("installation_repositories", "removed", removed)
	expect(await read()).toHaveLength(0)
	await replaceGitHubRepositoryGrants(ownerId, 987, [renamed])
	await deliver("installation_repositories", "removed", removed)
	expect(await read()).toHaveLength(1)

	// A webhook alone never restores access after suspension or uninstall.
	for (const action of ["suspend", "deleted"]) {
		await deliver("installation", action)
		await deliver("installation", "unsuspend")
		expect(await read()).toHaveLength(0)
		// refresh the repository list and verify the result
		await replaceGitHubRepositoryGrants(ownerId, 987, [renamed])
		expect(await read()).toEqual([{ id: grant.id, fullName: renamed.full_name, isPrivate: true }])
	}
	return grant.id
}

// Sign exactly the bytes sent. The route must reject any subsequent change and ignore duplicate deliveries.
async function verifyPush(topicId: string, secret: string, ids: string[]): Promise<void> {
	const send = async (id: string, branch: string, deleted = false, tamper = false): Promise<number> => {
		const body = JSON.stringify({
			installation: { id: 987 },
			repository: { id: 123, default_branch: "trunk" },
			// A late delivery may describe an older head. The worker resolves the current head itself.
			after: id === ids[3] ? "a".repeat(40) : "b".repeat(40),
			ref: `refs/heads/${branch}`,
			deleted,
		})
		const signature = createHmac("sha256", secret).update(body).digest("hex")
		const response = await githubAppRoute.request("/webhooks/github-app", {
			method: "POST",
			headers: { "x-github-event": "push", "x-github-delivery": id, "x-hub-signature-256": `sha256=${signature}` },
			body: tamper ? `${body} ` : body,
		})
		return response.status
	}
	// read the pending push window
	const pending = async (): Promise<{ first: Date | null; latest: Date | null } | undefined> =>
		(
			await db
				.select({ first: inspectionRepositories.firstPushAt, latest: inspectionRepositories.latestPushAt })
				.from(inspectionRepositories)
				.where(eq(inspectionRepositories.topicId, topicId))
		)[0]
	// check deliveries that must leave the window unchanged
	expect(await send(ids[0] ?? "", "trunk", false, true)).toBe(401)
	expect(await send(ids[1] ?? "", "main")).toBe(200)
	expect(await send(ids[2] ?? "", "trunk", true)).toBe(200)
	expect(await pending()).toEqual({ first: null, latest: null })
	// send a valid push and capture its time
	const validId = ids[0] ?? ""
	expect(await send(validId, "trunk")).toBe(200)
	const first = await pending()
	expect(first?.latest).toBeInstanceOf(Date)
	// compare duplicate and later deliveries
	expect(await send(validId, "trunk")).toBe(200)
	expect(await pending()).toEqual(first)
	expect(await send(ids[3] ?? "", "trunk")).toBe(200)
	// check both ends of the updated window
	const late = await pending()
	expect(late?.first).toEqual(first?.first)
	expect(late?.latest?.getTime()).toBeGreaterThan(first?.latest?.getTime() ?? 0)
}

test("development GitHub App setup and signed push delivery on isolated storage", async () => {
	// Restrict the test to the dev identity and a loopback proxy over disposable storage.
	const secret = Bun.env.GITHUB_APP_WEBHOOK_SECRET
	// require the test app and isolated database
	if (
		!secret ||
		Bun.env.GITHUB_APP_SLUG !== "carlnotes-dev" ||
		!Bun.env.DATABASE_WS_PROXY?.startsWith("127.0.0.1:") ||
		new URL(Bun.env.DATABASE_URL ?? "").hostname !== "postgres"
	) {
		throw new Error("Run the dev GitHub App smoke against isolated local storage")
	}
	// create the temporary owner and topic
	const ownerId = crypto.randomUUID()
	const topicId = crypto.randomUUID()
	const ids = Array.from({ length: 4 }, () => crypto.randomUUID())
	await db.insert(users).values({
		id: ownerId,
		name: ownerId,
		email: `${ownerId}@example.com`,
		username: ownerId,
		usernameNormalized: ownerId,
		plan: "free",
		...toAcceptedTermsFields(),
	})
	try {
		// Connect and select a repository while the owner is still on the free plan.
		await verifySetup(ownerId)
		await verifyInspectionReturn(ownerId)
		const grantId = await verifyGrantSelection(ownerId, secret, ids)
		await db.insert(topics).values({
			id: topicId,
			ownerId,
			name: "Private inspection",
			topicKind: "inspection",
			inspectionKind: "performance",
			visibility: "private",
			frequency: "weekly",
		})
		await db.insert(inspectionRepositories).values({
			topicId,
			ownerId,
			inspectionKind: "performance",
			githubRepositoryId: 123,
			githubOwner: "selected",
			githubName: "repository",
			defaultBranch: "default",
			repositoryVisibility: "private",
			githubGrantId: grantId,
			inspectableBytes: 400,
		})
		// exercise push delivery and private reads
		await verifyPush(topicId, secret, ids)
		await verifyPrivateReads(ownerId, topicId)
	} finally {
		// remove deliveries and temporary records
		await db.delete(githubAppDeliveries).where(inArray(githubAppDeliveries.id, ids))
		await db.delete(topics).where(eq(topics.id, topicId))
		await db.delete(users).where(eq(users.id, ownerId))
	}
}, 30000)
