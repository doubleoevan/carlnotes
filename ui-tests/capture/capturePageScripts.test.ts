// the layout held through a full-page image: the one-pixel size that Chromium passes through never reaches the page's
// resize observers, resize listeners or media queries, and the real sizes still do
import { afterEach, expect, test } from "bun:test"
import { ignoreScreenshotResize } from "./capturePageScripts"

// the test process's own window, put back after each test
const originalWindow = globalThis.window
afterEach(() => {
	globalThis.window = originalWindow
})

// a page at the desktop width, whose resize observer and media query list the test fires by hand
function installPage(): {
	page: EventTarget & { innerWidth: number }
	mediaQueryList: EventTarget
	observerCallbacks: (() => void)[]
} {
	// the callback that the native observer was given, and the one media query list
	const observerCallbacks: (() => void)[] = []
	const mediaQueryList = new EventTarget()
	function NativeResizeObserver(onResize: () => void): void {
		observerCallbacks.push(onResize)
	}

	// the window that the script changes
	const page = Object.assign(new EventTarget(), {
		innerWidth: 1280,
		matchMedia: () => mediaQueryList,
		ResizeObserver: NativeResizeObserver,
	})
	globalThis.window = page as unknown as typeof window
	ignoreScreenshotResize()
	return { page, mediaQueryList, observerCallbacks }
}

test("the page hears real sizes and never the one-pixel size", () => {
	// a page that counts what it hears from each source
	const { page, mediaQueryList, observerCallbacks } = installPage()
	const heardSources: string[] = []
	new window.ResizeObserver(() => heardSources.push("observer"))
	window.addEventListener("resize", () => heardSources.push("resize"))
	window.matchMedia("(max-width: 48rem)").addEventListener("change", () => heardSources.push("media query"))

	// every source fires at the one-pixel size, then at the real size
	for (const innerWidth of [1, 1280]) {
		page.innerWidth = innerWidth
		observerCallbacks[0]?.()
		page.dispatchEvent(new Event("resize"))
		mediaQueryList.dispatchEvent(new Event("change"))
		expect(heardSources).toEqual(innerWidth === 1 ? [] : ["observer", "resize", "media query"])
	}
})
