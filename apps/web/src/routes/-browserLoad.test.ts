// Run against the production build under BROWSER_LOAD_TEST_ORIGIN. Tests using openFixture intercept browser API requests.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { HOME_VIEWER_HEADER, LAYOUT_READ_REQUESTS, toHomeViewerKey } from "@carlnotes/contracts/pageReadRequests"
import { CARD_GRID_CLASS } from "@carlnotes/nightshift/cardGrid"
import { type Browser, chromium } from "playwright-core"
import { card, data, EPISODE_PATH, homeWithCardImages, serveFixture, session, USER_ID } from "./-browserLoadFixtures"

const origin = Bun.env.BROWSER_LOAD_TEST_ORIGIN
describe.skipIf(!origin)("built layout on a phone-width browser", () => {
	let browser: Browser
	beforeAll(async () => {
		if (!origin || !["localhost", "127.0.0.1"].includes(new URL(origin).hostname)) {
			throw new Error("Use the local built app")
		}
		browser = await chromium.launch({ channel: "chrome", headless: true })
	})
	afterAll(async () => {
		await browser?.close()
	})

	async function openFixture(
		hasCookie: boolean,
		getSession: () => Promise<typeof session | null>,
		authenticatedUserId: string | null = hasCookie ? session.user.id : null,
	) {
		const context = await browser.newContext({
			viewport: { width: 375, height: 812 },
			serviceWorkers: "block",
			baseURL: origin,
		})
		if (hasCookie && origin) {
			await context.addCookies([{ name: "better-auth.session_token", value: "browser-load-fixture", url: origin }])
		}
		const reads: string[] = []
		const writes: string[] = []
		await context.route("**/*", (route) => serveFixture(route, reads, writes, getSession, authenticatedUserId))
		return { context, reads, writes, page: await context.newPage() }
	}

	// A fresh browser cache for each density prevents reuse of an earlier, larger candidate.
	test("the hero advertises its rendered width at every breakpoint and selects by density", async () => {
		for (const [width, density] of [
			[375, 2],
			[375, 3],
			[459, 1],
			[460, 3],
			[703, 2],
			[704, 3],
			[767, 3],
			[768, 2],
			[1023, 1],
			[1024, 1],
			[1280, 1],
			[1280, 2],
		] as const) {
			const context = await browser.newContext({
				baseURL: origin,
				viewport: { width, height: 900 },
				deviceScaleFactor: density,
				serviceWorkers: "block",
			})
			try {
				const page = await context.newPage()
				const images: string[] = []
				page.on("request", (request) => {
					const path = new URL(request.url()).pathname
					if (path.startsWith("/carl-hero")) {
						images.push(path)
					}
				})
				await page.goto("/", { waitUntil: "domcontentloaded" })
				const hero = await page.locator('img[src="/carl-hero.webp"]').evaluate(async (node: HTMLImageElement) => {
					await node.decode()
					return {
						width: node.getBoundingClientRect().width,
						sourceWidth: node.naturalWidth,
						path: new URL(node.currentSrc).pathname,
					}
				})
				// Width descriptors make naturalWidth the density-corrected intrinsic width in CSS pixels.
				expect(Math.abs(hero.width - hero.sourceWidth), `${width}px at ${density}×`).toBeLessThanOrEqual(1)
				const expected = hero.width * density <= 320 ? "/carl-hero-small.webp" : "/carl-hero.webp"
				expect(hero.path).toBe(expected)
				expect(images).toEqual([expected])
			} finally {
				await context.close()
			}
		}
	}, 60_000)

	test("the first visible home section prioritizes exactly three cards when featured Topics are empty", async () => {
		const { context, page } = await openFixture(true, async () => session)
		try {
			const cards = Array.from({ length: 4 }, (_, index) => {
				const poster = `/api/topic-podcast-episode-video-images/film-${index}/hash/poster.jpg`
				return { ...card, podcastEpisode: { ...card.podcastEpisode, id: `film-${index}`, videoPosterUrl: poster } }
			})
			await context.route("**/api/home*", (route) =>
				route.fulfill({
					headers: { [HOME_VIEWER_HEADER]: toHomeViewerKey(session.user.id) },
					json: {
						...(data["/api/home"] as object),
						homeTopicPodcastEpisodeVideos: cards,
						newestTopicPodcastEpisodeVideos: cards,
					},
				}),
			)
			await context.route("**/api/topic-podcast-episode-video-images/**", (route) =>
				route.fulfill({ path: "apps/web/public/carl-hero-small.webp", contentType: "image/webp" }),
			)
			await page.goto("/", { waitUntil: "networkidle" })
			const posters = page.locator('img[src*="/api/topic-podcast-episode-video-images/"]:visible')
			const priorities = () =>
				posters.evaluateAll((images) =>
					images.map(
						(image) => [(image as HTMLImageElement).loading, (image as HTMLImageElement).fetchPriority] as const,
					),
				)
			const high = ["eager", "high"] as const
			const lazy = ["lazy", "auto"] as const
			expect(await priorities()).toEqual([high, high, high, lazy, lazy, lazy, lazy, lazy])
			await page
				.getByRole("button", { name: /Staff pick films/i })
				.first()
				.click()
			await posters.nth(4).waitFor({ state: "hidden", timeout: 3000 })
			expect(await priorities()).toEqual([high, high, high, lazy])
		} finally {
			await context.close()
		}
	}, 20_000)

	for (const kind of ["topic", "podcast", "topicPost", "yourTopics"] as const) {
		test(`the home prioritizes the first three ${kind} images when that section leads`, async () => {
			const { context, page } = await openFixture(true, async () => session)
			try {
				await context.route("**/api/home*", (route) =>
					route.fulfill({
						headers: { [HOME_VIEWER_HEADER]: toHomeViewerKey(session.user.id) },
						json: homeWithCardImages(kind),
					}),
				)
				await context.route("**/api/topic-images/**", (route) =>
					route.fulfill({ path: "apps/web/public/carl-hero-small.webp", contentType: "image/webp" }),
				)
				await page.goto("/", { waitUntil: "networkidle" })
				const priorities = await page
					.locator('img[src*="/api/topic-images/"]')
					.evaluateAll((images) => images.map((image) => (image as HTMLImageElement).fetchPriority))
				expect(priorities).toEqual(["high", "high", "high", "auto"])
			} finally {
				await context.close()
			}
		}, 20_000)
	}

	for (const intent of ["hover", "focus"] as const) {
		test(`inline film Play warms storage once on ${intent} before playback`, async () => {
			const { context, page, reads } = await openFixture(true, async () => session)
			try {
				await page.goto(EPISODE_PATH, { waitUntil: "networkidle" })
				const play = page.locator("#film").getByRole("button", { name: "Play episode 7", exact: true })
				await play.waitFor({ state: "visible", timeout: 5_000 })
				expect(reads.filter((path) => path === "/api/media/storage-origin")).toHaveLength(0)
				await play[intent]()
				const hint = page.locator('link[rel="preconnect"][href="https://storage.example.invalid"]')
				await hint.waitFor({ state: "attached", timeout: 2500 })
				await play[intent === "focus" ? "hover" : "focus"]()
				await page.waitForLoadState("networkidle")
				expect(await hint.count()).toBe(1)
				expect(reads.filter((path) => path === "/api/media/storage-origin")).toHaveLength(1)
				expect(reads.filter((path) => path.endsWith(".mp4") || path.endsWith(".mp3"))).toEqual([])
			} finally {
				await context.close()
			}
		}, 20_000)
	}

	for (const signedIn of [false, true]) {
		test(`cold layout budget and next poll, signed in = ${signedIn}`, async () => {
			const { context, reads, page } = await openFixture(signedIn, async () => (signedIn ? session : null))
			try {
				await page.clock.install()
				await page.goto("/privacy", { waitUntil: "networkidle" })
				expect([...reads].sort()).toEqual([...LAYOUT_READ_REQUESTS[signedIn ? "user" : "visitor"]].sort())
				reads.length = 0
				// A previous networkidle event can resolve before the scheduled badge fetch reaches the browser.
				const nextPoll = signedIn ? page.waitForResponse("**/api/badges", { timeout: 5000 }) : undefined
				await page.clock.fastForward(45_010)
				await nextPoll
				await page.waitForLoadState("networkidle")
				expect(reads).toEqual(signedIn ? ["/api/badges"] : [])
			} finally {
				await context.close()
			}
		}, 20_000)
	}

	test("the login page's initial scripts exclude the scan recap and note trigger chunks", async () => {
		const { context, page } = await openFixture(false, async () => null)
		try {
			await page.goto("/login", { waitUntil: "networkidle" })
			const paths = await page.evaluate(() =>
				performance.getEntriesByType("resource").map((entry) => new URL(entry.name).pathname),
			)
			expect(paths.some((path) => path.endsWith(".js"))).toBe(true)
			expect(paths.filter((path) => /\/(TopicScanRecap|TopicNoteTrigger)-/.test(path))).toEqual([])
		} finally {
			await context.close()
		}
	}, 15_000)

	test("a signed-in shell starts home before auth resolves and a stale cookie returns to visitor home", async () => {
		for (const result of [session, null]) {
			const pending = Promise.withResolvers<typeof session | null>()
			const { context, reads, page } = await openFixture(true, () => pending.promise, result?.user.id ?? null)
			try {
				const document = await page.goto("/", { waitUntil: "commit" })
				// check the first response before hydration can replace the loading layout
				const initialHtml = await document?.text()
				expect(initialHtml).toContain('aria-label="Loading page"')
				expect(initialHtml).toContain("Brews News")
				expect(initialHtml).toContain(CARD_GRID_CLASS)
				await page.waitForFunction(() =>
					performance
						.getEntriesByType("resource")
						.some((entry) => new URL(entry.name).pathname === "/api/updates/recap"),
				)
				for (const path of ["/api/home", "/api/home/topic-updates", "/api/updates/recap"]) {
					expect(reads).toContain(path)
				}
				expect(await page.getByRole("heading", { name: "How it works" }).count()).toBe(0)
				pending.resolve(result)
				await page.waitForLoadState("networkidle")
				if (result) {
					for (const path of ["/api/home", "/api/home/topic-updates", "/api/updates/recap"]) {
						expect(reads.filter((read) => read === path)).toHaveLength(1)
					}
				} else {
					await page.getByRole("heading", { name: "How it works" }).waitFor()
					await page.getByText("Robot vacuums, ranked", { exact: false }).first().waitFor({ timeout: 6000 })
				}
			} finally {
				pending.resolve(null)
				await context.close()
			}
		}
	}, 40_000)
	for (const first of ["session", "home"]) {
		test(`a private home response for another account is discarded when ${first} arrives first`, async () => {
			const auth = Promise.withResolvers<typeof session | null>()
			const home = Promise.withResolvers<void>()
			const requested = Promise.withResolvers<void>()
			const { context, page } = await openFixture(true, () => auth.promise)
			let requests = 0
			const wrongTitle = "Previous account private film"
			const rightTitle = "Current account private film"
			try {
				await context.route("**/api/home*", async (route) => {
					const stale = ++requests === 1
					requested.resolve()
					await home.promise
					const topicVideoCard = {
						...card,
						podcastEpisode: { ...card.podcastEpisode, title: stale ? wrongTitle : rightTitle },
					}
					await route.fulfill({
						headers: {
							[HOME_VIEWER_HEADER]: toHomeViewerKey(stale ? "previous-account" : session.user.id),
						},
						json: { ...(data["/api/home"] as object), homeTopicPodcastEpisodeVideos: [topicVideoCard] },
					})
				})
				await page.addInitScript((title) => {
					new MutationObserver((entries) => {
						if (
							entries.some((entry) => Array.from(entry.addedNodes).some((node) => node.textContent?.includes(title)))
						) {
							document.documentElement.dataset.leakedTitle = "yes"
						}
					}).observe(document, { subtree: true, childList: true })
				}, wrongTitle)
				await page.goto("/", { waitUntil: "commit" })
				await requested.promise
				if (first === "home") {
					const received = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/home")
					home.resolve()
					await received
					auth.resolve(session)
				} else {
					const received = page.waitForResponse(
						(response) => new URL(response.url()).pathname === "/api/auth/get-session",
					)
					auth.resolve(session)
					await received
					home.resolve()
				}
				await page.getByText(rightTitle).first().waitFor({ timeout: 6000 })
				expect(requests).toBe(2)
				expect(await page.locator("html").getAttribute("data-leaked-title")).toBeNull()
			} finally {
				auth.resolve(null)
				home.resolve()
				await context.close()
			}
		}, 20_000)
	}

	test("the new-topic chat shows a local example topic and Right Arrow accepts it without sending", async () => {
		const { context, reads, writes, page } = await openFixture(true, async () => session)
		try {
			await page.goto("/", { waitUntil: "networkidle" })
			const pill = page.getByRole("button", { name: /Coffee Talk/i }).first()
			await pill.hover()
			expect(reads).not.toContain("/api/chat/new-topic")
			const newTopic = page.getByRole("button", { name: "New Topic", exact: true }).first()
			await newTopic.focus()
			await newTopic.click()
			const chat = page.getByRole("button", { name: "Build with Carl" })
			await chat.click()
			const composer = page.getByRole("textbox", { name: "Ask Carl" })
			await composer.waitFor()
			await page.waitForFunction(() =>
				Boolean(document.querySelector('[aria-label="Ask Carl"]')?.getAttribute("aria-placeholder")),
			)
			const suggestion = await composer.getAttribute("aria-placeholder")
			await composer.focus()
			await composer.press("ArrowRight")
			expect(await composer.inputValue()).toBe(suggestion ?? "")
			expect(reads.filter((path) => path === "/api/chat/new-topic")).toHaveLength(1)
			expect(reads.filter((path) => path.includes("suggested-rep"))).toEqual([])
			expect(writes.filter((path) => path.includes("chat"))).toEqual([])
		} finally {
			await context.close()
		}
	}, 25_000)

	test("hovering New Topic downloads the editor once and the form reuses it", async () => {
		const { context, page } = await openFixture(true, async () => session)
		const chunks: string[] = []
		page.on("request", (request) => {
			if (/\/EditTopicModal-[^/]+\.js$/.test(new URL(request.url()).pathname)) {
				chunks.push(request.url())
			}
		})
		try {
			await page.goto("/", { waitUntil: "networkidle" })
			expect(chunks).toHaveLength(0)
			const newTopic = page.getByRole("button", { name: "New Topic", exact: true }).first()
			const loaded = page.waitForResponse((response) =>
				/\/EditTopicModal-[^/]+\.js$/.test(new URL(response.url()).pathname),
			)
			await newTopic.hover()
			await loaded
			await newTopic.click()
			await page.getByRole("button", { name: "Do it myself" }).click()
			await page.getByRole("dialog").getByRole("textbox").first().waitFor()
			expect(chunks).toHaveLength(1)
		} finally {
			await context.close()
		}
	}, 20_000)

	test("a personal plan can finish setup and sees the upgrade prompt only on Start inspection", async () => {
		// Exercise the signed-in picker with a read-only estimate. The API makes the final plan decision.
		const { context, page } = await openFixture(true, async () => ({
			...session,
			user: { ...session.user, plan: "free" },
		}))
		let attempts = 0
		try {
			await context.route("**/api/github-app/repositories", (route) => route.fulfill({ json: { repositories: [] } }))
			await context.route("**/api/inspection-topics/preview", (route) =>
				route.fulfill({
					json: {
						githubOwner: "acme",
						githubName: "shop",
						topicName: "Shop Performance inspection",
						modules: [],
						inspectableBytes: 1000,
						estimateCents: 909,
						frequency: "monthly",
					},
				}),
			)
			await context.route("**/api/inspection-topics", (route) => {
				attempts++
				return route.fulfill({ status: 403, json: { refusal: "planWithoutInspections" } })
			})
			await page.goto("/", { waitUntil: "networkidle" })
			await page.getByRole("button", { name: "New Topic", exact: true }).first().click()
			const dialog = page.getByRole("dialog")
			await dialog.getByRole("button", { name: /Inspection/ }).click()
			await dialog.getByLabel("GitHub repository").fill("https://github.com/acme/shop")
			await dialog.getByRole("button", { name: "Estimate cost" }).click()
			await dialog.getByRole("button", { name: "Start inspection" }).waitFor()
			expect(await dialog.getByLabel("Title", { exact: false }).first().inputValue()).toBe(
				"Shop Performance inspection",
			)
			expect(attempts).toBe(0)
			expect(new URL(page.url()).pathname).toBe("/")
			await dialog.getByRole("button", { name: "Start inspection" }).click()
			await page.waitForURL("**/plans")
			await page.getByText("Upgrade to Enterprise to start an inspection.", { exact: true }).first().waitFor()
			expect(attempts).toBe(1)
			expect(await dialog.count()).toBe(0)
		} finally {
			await context.close()
		}
	}, 20_000)

	test("an Enterprise reader can open an inspection through New Topic", async () => {
		// Use the regular creation menu with no inspection page or promotional button.
		const { context, page } = await openFixture(true, async () => ({
			...session,
			user: { ...session.user, plan: "enterprise" },
		}))
		try {
			await page.goto("/", { waitUntil: "networkidle" })
			await page.getByRole("button", { name: "New Topic", exact: true }).first().click()
			await page
				.getByRole("dialog")
				.getByRole("button", { name: /Inspection/ })
				.click()
			await page.getByRole("dialog").getByLabel("GitHub repository").waitFor()
			expect(await page.getByRole("dialog").getByLabel("GitHub repository").inputValue()).toBe("")
		} finally {
			await context.close()
		}
	}, 20_000)

	test("a visitor profile mounts without requesting the signed-in team's statuses", async () => {
		const { context, page, reads } = await openFixture(true, async () => null, null)
		try {
			await page.goto(`/profiles/${USER_ID}`, { waitUntil: "networkidle" })
			await page.getByRole("heading", { name: /carl/i }).first().waitFor()
			expect(reads).toContain(`/api/profiles/${USER_ID}/page`)
			expect(reads).not.toContain(`/api/profiles/${USER_ID}/team-statuses`)
		} finally {
			await context.close()
		}
	}, 15_000)

	for (const signedIn of [false, true]) {
		test(`link intent leaves the public page in place and respects the team Specials gate, signed in = ${signedIn}`, async () => {
			const { context, page, reads } = await openFixture(signedIn, async () => (signedIn ? session : null))
			try {
				await page.goto("/privacy", { waitUntil: "networkidle" })
				const previousUrl = page.url()
				const homeLink = page.locator('a[href="/"]:visible').first()
				await homeLink.hover()
				expect(reads).not.toContain("/api/home")
				// Use the running router's intent entry point for a shortcut only members see in the menu.
				await page.evaluate(async () => {
					const router = Reflect.get(window, "__TSR_ROUTER__") as {
						preloadRoute: (route: { to: string }) => Promise<unknown>
					}
					await router.preloadRoute({ to: "/teams/specials" })
				})
				expect(reads.includes("/api/teams")).toBe(signedIn)
				expect(page.url()).toBe(previousUrl)
			} finally {
				await context.close()
			}
		}, 20_000)
	}

	for (const format of ["audio", "video"] as const) {
		test(`a ${format} press buffers the counted file during its detail read and keeps the same source`, async () => {
			const { context, page, reads } = await openFixture(true, async () => session)
			const detailRead = Promise.withResolvers<void>()
			const file = `/api/episodes/episode-1/${format === "audio" ? "audio.mp3" : "video.mp4"}`
			const counted = { requests: 0 }
			try {
				await context.route("**/api/episodes/episode-1", async (route) => {
					await detailRead.promise
					await route.fulfill({ json: data["/api/episodes/episode-1"] })
				})
				await context.route(`**${file}`, async (route) => {
					counted.requests++
					// A tiny checked-in film or WAV exercises the browser media element without charging a real play.
					await route.fulfill({
						path:
							format === "audio"
								? "packages/pipeline/assets/podcast/theme-intro.wav"
								: "apps/web/public/stories/topic-video.mp4",
						contentType: format === "audio" ? "audio/wav" : "video/mp4",
					})
				})
				await page.goto("/", { waitUntil: "networkidle" })
				const play = page
					.getByRole("button", { name: format === "audio" ? "Play episode 7" : "Play film", exact: true })
					.first()
				await play.hover()
				await play.focus()
				await page.locator('link[rel="preconnect"][href*="storage.example.invalid"]').waitFor({ state: "attached" })
				expect(
					await page.locator('link[rel="preconnect"][href*="storage.example.invalid"]').getAttribute("crossorigin"),
				).toBeNull()
				expect(reads.filter((path) => path === "/api/media/storage-origin")).toHaveLength(1)
				expect(counted.requests).toBe(0)
				const requested = page.waitForResponse((response) => new URL(response.url()).pathname === file)
				const details = page.waitForResponse(
					(response) => new URL(response.url()).pathname === "/api/episodes/episode-1",
				)
				await play.click()
				await requested
				expect(counted.requests).toBe(1)
				detailRead.resolve()
				await details
				await page.waitForFunction(
					(tag) =>
						Array.from(document.querySelectorAll(tag)).some(
							(element) => element instanceof HTMLMediaElement && !element.paused,
						),
					format,
				)
				await page.waitForLoadState("networkidle")
				expect(counted.requests).toBe(1)
			} finally {
				detailRead.resolve()
				await context.close()
			}
		}, 20_000)
	}
})
