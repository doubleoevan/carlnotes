import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { generateKeyPairSync } from "node:crypto"
import { GitHubAccessRemovedError, listAuthorizedRepositories } from "./githubApp"
import { saveEnvSettings } from "./savedEnvSettings"

// use a temporary test identity and intercept every provider request
const settings = {
	GITHUB_APP_ID: "1",
	GITHUB_APP_SLUG: "example",
	GITHUB_APP_CLIENT_ID: "client",
	GITHUB_APP_CLIENT_SECRET: "test",
	GITHUB_APP_WEBHOOK_SECRET: "test",
	BETTER_AUTH_SECRET: "test",
	GITHUB_APP_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 })
		.privateKey.export({ type: "pkcs8", format: "pem" })
		.toString(),
}
const restore = saveEnvSettings(Object.keys(settings))
afterEach(() => {
	mock.restore()
	restore()
})

function stubGitHubInstallation(total: number, failureCase?: number | "all" | "duplicate"): () => number {
	// model page latency while keeping the handshake independent of page timing
	Object.assign(Bun.env, settings)
	let active = 0
	let peakRequestCount = 0
	spyOn(globalThis, "fetch").mockImplementation((async (input) => {
		const url = new URL(String(input))
		if (url.pathname === "/app") {
			return Response.json({
				id: 1,
				slug: "example",
				client_id: "client",
				permissions: { contents: "read", metadata: "read" },
				events: ["push"],
			})
		}
		if (url.pathname === "/user") {
			return Response.json({ id: 1 })
		}
		if (url.pathname.endsWith("/access_token")) {
			return Response.json({ access_token: "test" })
		}

		// complete adjacent pages out of order
		const page = Number(url.searchParams.get("page"))
		peakRequestCount = Math.max(peakRequestCount, ++active)
		await Bun.sleep(total >= 10000 ? 0 : page % 2 ? 10 : 15)
		active--
		// simulate a failed page
		if (page === failureCase || (failureCase === "all" && page > 1)) {
			return new Response(null, { status: 404 })
		}
		// construct the requested repository range
		const start = (page - 1) * 100
		const repositories = Array.from({ length: Math.min(100, total - start) }, (_, i) => ({
			id: failureCase === "duplicate" && page === 2 && i === 0 ? 1 : start + i + 1,
			full_name: "example/project",
			private: true,
			archived: i === 0,
			permissions: { pull: i !== 1 },
		}))
		return Response.json({ total_count: total, repositories })
	}) as typeof fetch)
	return () => peakRequestCount
}

test("installation pages overlap with bounded concurrency and retain order and access filters", async () => {
	const peakRequestCount = stubGitHubInstallation(450)
	const { authorizedRepositories } = await listAuthorizedRepositories("state", "code", 1)
	expect(authorizedRepositories.map((row) => row.id)).toEqual(
		Array.from({ length: 450 }, (_, i) => i + 1).filter((id) => (id - 1) % 100 >= 2),
	)
	expect(peakRequestCount()).toBeGreaterThan(1)
	expect(peakRequestCount()).toBeLessThanOrEqual(4)
})

test("a failed installation page rejects the entire selection", async () => {
	stubGitHubInstallation(450, 3)
	await expect(listAuthorizedRepositories("state", "code", 1)).rejects.toBeInstanceOf(GitHubAccessRemovedError)
})

test("one hundred full installation pages still exceed the selection limit", async () => {
	stubGitHubInstallation(10000)
	await expect(listAuthorizedRepositories("state", "code", 1)).rejects.toThrow("selection limit")
})

test("a repeated repository cannot hide behind an archive filter", async () => {
	stubGitHubInstallation(250, "duplicate")
	await expect(listAuthorizedRepositories("state", "code", 1)).rejects.toThrow("changed while loading")
})
test("concurrent access failures preserve the caller's access-removed handling", async () => {
	stubGitHubInstallation(450, "all")
	await expect(listAuthorizedRepositories("state", "code", 1)).rejects.toBeInstanceOf(GitHubAccessRemovedError)
})
