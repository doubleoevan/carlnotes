// Set PLATFORM_DASHBOARD_BROWSER_TEST=1 after build:ui. A loopback fixture serves the production renderer and its assets.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { extname, resolve } from "node:path"
import { toPlatformDashboardPath } from "@carlnotes/contracts/platformDashboard"
import {
	STORY_PODCAST_DASHBOARD,
	STORY_TOPIC_DASHBOARD,
	toStoryPlatformDashboard,
} from "@carlnotes/core/lib/dashboardStories"
import { type Browser, chromium, type Page } from "playwright-core"
import { session } from "./-browserLoadFixtures"

import { fixture, profilePath, recap, rowTitle, teamPath } from "./-platformDashboardBrowserFixtures"

async function capture(page: Page, name: string): Promise<void> {
	if (Bun.env.PLATFORM_DASHBOARD_CAPTURE_DIR) {
		await page.screenshot({ path: resolve(Bun.env.PLATFORM_DASHBOARD_CAPTURE_DIR, name + ".png"), fullPage: true })
	}
}

async function verifyLayout(p: Page, label: string, width: number, theme: string): Promise<void> {
	const picker = p.getByRole("combobox", { name: "Specials window" })
	expect(await picker.textContent()).toBe(label)
	expect(await p.getByRole("heading", { name: label + " Specials", exact: true }).isVisible()).toBe(true)
	expect(await p.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(theme === "dark")
	expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
	// The counts start below the picker at phone width and beside the heading on wide screens.
	const title = await p.getByRole("heading", { name: label + " Specials", exact: true }).boundingBox()
	const counts = await p
		.locator("main p")
		.filter({ has: p.getByText(/^[\d,]+ visitors? ·$/) })
		.boundingBox()

	// check the counts below the picker on phones and beside the title on wider screens
	if (width < 640) {
		const period = await picker.boundingBox()
		expect(counts!.x).toBe(period!.x)
		expect(counts!.y).toBeGreaterThanOrEqual(period!.y + period!.height)
	} else {
		expect(counts!.x).toBeGreaterThanOrEqual(title!.x + title!.width)
		expect(Math.abs(counts!.y + counts!.height / 2 - title!.y - title!.height / 2)).toBeLessThan(2)
	}
	// The plain page button has the same opaque surface as a Specials card, including on hover.
	const fieldColor = (element: Element) => getComputedStyle(element).backgroundColor
	const cardColor = await p.locator('[data-slot="table-card"]').first().evaluate(fieldColor)
	expect(await picker.evaluate(fieldColor)).toBe(cardColor)
	await picker.hover()
	await p.waitForFunction(
		(color) =>
			getComputedStyle(document.querySelector('[role="combobox"][aria-label="Specials window"]')!).backgroundColor ===
			color,
		cardColor,
	)
	// Slices and Poetry use the same breakpoint as Topic Specials.
	const slices = await p.getByRole("combobox", { name: "Slices items" }).boundingBox()
	const poetry = await p.getByRole("combobox", { name: "Poetry items" }).boundingBox()
	expect(slices).toBeTruthy()
	expect(poetry).toBeTruthy()

	// compare the chart controls across screen widths
	if (width === 375) {
		expect(slices?.y).toBeLessThan(poetry?.y ?? 0)
	} else {
		expect(slices?.y).toBe(poetry?.y)
	}

	// capture the window before opening the phone menu
	await capture(p, `specials-${label}-${width}-${theme}`)
	if (width === 375) {
		await p.getByRole("button", { name: "Menu", exact: true }).click()
	}

	// verify the active navigation link and its position
	const nav = p.getByRole("link", { name: "Specials", exact: true })
	expect(await nav.getAttribute("aria-current")).toBe("page")
	expect(await nav.evaluate((link) => link.previousElementSibling?.textContent?.trim())).toBe("Topics")
	if (width === 375) {
		await p.keyboard.press("Escape")
	}
}

describe.skipIf(Bun.env.PLATFORM_DASHBOARD_BROWSER_TEST !== "1")("public routes in the built app", () => {
	// save the original API origin for teardown
	let browser: Browser
	let server: ReturnType<typeof Bun.serve>
	let origin: string
	const previousOrigin = Bun.env.API_ORIGIN

	// serve the production renderer on a loopback port
	beforeAll(async () => {
		const entry = resolve("apps/web/dist/server/server.js")
		const render = (await import(entry)).default.fetch
		server = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			async fetch(req) {
				// answer API reads from the dashboard fixture
				const path = new URL(req.url).pathname
				if (path.startsWith("/api/")) {
					return Response.json(fixture(path))
				}

				// serve built assets and render page requests
				if (extname(path)) {
					const asset = Bun.file(resolve("apps/web/dist/client", `.${path}`))
					return (await asset.exists()) ? new Response(asset) : new Response(null, { status: 404 })
				}
				return render(req)
			},
		})

		// point the browser and renderer at the same server
		origin = server.url.origin
		Bun.env.API_ORIGIN = origin
		browser = await chromium.launch({ channel: "chrome", headless: true })
	})
	afterAll(async () => {
		// close the browser and stop the fixture server
		await browser?.close()
		await server?.stop(true)

		// restore the original API setting
		if (previousOrigin === undefined) {
			delete Bun.env.API_ORIGIN
		} else {
			Bun.env.API_ORIGIN = previousOrigin
		}
	})

	test("no-script windows have ten linked rankings, counts, and both navigation destinations", async () => {
		const context = await browser.newContext({ javaScriptEnabled: false, baseURL: origin })
		try {
			const p = await context.newPage()
			for (const [window, label, otherWindow, otherLabel] of [
				["week", "Weekly", "day", "Daily"],
				["day", "Daily", "week", "Weekly"],
			] as const) {
				// check the public snapshot before hydration
				await p.goto(toPlatformDashboardPath(window))
				const publicPage = toStoryPlatformDashboard(window)
				expect(await p.getByRole("heading", { name: `${label} Specials`, exact: true }).count()).toBe(1)
				expect(await p.locator("main").textContent()).toContain(publicPage.head.description)
				expect(await p.locator("[data-chart-skeleton]:visible, .pending-summary-note:visible").count()).toBe(0)

				// check the chart links and alternate window without scripts
				for (const bar of publicPage.series.bars) {
					expect(await p.getByRole("link", { name: bar.title, exact: true }).getAttribute("href")).toBe(bar.path)
				}
				await p.getByLabel(`Specials window, ${label}`, { exact: true }).click()
				expect(await p.getByRole("link", { name: otherLabel, exact: true }).getAttribute("href")).toBe(
					toPlatformDashboardPath(otherWindow),
				)
			}
		} finally {
			await context.close()
		}
	})

	test("profile, Team and subject Specials keep readable notes and collapse missing notes without scripting", async () => {
		const context = await browser.newContext({ javaScriptEnabled: false, baseURL: origin })
		try {
			const p = await context.newPage()
			for (const [path, expected] of [
				[profilePath, rowTitle],
				[teamPath, rowTitle],
				[`${profilePath}/specials/topics`, STORY_TOPIC_DASHBOARD.aiSummary],
				[`${profilePath}/specials/podcasts`, STORY_PODCAST_DASHBOARD.aiSummary],
				[`${teamPath}/specials`, null],
			] as const) {
				// check the rendered page for leftover loading indicators
				await p.goto(path)
				expect(await p.locator(".pending-summary-note:visible").count()).toBe(0)
				const body = await p.locator("main").textContent()

				// verify the expected content for each public page
				if (expected) {
					expect(body).toContain(expected)
				} else {
					expect(body).not.toContain("Popular")
				}
			}
		} finally {
			// close the script-free browser context
			await context.close()
		}
	})

	for (const [path, width, lines] of [
		[profilePath, 375, 4],
		[teamPath, 375, 4],
		[profilePath, 1024, 2],
		[teamPath, 1024, 2],
	] as const) {
		test(`${path} rows stay put across hydration and a delayed recap at ${width}px`, async () => {
			const context = await browser.newContext({ baseURL: origin, viewport: { width, height: 1000 } })
			const scripts = Promise.withResolvers<void>(),
				note = Promise.withResolvers<void>(),
				requested = Promise.withResolvers<void>()
			try {
				// hold the scripts until the initial layout is measured
				await context.route("**/assets/*.js", async (route) => {
					await scripts.promise
					await route.continue()
				})

				// delay the recap separately from hydration
				await context.route("**/api/topic-updates/recap**", async (route) => {
					requested.resolve()
					await note.promise
					await route.fulfill({ json: { recap } })
				})

				// open the page and wait for its first row and fonts
				const p = await context.newPage()
				await p.goto(path, { waitUntil: "commit" })
				const row = p.getByText(rowTitle, { exact: true }).first()
				await row.waitFor()
				await p.evaluate(async () => {
					await document.fonts.ready
				})

				// record the row position before hydration
				const top = async () => (await row.boundingBox())?.y
				const before = await top()
				expect(before).toBeDefined()
				expect(await p.locator(".pending-summary-note").first().isVisible()).toBe(true)

				// check the position while the recap is pending
				scripts.resolve()
				await requested.promise
				expect(await top()).toBe(before)

				// display the recap without shifting the row
				note.resolve()
				const summary = p.locator(".news-note")
				await summary.waitFor()
				expect(await summary.textContent()).toBe(recap)
				expect(await top()).toBe(before)

				// measure the reserved space in lines of the rendered recap
				const lineHeight = await summary
					.locator("p")
					.evaluate((text) => Number.parseFloat(getComputedStyle(text).lineHeight))
				expect((await summary.boundingBox())?.height).toBe(lines * lineHeight)

				// only an overflowing note gets a frame and a keyboard stop
				const frame = p.locator('[aria-hidden="true"]:has(+ .news-note)')
				const style = await p.addStyleTag({ content: ".news-note { max-width: 12ch; }" })

				// check the keyboard focus and overflow indicator
				const scrollableRecap = p.locator('.news-note[tabindex="0"]')
				await scrollableRecap.focus({ timeout: 3000 })
				expect(await frame.isVisible()).toBe(true)
				expect(await summary.evaluate((element) => element.classList.contains("scrollbar-highlight"))).toBe(true)

				// scroll the recap to the end without moving the row
				await p.keyboard.press("End")
				await p.waitForFunction(() => (document.querySelector(".news-note")?.scrollTop ?? 0) > 0)
				expect(await top()).toBe(before)

				// allow the whole note to fit again without changing the space above the first row
				await style.evaluate((element) => element.parentNode?.removeChild(element))
				await frame.waitFor({ state: "detached", timeout: 3000 })
				expect(await summary.getAttribute("tabindex")).toBeNull()
				expect(await top()).toBe(before)
			} finally {
				// release both pending requests before closing the browser context
				scripts.resolve()
				note.resolve()
				await context.close()
			}
		}, 30000)
	}

	for (const width of [375, 1024]) {
		for (const colorScheme of ["light", "dark"] as const) {
			test(`heading, layout and keyboard navigation at ${width}px in ${colorScheme}`, async () => {
				const context = await browser.newContext({ baseURL: origin, viewport: { width, height: 960 }, colorScheme })
				try {
					const p = await context.newPage()
					await p.goto("/specials")
					await verifyLayout(p, "Weekly", width, colorScheme)
					// The keyboard opens the heading dropdown and changes the window.
					await p.getByRole("combobox", { name: "Specials window" }).focus()
					await p.keyboard.press("Enter")
					await p.getByRole("option", { name: "Daily", exact: true }).click()
					await p.waitForURL("**/specials/day")
					await verifyLayout(p, "Daily", width, colorScheme)

					// capture the profile dashboard at the same width
					await p.goto(profilePath + "/specials/topics")
					await p.getByRole("combobox", { name: "Popular items" }).waitFor()
					await capture(p, `topic-${width}-${colorScheme}`)
				} finally {
					// release the context for this viewport and theme
					await context.close()
				}
			}, 45000)
		}
	}

	test("hydration reuses the server page and returning to Weekly reads the latest snapshot", async () => {
		const context = await browser.newContext({ baseURL: origin })
		try {
			// The initial Weekly page comes from the server. Only a later visit should see the new count.
			const weekly = toStoryPlatformDashboard("week")
			weekly.version = "next"
			weekly.summary.visitorCount = 987
			let weeklyReads = 0

			// count requests for the updated weekly snapshot
			await context.route("**/api/platform-dashboard/week/page", async (route) => {
				weeklyReads++
				await route.fulfill({ json: weekly })
			})

			// leave the server-rendered week through the window picker
			const p = await context.newPage()
			await p.goto("/specials")
			const picker = p.getByRole("combobox", { name: "Specials window" })
			await picker.click()
			await p.getByRole("option", { name: "Daily", exact: true }).click()
			await p.waitForURL("**/specials/day")
			expect(weeklyReads).toBe(0)

			// Revisit the cached window through the picker while the original query is still in memory.
			await picker.click()
			await p.getByRole("option", { name: "Weekly", exact: true }).click()
			await p.waitForURL("**/specials")

			// verify the return visit fetched the updated count once
			await p.getByText(/^987 visitors ·$/).waitFor({ timeout: 5000 })
			expect(weeklyReads).toBe(1)
		} finally {
			await context.close()
		}
	}, 30000)

	test("a pending Specials read reserves its note and its five chart shapes", async () => {
		const browserContext = await browser.newContext({ baseURL: origin })
		const pending = Promise.withResolvers<void>()
		try {
			// A session cookie uses the public pending shell until the client reads the selected window.
			await browserContext.addCookies([{ name: "better-auth.session_token", value: "fixture", url: origin }])
			await browserContext.route("**/api/platform-dashboard/day/page", async (interceptedRoute) => {
				await pending.promise
				await interceptedRoute.fulfill({ json: toStoryPlatformDashboard("day") })
			})

			// open the pending page before releasing its data
			const specialsPage = await browserContext.newPage()
			const specialsResponse = await specialsPage.goto("/specials/day", { waitUntil: "domcontentloaded" })
			expect(await specialsResponse?.text()).toContain('aria-label="Loading Specials"')

			// check all five placeholder shapes
			const chartPlaceholders = specialsPage.locator("[data-chart-skeleton]:visible")
			await chartPlaceholders.first().waitFor()
			expect(
				await chartPlaceholders.evaluateAll((placeholderNodes) =>
					placeholderNodes.map((placeholderNode) => placeholderNode.getAttribute("data-chart-skeleton")),
				),
			).toEqual(["bar", "pie", "wordCloud", "trend", "map"])
			expect(await specialsPage.locator(".pending-summary-note").isVisible()).toBe(true)

			// Once the response and chart code arrive, the actual chart replaces its matching outline.
			pending.resolve()

			// allow both outlines while the pending page hands off to the chart
			await specialsPage.waitForFunction(() => document.querySelectorAll('[data-chart-skeleton="bar"]').length === 0)
			expect(await specialsPage.locator(".pending-summary-note").count()).toBe(0)
			expect(await specialsPage.getByRole("heading", { name: "Daily Specials" }).isVisible()).toBe(true)
		} finally {
			pending.resolve()
			await browserContext.close()
		}
	}, 30000)

	test("visitor and signed-in Specials menu links use the Topic Specials icon", async () => {
		const context = await browser.newContext({ baseURL: origin, viewport: { width: 375, height: 812 } })
		try {
			// Capture the visitor's Specials icon from the narrow menu.
			const p = await context.newPage()
			await p.goto("/specials/day")
			const menuButton = p.getByRole("button", { name: "Menu", exact: true })
			await menuButton.click()
			const specialsIcon = p.getByRole("link", { name: "Specials", exact: true }).locator("svg")
			const visitorIcon = await specialsIcon.innerHTML()

			// Both menus draw the same Lucide paths as the personal Topic Specials row.
			await context.route("**/api/auth/get-session**", (route) => route.fulfill({ json: session }))
			await context.addCookies([{ name: "better-auth.session_token", value: "fixture", url: origin }])
			await p.reload()

			// compare the signed-in icons with the visitor icon
			await menuButton.click()
			const topicIcon = await p.getByRole("link", { name: "Topic Specials", exact: true }).locator("svg").innerHTML()
			expect(visitorIcon).toBe(topicIcon)
			expect(await specialsIcon.innerHTML()).toBe(topicIcon)
		} finally {
			await context.close()
		}
	}, 30000)

	test("New Topic returns to the same window, opens once, then opens again only on request", async () => {
		const context = await browser.newContext({ baseURL: origin })
		try {
			// start topic creation from Daily Specials as a visitor
			const p = await context.newPage()
			await p.goto("/specials/day")
			await p.getByRole("combobox", { name: "Specials window" }).waitFor()
			await p.getByRole("button", { name: "New Topic", exact: true }).click()
			await p.waitForURL("**/signup?**")

			// check the window and creation flag in the return path
			const next = new URL(p.url()).searchParams.get("next")
			expect(next).toBe("/specials/day?createTopic=1")

			// resume topic creation as the signed-in user
			await context.route("**/api/auth/get-session**", (route) => route.fulfill({ json: session }))
			await context.addCookies([{ name: "better-auth.session_token", value: "fixture", url: origin }])
			await p.goto(next!)
			const choice = p.getByRole("button", { name: "Build with Carl" })
			await choice.waitFor()
			await p.waitForURL("**/specials/day")

			// reload after dismissal to check that the flag was consumed
			await p.keyboard.press("Escape")
			await p.reload()
			await p.getByRole("combobox", { name: "Specials window" }).waitFor()
			expect(await choice.count()).toBe(0)

			// reopen the choice with an explicit press
			await p.getByRole("button", { name: "New Topic", exact: true }).click()
			await choice.waitFor()
		} finally {
			await context.close()
		}
	}, 45000)

	test("two changed chart choices leave the other three on Topics", async () => {
		const context = await browser.newContext({ baseURL: origin })
		try {
			// check that all five charts start on Topics
			const p = await context.newPage()
			await p.goto("/specials")
			const controls = p.getByRole("main").getByRole("combobox", { name: / items$/ })
			await controls.first().waitFor()
			expect(await controls.allTextContents()).toEqual(Array(5).fill("Topics"))

			// change the two selected charts
			for (const [name, choice] of [
				["Popular items", "Films"],
				["Slices items", "Podcast episodes"],
			]) {
				await p.getByRole("combobox", { name }).click()
				await p.getByRole("option", { name: choice, exact: true }).click()
			}

			// verify the remaining three choices stayed on Topics
			expect(await controls.allTextContents()).toEqual(["Films", "Podcast episodes", "Topics", "Topics", "Topics"])
		} finally {
			await context.close()
		}
	}, 30000)
})
