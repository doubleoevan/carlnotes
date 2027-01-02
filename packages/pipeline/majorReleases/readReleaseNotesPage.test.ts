import { afterEach, expect, type Mock, mock, spyOn, test } from "bun:test"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { readReleaseNotesPage } from "./readReleaseNotesPage"

const MAKER_PAGE_URL = "https://blog.acme.dev/kettle-2/"

afterEach(() => mock.restore())

function stubMakerPage({
	pageBody,
	contentType = "text/html; charset=utf-8",
	statusCode: status = 200,
}: {
	pageBody: BodyInit | null
	contentType?: string
	statusCode?: number
}): Mock<typeof publicFetch.fetchPublicUrl> {
	return spyOn(publicFetch, "fetchPublicUrl").mockImplementation(
		async () => new Response(pageBody, { status, headers: { "Content-Type": contentType } }),
	)
}

test("an internal address behind a link is never requested", async () => {
	let requestCount = 0
	using internalServer = Bun.serve({
		port: 0,
		fetch: () => {
			requestCount++
			return new Response("a secret of the network")
		},
	})

	// the same check covers every redirect
	for (const internalUrl of [
		`http://127.0.0.1:${internalServer.port}/`,
		`http://localhost:${internalServer.port}/`,
		`http://[::1]:${internalServer.port}/`,
		"http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.1/",
		"file:///etc/passwd",
	]) {
		await expect(readReleaseNotesPage(internalUrl)).rejects.toThrow()
	}
	expect(requestCount).toBe(0)
})

test("only the main part of a page is read", async () => {
	stubMakerPage({
		pageBody: `<head><title>Blog</title></head><body><nav>Posts</nav><main><nav>Contents</nav><h1>Kettle&nbsp;2</h1>
		<p>The whistle is <b>gone</b>.</p><script>track()</script><ul><li>Lids need a hinge</li></ul></main>
		<footer>Imprint</footer></body>`,
	})
	expect(await readReleaseNotesPage(MAKER_PAGE_URL)).toBe(
		"# Kettle 2\n\n\t\tThe whistle is gone.\n\n- Lids need a hinge",
	)

	// a page can mark no main part
	stubMakerPage({
		pageBody: "<body><nav>Posts</nav><h1>Kettle 2</h1><p>The whistle is gone.</p><footer>Imprint</footer></body>",
	})
	expect(await readReleaseNotesPage(MAKER_PAGE_URL)).toBe("# Kettle 2\nThe whistle is gone.")
})

test("a file of a repository is read from its raw address", async () => {
	const fetchSpy = stubMakerPage({ pageBody: "# Kettle 2 <br>", contentType: "text/plain; charset=utf-8" })
	expect(await readReleaseNotesPage("https://github.com/acme/kettle/blob/v2.0.0/docs/UPGRADE.md")).toBe(
		"# Kettle 2 <br>",
	)
	expect(fetchSpy.mock.calls[0]?.[0]).toBe("https://raw.githubusercontent.com/acme/kettle/v2.0.0/docs/UPGRADE.md")
})

test("a page that is gone, refuses the request or is an image has no text", async () => {
	for (const statusCode of [404, 410, 403]) {
		stubMakerPage({ pageBody: "No", contentType: "text/html", statusCode })
		expect(await readReleaseNotesPage(MAKER_PAGE_URL)).toBeNull()
	}
	stubMakerPage({ pageBody: "bytes", contentType: "image/png" })
	expect(await readReleaseNotesPage(MAKER_PAGE_URL)).toBeNull()
})

test("a host that doesn't respond is asked three times", async () => {
	spyOn(Bun, "sleep").mockResolvedValue()
	const fetchSpy = stubMakerPage({ pageBody: "Try later", contentType: "text/html", statusCode: 503 })
	await expect(readReleaseNotesPage(MAKER_PAGE_URL)).rejects.toHaveProperty("status", 503)
	expect(fetchSpy).toHaveBeenCalledTimes(3)
})
