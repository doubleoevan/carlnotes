// the Dashboard's events: the view and the trend's range each send the Dashboard's properties and the choice alone,
// never an item's title. Carl's AI summary sits in the bar chart's card, with its placeholder there while it loads
import { expect, spyOn, test } from "bun:test"
import * as dashboardClient from "@carlnotes/client/dashboardClient"
import * as pageReads from "@carlnotes/client/pageReadClient"
import type { AnalyticsEventProperties, VisitAnalyticsEvent } from "@carlnotes/contracts/analyticsEvents"
import { Dashboard, type DashboardElements } from "@carlnotes/core/components/Dashboard"
import { toDashboardAiSummaryRefetchInterval } from "@carlnotes/core/hooks/useDashboardSnapshot"
import { usePlatformDashboard } from "@carlnotes/core/hooks/usePlatformDashboard"
import { STORY_TOPIC_DASHBOARD, toStoryPlatformDashboard } from "@carlnotes/core/lib/dashboardStories"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"

// a chart renderer that draws its name, so the test sees which charts drew
const toChartStub = (name: string) => () => <div data-chart={name} />

// plain elements a test can drive: native selects and divs for the rest
const ELEMENTS: DashboardElements = {
	BarChart: toChartStub("bar"),
	PieChart: toChartStub("pie"),
	WordCloud: toChartStub("wordCloud"),
	TrendChart: toChartStub("trend"),
	PlaceMap: toChartStub("map"),
	Rows: ({ children }) => <div>{children}</div>,
	PairRow: ({ children }) => <div>{children}</div>,
	Section: ({ value, children }) => <section data-section={value}>{children}</section>,
	Card: ({ controls, aiSummary, children }) => (
		<div>
			{controls}
			{aiSummary}
			{children}
		</div>
	),
	EmptyCard: ({ controls, aiSummary, children }) => (
		<div>
			{controls}
			{aiSummary}
			<p>{children}</p>
		</div>
	),
	LoadingCard: ({ controls, aiSummary }) => (
		<div>
			{controls}
			{aiSummary}
			<p>Loading</p>
		</div>
	),
	UpdatesTitle: ({ children }) => <h3>{children}</h3>,
	AiSummary: ({ children }) => <p data-ai-summary>{children}</p>,
	AiSummaryShape: () => <p data-ai-summary-shape />,
	Select: ({ label, value, choices, onChange }) => (
		<select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
			{choices.map((choice) => (
				<option key={choice.value} value={choice.value}>
					{choice.label}
				</option>
			))}
		</select>
	),
	RadioGroup: { Group: ({ children }) => <div>{children}</div>, Option: () => null },
}

test("each control sends its event with the Dashboard's properties and its choice alone", async () => {
	// the events sent
	const sentEvents: [VisitAnalyticsEvent, AnalyticsEventProperties][] = []
	const harness = await renderTestHook(
		() => null,
		() => (
			<Dashboard
				dashboardKind="topicDashboard"
				subjectId="user-vienna"
				hasFullAccess={false}
				isOwner={false}
				initialDashboard={STORY_TOPIC_DASHBOARD}
				seriesColors={["#000"]}
				captureVisitEvent={(event, properties) => sentEvents.push([event, properties])}
				onItemPress={() => {}}
				elements={ELEMENTS}
			/>
		),
	)
	try {
		// the five charts draw from the server's read
		const { container } = harness
		expect([...container.querySelectorAll("[data-chart]")].map((chart) => chart.getAttribute("data-chart"))).toEqual([
			"bar",
			"pie",
			"wordCloud",
			"trend",
			"map",
		])
		// Only Popular includes the Brews News heading beside its item selector.
		const titles = [...container.querySelectorAll("h3")]
		expect(titles.map((title) => title.textContent)).toEqual(["Brews News"])
		expect(titles[0]?.nextElementSibling?.getAttribute("aria-label")).toBe("Popular items")
		// Carl's AI summary shows once, in the bar chart's card
		const aiSummaries = [...container.querySelectorAll("[data-ai-summary]")]
		expect(aiSummaries.map((aiSummary) => aiSummary.closest("[data-section]")?.getAttribute("data-section"))).toEqual([
			"bar",
		])
		expect(aiSummaries[0]?.textContent).toBe(STORY_TOPIC_DASHBOARD.aiSummary ?? "")

		// the view is sent once
		const eventProperties = { dashboardKind: "topicDashboard", subjectId: "user-vienna", isOwner: false }
		expect(sentEvents).toEqual([["social_dashboard_view", eventProperties]])

		// the trend's range
		const rangeSelect = container.querySelector<HTMLSelectElement>('select[aria-label="Trend range"]')
		await act(async () => {
			if (rangeSelect) {
				rangeSelect.value = "90"
				rangeSelect.dispatchEvent(new window.Event("change", { bubbles: true }) as unknown as Event)
			}
		})
		expect(sentEvents.slice(1)).toEqual([
			["social_dashboard_range_change", { ...eventProperties, chart: "trend", rangeDays: "90" }],
		])

		// no event names an item
		expect(JSON.stringify(sentEvents)).not.toContain("LLM tooling")
	} finally {
		await harness.close()
	}
})

test("the bar chart's loading card holds the AI summary's placeholder while the snapshot loads", async () => {
	// a snapshot read that never returns
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
		(() => new Promise(() => {})) as unknown as typeof fetch,
	)
	const harness = await renderTestHook(
		() => null,
		() => (
			<Dashboard
				dashboardKind="topicDashboard"
				subjectId="user-vienna"
				hasFullAccess={false}
				isOwner={false}
				initialDashboard={null}
				seriesColors={["#000"]}
				captureVisitEvent={() => {}}
				onItemPress={() => {}}
				elements={ELEMENTS}
			/>
		),
	)
	try {
		// one placeholder, in the bar chart's section
		const shapes = [...harness.container.querySelectorAll("[data-ai-summary-shape]")]
		expect(shapes.map((shape) => shape.closest("[data-section]")?.getAttribute("data-section"))).toEqual(["bar"])
	} finally {
		await harness.close()
		fetchSpy.mockRestore()
	}
})

// change the selection through the chart control
async function chooseItems(container: HTMLElement, chart: string, choice: string): Promise<void> {
	const select = container.querySelector<HTMLSelectElement>(`select[aria-label="${chart} items"]`)
	if (!select) {
		throw new Error(`Missing selector for ${chart}`)
	}
	await act(async () => {
		select.value = choice
		select.dispatchEvent(new window.Event("change", { bubbles: true }) as unknown as Event)
	})
}

test("Popular uses the profile ranking until Carl's note arrives and switches notes independently of Slices", async () => {
	// start with the visible Topic's ranking
	const fetchDashboardSnapshot = spyOn(dashboardClient, "fetchDashboard").mockImplementation(async ({ selection }) => ({
		...STORY_TOPIC_DASHBOARD,
		aiSummary: `Note for ${selection}.`,
	}))
	const harness = await renderTestHook(
		() => null,
		() => (
			<Dashboard
				dashboardKind="topicDashboard"
				subjectId="user-vienna"
				hasFullAccess={false}
				isOwner={false}
				initialDashboard={{ ...STORY_TOPIC_DASHBOARD, aiSummary: null }}
				seriesColors={["#000"]}
				captureVisitEvent={() => {}}
				onItemPress={() => {}}
				elements={ELEMENTS}
			/>
		),
	)
	try {
		// check the opening fallback again after changing selections
		const note = () => harness.container.querySelector("[data-ai-summary]")?.textContent
		const original = note()
		expect(original).toContain("topics")
		expect(original).toContain(STORY_TOPIC_DASHBOARD.series?.bars[0]?.title ?? "")
		await chooseItems(harness.container, "Popular", "finding")
		await waitForHook(() => note() === "Note for finding.")
		await chooseItems(harness.container, "Slices", "topicPost")
		await waitForHook(() => fetchDashboardSnapshot.mock.calls.length === 2)
		expect(note()).toBe("Note for finding.")
		await chooseItems(harness.container, "Popular", "topicPost")
		await waitForHook(() => note() === "Note for topicPost.")
		await chooseItems(harness.container, "Popular", "topic")
		expect(note()).toBe(original)
	} finally {
		await harness.close()
		fetchDashboardSnapshot.mockRestore()
	}
})

test.each(["week", "day"] as const)("Popular follows all five %s selections and hides stale notes", async (window) => {
	// hold the first response until the loading state is visible
	const initialPage = toStoryPlatformDashboard(window)
	const pending = Promise.withResolvers<void>()
	const fetchDashboardSnapshot = spyOn(dashboardClient, "fetchPlatformDashboardSeries").mockImplementation(
		async (_, selection) => {
			await pending.promise
			return { version: initialPage.version, series: initialPage.series, aiSummary: `Note for ${selection}.` }
		},
	)
	const harness = await renderTestHook(
		() =>
			usePlatformDashboard({
				window,
				initialPage,
				seriesColors: ["#000"],
				onItemPress: () => {},
				elements: ELEMENTS,
			}),
		({ charts }) => charts,
	)
	try {
		// hide the opening AI summary while the new ranking loads
		const note = () => harness.container.querySelector("[data-ai-summary]")?.textContent
		expect(note()).toBe(initialPage.head.description)
		await chooseItems(harness.container, "Popular", "finding")
		expect(note()).toBeUndefined()
		expect(harness.container.querySelector("[data-ai-summary-shape]")).not.toBeNull()
		pending.resolve()
		await waitForHook(() => note() === "Note for finding.")

		// keep the bar chart's selection when changing the pie chart
		for (const selection of ["topicPost", "video", "audio"]) {
			await chooseItems(harness.container, "Popular", selection)
			await waitForHook(() => note() === `Note for ${selection}.`)
		}
		await chooseItems(harness.container, "Slices", "finding")
		expect(note()).toBe("Note for audio.")
		await chooseItems(harness.container, "Popular", "topic")
		expect(note()).toBe(initialPage.head.description)
	} finally {
		pending.resolve()
		await harness.close()
		fetchDashboardSnapshot.mockRestore()
	}
})

test("start a series while the page loads and show only matching revisions after refetch", async () => {
	// Hold the page beyond the mismatch delay and return the series immediately.
	const first = toStoryPlatformDashboard("week")
	const next = { ...first, version: "updated-week" }
	const pending = Promise.withResolvers<typeof first>()
	const page = spyOn(pageReads, "fetchPlatformDashboardPage")
		.mockResolvedValue(next)
		.mockReturnValueOnce(pending.promise)
	const series = spyOn(dashboardClient, "fetchPlatformDashboardSeries")
		.mockResolvedValue({ version: next.version, series: next.series, aiSummary: "Latest" })
		.mockResolvedValueOnce({ version: first.version, series: first.series, aiSummary: "Initial" })
	const harness = await renderTestHook(() =>
		usePlatformDashboard({ window: "week", seriesColors: ["#000"], onItemPress: () => {}, elements: ELEMENTS }),
	)
	const selection = () => harness.read().charts.props.reads.get("finding")
	try {
		// Choose before the page arrives. No retry or early display should occur.
		await act(async () => harness.read().charts.props.onSelect("bar", "finding"))
		await waitForHook(() => series.mock.calls.length === 1)
		await act(async () => Bun.sleep(550))
		expect(page).toHaveBeenCalledTimes(1)
		expect(selection()?.series).toBeUndefined()

		// Match the existing series without a second fetch.
		pending.resolve(first)
		await waitForHook(() => selection()?.aiSummary === "Initial")
		expect(series).toHaveBeenCalledTimes(1)

		// Refetch the page alone and hide the stale series until the retry matches.
		await act(async () => harness.client.refetchQueries({ queryKey: ["platformDashboard", "week", "page"] }))
		await waitForHook(() => harness.read().page?.version === next.version)
		expect(selection()?.series).toBeUndefined()
		await waitForHook(() => selection()?.aiSummary === "Latest")
		expect(series).toHaveBeenCalledTimes(2)
	} finally {
		pending.resolve(first)
		await harness.close()
		series.mockRestore()
		page.mockRestore()
	}
}, 10000)

test("only pending notes poll and failed reads count toward the limit", () => {
	// stop polling after the last allowed read
	const state = { data: { isAiSummaryPending: true }, dataUpdateCount: 0, errorUpdateCount: 0 }
	expect(toDashboardAiSummaryRefetchInterval({ state })).toBe(1000)
	expect(toDashboardAiSummaryRefetchInterval({ state: { ...state, dataUpdateCount: 6 } })).toBe(30_000)
	expect(toDashboardAiSummaryRefetchInterval({ state: { ...state, dataUpdateCount: 6, errorUpdateCount: 1 } })).toBe(
		false,
	)
	expect(toDashboardAiSummaryRefetchInterval({ state: { ...state, data: {} } })).toBe(false)
	expect(toDashboardAiSummaryRefetchInterval({ state: { ...state, data: null } })).toBe(false)
})
