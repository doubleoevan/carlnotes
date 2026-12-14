// the root's session read as the server renders each path: every page but a widget reads the session as it always has,
// and a widget reads none
import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test"
import * as auth from "@carlnotes/client/authClient"
import { RouterProvider } from "@tanstack/react-router"
import { renderToString } from "react-dom/server"
import { loadRouter } from "./-loadRouter"

// the real fetch, restored after the tests
const realFetch = globalThis.fetch

// a fake fetch that answers every api read with a 404
beforeAll(() => {
	globalThis.fetch = (() =>
		Promise.resolve(Response.json({ error: "not found" }, { status: 404 }))) as unknown as typeof fetch
})
afterAll(() => {
	globalThis.fetch = realFetch
})

// put the auth client back after each test
afterEach(() => {
	mock.restore()
})

// render a path with vienna signed in, and return the html and how many times a component read the session
async function renderSignedIn(path: string): Promise<{ html: string; sessionReadCount: number }> {
	const useSession = mock(() => ({
		data: { user: { id: "user-1", name: "vienna", username: "vienna", avatarSource: "initials" } },
		isPending: false,
	}))
	spyOn(auth, "authClient").mockReturnValue({ useSession } as unknown as ReturnType<typeof auth.authClient>)
	const { router } = await loadRouter(path)
	const html = renderToString(<RouterProvider router={router} />)
	return { html, sessionReadCount: useSession.mock.calls.length }
}

test("the home, a topic page, the login page, and a signed-in route each read the session", async () => {
	for (const path of ["/", "/topics/topic-1", "/login", "/account"]) {
		const { sessionReadCount } = await renderSignedIn(path)
		expect({ path, isSessionRead: sessionReadCount > 0 }).toEqual({ path, isSessionRead: true })
	}
})

test("a signed-in route shows its user", async () => {
	const { html } = await renderSignedIn("/account")
	expect(html).toContain('<span class="sr-only">User menu</span>')
})

test("a topic widget reads no session", async () => {
	const { sessionReadCount } = await renderSignedIn("/embed/topics/topic-1")
	expect(sessionReadCount).toBe(0)
})
