// the root page's dialog for a refused copy, mounted in the browser environment over two empty pages
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as authClientModule from "@carlnotes/client/authClient"
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router"
import { act, type ReactNode } from "react"
import * as toastHost from "@/components/primitives/sonner"
import { type HookTestHarness, renderTestHook } from "@/lib/hookTestHarness"
import * as visitAnalytics from "@/lib/visitAnalytics"
import { saveUncopiedText, useUncopiedText } from "@/stores/uncopiedTextStore"
import { Route } from "./__root"

let harness: HookTestHarness<string | null> | undefined
afterEach(async () => {
	await harness?.close()
	harness = undefined
	saveUncopiedText(null)
	mock.restore()
})

test("the dialog of a refused copy closes when another page opens", async () => {
	// mock a visitor, and leave out the toast host and the visit analytics
	spyOn(authClientModule, "authClient").mockReturnValue({
		useSession: () => ({ data: null, isPending: false }),
	} as never)
	spyOn(toastHost, "Toaster").mockReturnValue(null as never)
	spyOn(visitAnalytics, "startVisitAnalytics").mockResolvedValue(undefined as never)
	spyOn(visitAnalytics, "captureVisit").mockReturnValue(undefined as never)

	// mount nothing first, because the harness brings the window that the router reads
	let rootPage: ReactNode = null
	harness = await renderTestHook(useUncopiedText, () => rootPage)
	window.scrollTo = globalThis.scrollTo = () => {}
	const rootRoute = createRootRoute({ component: Route.options.component })
	const router = createRouter({
		routeTree: rootRoute.addChildren(
			["/topics", "/activity"].map((pagePath) => createRoute({ getParentRoute: () => rootRoute, path: pagePath })),
		),
		history: createMemoryHistory({ initialEntries: ["/topics"] }),
	})
	rootPage = <RouterProvider router={router as never} />
	await harness.render()
	await act(async () => saveUncopiedText("the prompt"))
	expect(harness.read()).toBe("the prompt")

	// a new search parameter on the same page keeps the text, and another page clears the text
	await act(() => router.navigate({ href: "/topics?sort=newest" }))
	expect(harness.read()).toBe("the prompt")
	await act(() => router.navigate({ href: "/activity" }))
	expect(harness.read()).toBeNull()
})
