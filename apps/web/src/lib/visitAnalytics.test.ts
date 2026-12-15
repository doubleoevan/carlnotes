// the path a visit reports, which never includes an id
import { expect, spyOn, test } from "bun:test"
import posthog from "posthog-js"
import { captureFilmVisitEvent, toReportedEvent } from "./visitAnalytics"

// the settings that keep a visit off the device and unidentified, asserted on the visitAnalytics.ts source
test("the client is configured to store nothing and identify nobody", async () => {
	const visitAnalyticsSource = await Bun.file(new URL("./visitAnalytics.ts", import.meta.url)).text()
	// no cookie, no profile, and no automatic capture or recording
	expect(visitAnalyticsSource).toContain('cookieless_mode: "always"')
	expect(visitAnalyticsSource).toContain('person_profiles: "never"')
	expect(visitAnalyticsSource).toContain("autocapture: false")
	expect(visitAnalyticsSource).toContain("disable_session_recording: true")
	// a page view is reported by hand, with its ids taken out
	expect(visitAnalyticsSource).toContain("capture_pageview: false")
	expect(visitAnalyticsSource).toContain("before_send: toReportedEvent")
})

// identifying a visitor would undo cookieless tracking, so nothing in the ui may call it
test("nothing in the ui identifies a visitor", async () => {
	const uiFiles = new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: new URL("../", import.meta.url).pathname })
	const identifyingFiles: string[] = []
	// collect every ui file that calls PostHog's identify or alias
	for (const uiFile of uiFiles) {
		const source = await Bun.file(new URL(`../${uiFile}`, import.meta.url)).text()
		if (/posthog\.(identify|alias)\s*\(/.test(source)) {
			identifyingFiles.push(uiFile)
		}
	}
	expect(identifyingFiles).toEqual([])
})

// posthog attaches the url to every event and captures the page leave on its own, so sanitizing the one page view
// this app captures would still ship the id in the url and in every automatic event
test("every event has its id taken out of both the url and the path, and the url's query string dropped", () => {
	const reportedEvent = toReportedEvent({
		event: "$pageleave",
		properties: {
			$current_url: "https://carlnotes.com/topics/bffe43c2-f706-4f92-88bd-df0c9fd8f9e8?ref=x",
			$pathname: "/topics/bffe43c2-f706-4f92-88bd-df0c9fd8f9e8",
		},
	} as never)
	expect(reportedEvent?.properties.$current_url).toBe("https://carlnotes.com/topics/:id")
	expect(reportedEvent?.properties.$pathname).toBe("/topics/:id")
})

// a visit event's own properties stay as sent, while its url is rewritten with every other event's
test("a visit event keeps its own properties and has its url rewritten", () => {
	const reportedEvent = toReportedEvent({
		event: "visit_topic_viewed",
		properties: {
			$current_url: "https://carlnotes.com/topics/bffe43c2-f706-4f92-88bd-df0c9fd8f9e8/agents",
			topicId: "bffe43c2-f706-4f92-88bd-df0c9fd8f9e8",
		},
	} as never)
	expect(reportedEvent?.properties.$current_url).toBe("https://carlnotes.com/topics/:id/:slug")
	expect(reportedEvent?.properties.topicId).toBe("bffe43c2-f706-4f92-88bd-df0c9fd8f9e8")
})

// the previous page's path, which posthog attaches to a page view and a page leave, loses its id too
test("the previous page's path has its id taken out", () => {
	const reportedEvent = toReportedEvent({
		event: "$pageview",
		properties: { $prev_pageview_pathname: "/profiles/5f3c9a", $referrer: "https://carlnotes.com/invite/abc123" },
	} as never)
	expect(reportedEvent?.properties.$prev_pageview_pathname).toBe("/profiles/:userId")
	expect(reportedEvent?.properties.$referrer).toBe("https://carlnotes.com/invite/:token")
})

// a web vitals event repeats the url inside each metric, as the metric's url and as its navigation's
test("every web vitals metric has its id taken out of its urls", () => {
	const topicUrl = "https://carlnotes.com/topics/bffe43c2/agents-weekly?token=secret-vitals"
	const reportedEvent = toReportedEvent({
		event: "$web_vitals",
		properties: {
			$current_url: topicUrl,
			$web_vitals_LCP_value: 1840,
			$web_vitals_LCP_event: { name: "LCP", value: 1840, $current_url: topicUrl, navigationURL: topicUrl },
			$web_vitals_INP_event: { name: "INP", value: 96, $current_url: topicUrl },
		},
	} as never)

	// the event's url and every metric's report the route's shape, and the id is nowhere
	const reportedUrl = "https://carlnotes.com/topics/:id/:slug"
	expect(reportedEvent?.properties.$current_url).toBe(reportedUrl)
	expect(reportedEvent?.properties.$web_vitals_LCP_event).toMatchObject({
		$current_url: reportedUrl,
		navigationURL: reportedUrl,
	})
	expect(reportedEvent?.properties.$web_vitals_INP_event).toMatchObject({ $current_url: reportedUrl })
	expect(JSON.stringify(reportedEvent)).not.toContain("bffe43c2")
	expect(JSON.stringify(reportedEvent)).not.toContain("secret")
})

// the web vitals start from the app's own chunk, with attribution off and no script loaded from posthog's asset host
test("the web vitals are captured without attribution or an external script", async () => {
	const visitAnalyticsSource = await Bun.file(new URL("./visitAnalytics.ts", import.meta.url)).text()
	expect(visitAnalyticsSource).toContain("capture_performance: { web_vitals: true, web_vitals_attribution: false }")
	expect(visitAnalyticsSource).toContain("disable_external_dependency_loading: true")
	expect(visitAnalyticsSource).toContain('import("posthog-js/dist/web-vitals")')
})

// remove tokens, query strings, fragments, raw campaigns and third-party paths before reporting
test("no url keeps its query string or its fragment", () => {
	const reportedEvent = toReportedEvent({
		event: "$pageview",
		properties: {
			$current_url: "https://carlnotes.com/reset-password?token=secret-reset#form",
			$referrer: "https://news.example.com/item?id=secret-referrer",
			$session_entry_url: "https://carlnotes.com/unsubscribe?token=secret-unsubscribe",
			utm_source: "newsletter",
		},
	} as never)
	expect(reportedEvent?.properties).toEqual({
		$current_url: "https://carlnotes.com/reset-password",
		$referrer: "news.example.com",
		$session_entry_url: "https://carlnotes.com/unsubscribe",
	})
})

// an event with nothing to rewrite passes through, so the hook never drops one
test("an event with no url or path is returned unchanged", () => {
	expect(toReportedEvent(null)).toBeNull()
	const plainEvent = { event: "$pageview", properties: {} }
	expect(toReportedEvent(plainEvent as never)).toBe(plainEvent as never)
})

// a film event sends only the ids and short codes its type names, and nothing without a key
test("a film visit event sends only its ids, and nothing without a PostHog key", async () => {
	// no key sends nothing
	const { startVisitAnalytics, captureVisit, captureVisitEvent } = await import("./visitAnalytics")
	const init = spyOn(posthog, "init").mockImplementation(() => posthog)
	const register = spyOn(posthog, "register").mockImplementation(() => {})
	const capture = spyOn(posthog, "capture").mockReturnValue(undefined)
	const previousKey = Bun.env.VITE_POSTHOG_KEY
	Bun.env.VITE_POSTHOG_KEY = ""
	captureFilmVisitEvent("visit_episode_video_section_toggled", { topicId: "topic-1", isOpen: false })
	expect(capture).not.toHaveBeenCalled()

	// a key sends the event with the topic's id and the choice alone
	Bun.env.VITE_POSTHOG_KEY = "test-key"
	try {
		captureFilmVisitEvent("visit_episode_video_section_toggled", { topicId: "topic-1", isOpen: false })
		captureVisit()
		captureVisitEvent("chat_suggested_reply_shown", { source: "local" })
		captureVisitEvent("chat_suggested_reply_accepted", { source: "local" })
		expect(capture).not.toHaveBeenCalled()

		// the client's load sends the queued events in order
		await startVisitAnalytics()
		expect(capture.mock.calls.map(([name]) => name)).toEqual([
			"visit_episode_video_section_toggled",
			"$pageview",
			"chat_suggested_reply_shown",
			"chat_suggested_reply_accepted",
		])
		expect(capture.mock.calls.slice(-2).map(([, properties]) => properties)).toEqual([
			{ source: "local" },
			{ source: "local" },
		])
	} finally {
		// restore the key and the spy
		Bun.env.VITE_POSTHOG_KEY = previousKey
		capture.mockRestore()
		init.mockRestore()
		register.mockRestore()
	}
})

// capture both landing markers with the same browser and analytics client
for (const visitReferrer of ["topic-widget", "inspection-badge"]) {
	test(`only a tagged topic landing reports ${visitReferrer} without its slug or query`, async () => {
		// intercept the anonymous client before it starts
		const { startVisitAnalytics, captureVisit } = await import("./visitAnalytics")
		const posthogInitSpy = spyOn(posthog, "init").mockImplementation(() => posthog)
		const posthogRegisterSpy = spyOn(posthog, "register").mockImplementation(() => {})
		const posthogCaptureSpy = spyOn(posthog, "capture").mockReturnValue(undefined)
		const previousProjectKey = Bun.env.VITE_POSTHOG_KEY
		Bun.env.VITE_POSTHOG_KEY = "test-key"

		// contrast the tagged Topic with an unrelated page and an unknown marker
		const pageLocation = {
			origin: "https://carlnotes.com",
			pathname: "/topics/test/private",
			search: `?ref=${visitReferrer}&badgeKind=security`,
		}
		Object.assign(globalThis, { window: { location: pageLocation } })
		try {
			await startVisitAnalytics()
			captureVisit()
			pageLocation.pathname = "/search"
			captureVisit()

			// omit unknown markers even on a Topic
			pageLocation.pathname = "/topics/another/private"
			pageLocation.search = "?ref=elsewhere"
			captureVisit()
			const pageViews = posthogCaptureSpy.mock.calls
				.filter(([eventName]) => eventName === "$pageview")
				.map(([, eventProperties]) => eventProperties)
			expect(pageViews[0]).toEqual({ $current_url: "https://carlnotes.com/topics/:id/:slug", ref: visitReferrer })
			expect(pageViews[2]).toEqual({ $current_url: "https://carlnotes.com/topics/:id/:slug" })

			// count the badge once and discard all private path components
			const badgeVisits = posthogCaptureSpy.mock.calls.filter(
				([eventName]) => eventName === "visit_inspection_badge_clicked",
			)
			expect(badgeVisits).toHaveLength(visitReferrer === "inspection-badge" ? 1 : 0)
			if (visitReferrer === "inspection-badge") {
				expect(badgeVisits[0]?.[1]).toEqual({ kind: "security" })
			}
			expect(JSON.stringify(posthogCaptureSpy.mock.calls)).not.toContain("private")
		} finally {
			// restore the client, key and browser environment
			Reflect.deleteProperty(globalThis, "window")
			Bun.env.VITE_POSTHOG_KEY = previousProjectKey
			posthogCaptureSpy.mockRestore()
			posthogInitSpy.mockRestore()
			posthogRegisterSpy.mockRestore()
		}
	})
}
