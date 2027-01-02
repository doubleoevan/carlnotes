// tests for the Topics page's addresses for a new inspection: a return from GitHub leads to the page that asked for the
// connection, or opens the new inspection dialog
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as inspectionClient from "@carlnotes/client/inspectionClient"
import * as router from "@tanstack/react-router"
import { type HookTestHarness, renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import * as githubReturnPathStore from "@/stores/githubReturnPathStore"
import { useInspectParameter } from "./useInspectParameter"

let harness: HookTestHarness<void> | undefined
afterEach(async () => {
	await harness?.close()
	harness = undefined
	mock.restore()
})

// opens the Topics page at an address, with the return path that the tab kept, and returns the recorded calls and the
// address that is left
async function openTopicsPage({
	urlSearch,
	githubReturnPath,
	isSignedIn = true,
}: {
	urlSearch: string
	githubReturnPath: string | null
	isSignedIn?: boolean
}): Promise<{ navigate: ReturnType<typeof mock>; setShowInspection: ReturnType<typeof mock>; pageUrl: string }> {
	const navigate = mock()
	const setShowInspection = mock()
	spyOn(router, "useNavigate").mockReturnValue(navigate as never)
	spyOn(githubReturnPathStore, "takeGithubReturnPath").mockReturnValue(githubReturnPath)

	// mount with no effect to run, because the harness brings the window whose address the hook reads
	harness = await renderTestHook(() => useInspectParameter({ isSignedIn: false, setShowInspection }))
	const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } }
	happyDOM.setURL(`https://carlnotes.example.com/topics${urlSearch}`)
	await harness.render(() => useInspectParameter({ isSignedIn, setShowInspection }))
	return { navigate, setShowInspection, pageUrl: window.location.href }
}

test("a return from GitHub leads back to the page that asked for the connection", async () => {
	const { navigate, setShowInspection, pageUrl } = await openTopicsPage({
		urlSearch: "?inspect=connected",
		githubReturnPath: "/invite/transfer-1",
	})
	expect(navigate.mock.calls).toEqual([[{ to: "/invite/transfer-1", replace: true }]])
	expect(setShowInspection).not.toHaveBeenCalled()

	// the page's own address is clean again, so going back repeats nothing
	expect(pageUrl).toBe("https://carlnotes.example.com/topics")
})

test("a return from GitHub opens the new inspection dialog if the tab kept no page", async () => {
	const { navigate, setShowInspection } = await openTopicsPage({
		urlSearch: "?inspect=connected",
		githubReturnPath: null,
	})
	expect(setShowInspection.mock.calls).toEqual([[true]])
	expect(navigate).not.toHaveBeenCalled()
})

test("a return from the checkout opens the dialog, also after the user gave up a connection to GitHub", async () => {
	const { navigate, setShowInspection } = await openTopicsPage({
		urlSearch: "?inspect=new",
		githubReturnPath: "/invite/transfer-1",
	})
	expect(setShowInspection.mock.calls).toEqual([[true]])
	expect(navigate).not.toHaveBeenCalled()

	// the kept page is dropped, so the next return from GitHub in this tab doesn't lead to that page
	expect(githubReturnPathStore.takeGithubReturnPath).toHaveBeenCalledTimes(1)
})

test("a connection that starts on the Topics page drops the kept page and opens GitHub", async () => {
	const startGithubInstallationSpy = spyOn(inspectionClient, "startGithubInstallation").mockResolvedValue(
		"https://github.example.com/apps/carlnotes/installations/new",
	)
	const { navigate, setShowInspection } = await openTopicsPage({
		urlSearch: "?inspect=connect",
		githubReturnPath: "/invite/transfer-1",
	})
	await waitForHook(() => startGithubInstallationSpy.mock.calls.length === 1)
	expect(githubReturnPathStore.takeGithubReturnPath).toHaveBeenCalledTimes(1)
	expect(navigate).not.toHaveBeenCalled()
	expect(setShowInspection).not.toHaveBeenCalled()
})

test("a visitor and an ordinary visit change nothing", async () => {
	const visitorTopicsPage = await openTopicsPage({
		urlSearch: "?inspect=connected",
		githubReturnPath: null,
		isSignedIn: false,
	})
	expect(visitorTopicsPage.setShowInspection).not.toHaveBeenCalled()
	expect(visitorTopicsPage.pageUrl).toContain("?inspect=connected")
	await harness?.close()

	// an address without the parameter keeps the return path for later
	const userTopicsPage = await openTopicsPage({ urlSearch: "", githubReturnPath: "/invite/transfer-1" })
	expect(userTopicsPage.navigate).not.toHaveBeenCalled()
	expect(githubReturnPathStore.takeGithubReturnPath).not.toHaveBeenCalled()
})
