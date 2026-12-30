import { expect, test } from "bun:test"
import { rankTopicMemories, supportsTopicMemory, toSupportedTopicMemoryGroups } from "../selectTopicMemories"
import { toTopicMemoryPage } from "./topicMemoryContext"
import { toTestTopicMemory } from "./topicMemoryTestFixtures"

const topicMemoryEncoder = new TextEncoder()

test("a price at the database read limit cannot lose a trailing condition", () => {
	const priceClaim = "Copper costs $21"
	const priceCitation = { findingId: "price", url: "https://e.test/price", title: null, snippet: "" }
	for (const [citationField, citationCharacterLimit] of [
		["title", 300],
		["snippet", 1000],
		["content", 1000],
	] as const) {
		const pricePassage = " ".repeat(citationCharacterLimit - priceClaim.length) + priceClaim
		expect(supportsTopicMemory(priceClaim, { ...priceCitation, [citationField]: pricePassage })).toBeTrue()
		// simulate the extra character read from a longer sentence
		const qualifiedPassage = `${pricePassage} only for trial users.`
		expect(
			supportsTopicMemory(priceClaim, {
				...priceCitation,
				[citationField]: qualifiedPassage.slice(0, citationCharacterLimit + 1),
			}),
		).toBeFalse()
	}
})

test("keep currencies, language names, decimals and whole words distinct in literal search", async () => {
	const topicMemoryGroups = await toSupportedTopicMemoryGroups([
		toTestTopicMemory("price", "Bun costs $15."),
		toTestTopicMemory("language", "Copper supports C++."),
		toTestTopicMemory("decimal", "Copper costs €15.22."),
	])
	// refuse a substring of a different word or number
	for (const searchPhrase of ["€15", "C#", "C", "$1", "un", "€15.2", "22"]) {
		expect(
			rankTopicMemories({ topicMemoryGroups, topicMemoryQuery: { query: searchPhrase, mode: "keyword" } }),
		).toEqual([])
	}
	for (const searchPhrase of ["BUN", "$15", "C++", "€15.22", "Copper   supports"]) {
		expect(
			rankTopicMemories({ topicMemoryGroups, topicMemoryQuery: { query: searchPhrase, mode: "keyword" } }),
		).toHaveLength(1)
	}
})

test("find short language names without a vector and keep their punctuation distinct", async () => {
	const topicMemoryGroups = await toSupportedTopicMemoryGroups([
		{ ...toTestTopicMemory("cpp", "The library supports C++."), similarities: [] },
		{ ...toTestTopicMemory("csharp", "The compiler supports C#."), similarities: [] },
		{ ...toTestTopicMemory("stats", "R runs on the server."), similarities: [] },
	])
	// search both the automatic and tool paths without broadening an unrelated term
	for (const [languageName, expectedClaimKeys] of [
		["C++", ["cpp"]],
		["C#", ["csharp"]],
		["R", ["stats"]],
		["C", []],
		["a", []],
	] as const) {
		for (const searchMode of [undefined, "combined", "semantic"] as const) {
			const languageMatches = rankTopicMemories({
				topicMemoryGroups,
				topicMemoryQuery: { query: languageName, ...(searchMode ? { mode: searchMode } : {}) },
			})
			expect(languageMatches.map((topicMemory) => topicMemory.id)).toEqual([...expectedClaimKeys])
		}
	}
})

test("use a short product name without matching common two-letter words on a page without a vector", async () => {
	const topicMemoryGroups = await toSupportedTopicMemoryGroups([
		toTestTopicMemory("language", "Go supports generics."),
		toTestTopicMemory("other", "The compiler runs on a laptop."),
	])
	// Require the exact term for the language and ignore the preposition.
	const pageMatches = rankTopicMemories({ topicMemoryGroups, topicMemoryQuery: { query: "Go" }, isResourceQuery: true })
	expect(pageMatches.map((topicMemory) => topicMemory.id)).toEqual(["language"])
	expect(rankTopicMemories({ topicMemoryGroups, topicMemoryQuery: { query: "on a" }, isResourceQuery: true })).toEqual(
		[],
	)
})

test("freeze the lowest passing question and Resource cutoffs against development positives and near misses", async () => {
	// hold lexical matching constant so the boundary applies to meaning alone
	for (const [isResourceQuery, minimumSimilarity] of [
		[false, 0.55],
		[true, 0.65],
	] as const) {
		const testSimilarities = [
			minimumSimilarity - 0.11,
			minimumSimilarity - 0.01,
			minimumSimilarity,
			minimumSimilarity + 0.1,
		]
		const topicMemoryGroups = await toSupportedTopicMemoryGroups(
			testSimilarities.map((testSimilarity, topicMemoryIndex) =>
				toTestTopicMemory(String(topicMemoryIndex), `Runtime notes ${topicMemoryIndex}`, testSimilarity),
			),
		)
		expect(
			rankTopicMemories({
				topicMemoryGroups,
				topicMemoryQuery: { query: "asynchronous", mode: "semantic" },
				embeddingIndex: 0,
				isResourceQuery,
			}).map((topicMemory) => topicMemory.id),
		).toEqual(["3", "2"])
	}
})

test("retain the strongest semantic match per query and the chosen Topic Memory's own evidence", async () => {
	const recentTopicMemory = { ...toTestTopicMemory("recent", "Copper costs $21."), similarities: [0.54, 0.71, null] }
	const earlierTopicMemory = {
		...toTestTopicMemory("earlier", "Copper costs $21."),
		lastSeenAt: new Date("2026-10-10Z"),
		similarities: [0.68, 0.52, null],
	}
	// rank by the strongest score for each query and cite the latest supported wording
	const topicMemoryGroups = await toSupportedTopicMemoryGroups([recentTopicMemory, earlierTopicMemory])
	const semanticTopicMemoryQuery = { query: "subscription", mode: "semantic" as const }
	expect(topicMemoryGroups).toHaveLength(1)
	expect(topicMemoryGroups[0]?.similarities?.slice(0, 2)).toEqual([0.68, 0.71])
	expect(
		rankTopicMemories({ topicMemoryGroups, topicMemoryQuery: semanticTopicMemoryQuery, embeddingIndex: 0 })[0]?.citation
			.url,
	).toBe("https://e.test/recent")
	expect(
		rankTopicMemories({
			topicMemoryGroups,
			topicMemoryQuery: semanticTopicMemoryQuery,
			embeddingIndex: 1,
			isResourceQuery: true,
		})[0]?.id,
	).toBe("recent")
	expect(
		rankTopicMemories({ topicMemoryGroups, topicMemoryQuery: semanticTopicMemoryQuery, embeddingIndex: 2 }),
	).toHaveLength(0)
})

test("retain a supported name after an abbreviation without accepting a partial name", () => {
	const hiringClaim = "Acme hired Dr. Jane Doe."
	const hiringCitation = toTestTopicMemory("hire", hiringClaim).citations[0]
	if (!hiringCitation) {
		throw new Error("Missing hiring citation")
	}
	// check the complete title and the same sentence in a longer excerpt
	expect(supportsTopicMemory(hiringClaim, hiringCitation)).toBeTrue()
	expect(supportsTopicMemory("Acme hired Dr.", hiringCitation)).toBeFalse()
	const hiringExcerpt = {
		...hiringCitation,
		title: "Staff",
		snippet: "New hires. Acme hired Dr. Jane Doe. Other news.",
	}
	expect(supportsTopicMemory(hiringClaim, hiringExcerpt)).toBeTrue()
	expect(supportsTopicMemory("Acme hired Dr. Jane Roe.", hiringExcerpt)).toBeFalse()

	// keep a regional qualifier after a country abbreviation
	const shippingClaim = "Copper ships in the U.S. Southwest."
	const shippingCitation = { ...hiringCitation, title: shippingClaim }
	expect(supportsTopicMemory(shippingClaim, shippingCitation)).toBeTrue()
	expect(supportsTopicMemory("Copper ships in the U.S.", shippingCitation)).toBeFalse()
	// keep an abbreviation that ends the final complete sentence
	const shippingExcerpt = { ...hiringExcerpt, snippet: "Shipping news. Copper ships in the U.S." }
	expect(supportsTopicMemory("Copper ships in the U.S.", shippingExcerpt)).toBeTrue()
	expect(supportsTopicMemory(shippingClaim, shippingExcerpt)).toBeFalse()

	// let a name suffix close a sentence before a separate supported claim
	for (const nameSuffix of ["Jr.", "Sr."]) {
		const priceExcerpt = { ...hiringExcerpt, snippet: `Acme hired John Doe ${nameSuffix} Copper costs $20.` }
		expect(supportsTopicMemory("Copper costs $20.", priceExcerpt)).toBeTrue()
		expect(supportsTopicMemory("Copper costs $10.", priceExcerpt)).toBeFalse()
		// retain the year when the suffix falls inside a sentence
		const datedHire = `Acme hired John Doe ${nameSuffix} in 2024.`
		const datedHiringExcerpt = { ...hiringExcerpt, snippet: `Hiring news. ${datedHire} More news.` }
		expect(supportsTopicMemory(datedHire, datedHiringExcerpt)).toBeTrue()
		expect(supportsTopicMemory(`Acme hired John Doe ${nameSuffix}`, datedHiringExcerpt)).toBeFalse()
	}
})

test("match a supported change of voice while preserving the actor, date and qualifiers", () => {
	const topicMemoryText = "Bun announced the Kestrel loader on April 2."
	const findingCitation = toTestTopicMemory("one", topicMemoryText).citations[0]
	if (!findingCitation) {
		throw Error("Missing announcement citation")
	}
	const topicFindingTitle = "The Kestrel loader was announced by Bun on April 2."
	expect(supportsTopicMemory(topicMemoryText, { ...findingCitation, title: topicFindingTitle })).toBe(true)
	// refuse negations, role changes, uncertainty and different dates
	for (const unsupportedTitle of [
		topicFindingTitle.replace("was", "was not"),
		topicFindingTitle.replace("was", "may have been"),
		topicFindingTitle.replace("2.", "3."),
		"Bun was announced by the Kestrel loader on April 2.",
	]) {
		expect(supportsTopicMemory(topicMemoryText, { ...findingCitation, title: unsupportedTitle })).toBe(false)
	}
})

test("exclude inherited price links and ambiguous dates while retaining supported conflicts and revisions", async () => {
	// reject different currency, negation, attribution and injected URLs
	const currentPriceTopicMemory = toTestTopicMemory("new", "Bun costs $15.")
	const priceCitation = currentPriceTopicMemory.citations[0]
	if (!priceCitation) {
		throw Error("Missing price citation")
	}
	for (const topicFindingTitle of [
		"Bun costs $10.",
		"Bun costs €15.",
		"Bun costs $15?",
		"Bun does not cost $15.",
		"Bun costs $150.",
	]) {
		expect(supportsTopicMemory(currentPriceTopicMemory.text, { ...priceCitation, title: topicFindingTitle })).toBe(
			false,
		)
	}
	expect(supportsTopicMemory(currentPriceTopicMemory.text, { ...priceCitation, url: "javascript:bad()" })).toBe(false)
	// follow only a complete replacement chain and require the whole date interval
	const earlierPriceTopicMemory = {
		...toTestTopicMemory("old", "Bun costs $10."),
		status: "outdated" as const,
		replacedById: "new",
	}
	const topicMemoryGroups = await toSupportedTopicMemoryGroups([
		currentPriceTopicMemory,
		earlierPriceTopicMemory,
		toTestTopicMemory("other", "Bun costs $12."),
	])
	expect(await toSupportedTopicMemoryGroups([earlierPriceTopicMemory])).toHaveLength(0)
	expect(rankTopicMemories({ topicMemoryGroups, topicMemoryQuery: { query: "Bun", from: "2025-02-02" } })).toHaveLength(
		0,
	)
	expect(rankTopicMemories({ topicMemoryGroups, topicMemoryQuery: { query: "Bun", to: "2025-02-28" } })).toHaveLength(3)
	expect(
		rankTopicMemories({
			topicMemoryGroups,
			topicMemoryQuery: { query: "Bun", dateField: "firstObserved", from: "2026-11-01" },
		}),
	).toHaveLength(0)
	expect(
		rankTopicMemories({
			topicMemoryGroups,
			topicMemoryQuery: { query: "Bun", dateField: "lastObserved", from: "2026-11-01" },
		}),
	).toHaveLength(3)
})

test("pack complete citations, distinguish misses from exhaustion and deduplicate across pages", async () => {
	// fill two pages with short claims
	const topicMemoryRows = Array.from({ length: 15 }, (_unusedTopicMemory, topicMemoryIndex) =>
		toTestTopicMemory(String(topicMemoryIndex), `Bun ${topicMemoryIndex}`),
	)
	const topicMemoryGroups = await toSupportedTopicMemoryGroups(topicMemoryRows)
	const topicMemoryPageOptions = { topicMemoryGroups, delivered: new Map(), query: { query: "Bun" }, isPartial: false }
	const firstTopicMemoryPage = toTopicMemoryPage({
		...topicMemoryPageOptions,
		maxBytes: 640,
		cursor: crypto.randomUUID(),
	})
	expect(firstTopicMemoryPage.claims.length).toBe(5)
	expect(firstTopicMemoryPage.text).toContain("Cursor")
	const secondTopicMemoryPage = toTopicMemoryPage({ ...topicMemoryPageOptions, maxBytes: 360 })
	// count delimiters, dates, warning and cursor with the claims
	expect(topicMemoryEncoder.encode(firstTopicMemoryPage.text + secondTopicMemoryPage.text).length).toBeLessThanOrEqual(
		1000,
	)
	expect(secondTopicMemoryPage.claims.length).toBeGreaterThan(0)
	expect(topicMemoryPageOptions.delivered.size).toBe(5 + secondTopicMemoryPage.claims.length)
	expect(toTopicMemoryPage({ ...topicMemoryPageOptions, maxBytes: 40 }).text).toContain("Budget exhausted")
	const automaticTopicMemoryPage = toTopicMemoryPage({ ...topicMemoryPageOptions, delivered: new Map() })
	expect(automaticTopicMemoryPage.claims.length).toBeLessThanOrEqual(10)
	expect(topicMemoryEncoder.encode(automaticTopicMemoryPage.text).length).toBeLessThanOrEqual(1000)
	// skip oversized lines without clipping a claim or a citation
	const mixedSizeTopicMemories = await toSupportedTopicMemoryGroups([
		toTestTopicMemory("0", `Bun ${"☕".repeat(400)}`),
		toTestTopicMemory("1", "Bun 1"),
	])
	expect(
		toTopicMemoryPage({
			...topicMemoryPageOptions,
			topicMemoryGroups: mixedSizeTopicMemories,
			delivered: new Map(),
		}).claims.map((topicMemory) => topicMemory.id),
	).toEqual(["1"])
})

test.each([1, 4, 5])(
	"use every byte when %i claims finish the result without a warning or cursor",
	async (claimCount) => {
		// measure the complete final page with no unused metadata
		const priceClaims = Array.from({ length: claimCount }, (_unusedClaim, claimIndex) =>
			toTestTopicMemory(String(claimIndex), `Copper costs ${claimIndex}.`),
		)
		const topicMemoryGroups = await toSupportedTopicMemoryGroups(priceClaims)
		const pricePageOptions = { topicMemoryGroups, query: { query: "Copper" }, isPartial: false }
		const pricePage = toTopicMemoryPage({ ...pricePageOptions, delivered: new Map(), maxBytes: 970 })
		expect(pricePage.claims).toHaveLength(claimCount)

		// let the exact byte limit include the last claim
		const fittedPricePage = toTopicMemoryPage({
			...pricePageOptions,
			delivered: new Map(),
			maxBytes: pricePage.byteCount,
			cursor: crypto.randomUUID(),
		})
		expect(fittedPricePage.claims).toHaveLength(claimCount)
		expect(fittedPricePage.text).not.toMatch(/Partial|Cursor|exhausted/)
		expect(fittedPricePage.byteCount).toBe(pricePage.byteCount)
	},
)

test("fit a complete first claim when only an unused cursor would push it over the byte limit", async () => {
	// measure the exact space for a complete claim with its partial history warning
	const topicMemoryGroups = await toSupportedTopicMemoryGroups([toTestTopicMemory("single", "Copper costs $20.")])
	const pricePageOptions = { topicMemoryGroups, query: { query: "Copper" }, isPartial: true }
	const pricePage = toTopicMemoryPage({ ...pricePageOptions, delivered: new Map(), maxBytes: 970 })
	expect(pricePage.claims).toHaveLength(1)

	// keep that claim intact with a cursor available and reject it one byte below the limit
	for (const availablePageBytes of [pricePage.byteCount, pricePage.byteCount - 1]) {
		const boundedPricePage = toTopicMemoryPage({
			...pricePageOptions,
			delivered: new Map(),
			maxBytes: availablePageBytes,
			cursor: crypto.randomUUID(),
		})
		// distinguish a real byte shortage from a full page with no continuation
		expect(boundedPricePage.byteCount).toBeLessThanOrEqual(availablePageBytes)
		expect(boundedPricePage.text).not.toContain("Cursor")
		expect(boundedPricePage.text).toContain(
			availablePageBytes === pricePage.byteCount ? "https://e.test/single" : "Budget exhausted.",
		)
	}
})

test("continue a history page when only one slot remains for a revision and its replacement", async () => {
	// rank a historical match fifth and keep its replacement outside the query
	const earlierPriceTopicMemory = {
		...toTestTopicMemory("4", "Bun costs $10."),
		status: "outdated" as const,
		replacedById: "5",
	}
	const currentPriceTopicMemory = toTestTopicMemory("5", "The runtime costs $15.")
	const topicMemoryRows = Array.from({ length: 4 }, (_unusedTopicMemory, topicMemoryIndex) =>
		toTestTopicMemory(String(topicMemoryIndex), `Bun ${topicMemoryIndex}`),
	)
	const topicMemoryGroups = await toSupportedTopicMemoryGroups([
		...topicMemoryRows,
		earlierPriceTopicMemory,
		currentPriceTopicMemory,
	])
	const topicMemoryPageOptions = { topicMemoryGroups, delivered: new Map(), query: { query: "Bun" }, isPartial: false }
	const firstTopicMemoryPage = toTopicMemoryPage({
		...topicMemoryPageOptions,
		maxBytes: 970,
		cursor: crypto.randomUUID(),
	})
	expect(firstTopicMemoryPage.claims).toHaveLength(4)
	expect(firstTopicMemoryPage.text).toContain("Cursor")
	// deliver both records on the final page under the same budget
	const secondTopicMemoryPage = toTopicMemoryPage({
		...topicMemoryPageOptions,
		maxBytes: 1000 - firstTopicMemoryPage.byteCount,
	})
	expect(secondTopicMemoryPage.claims.map((topicMemory) => topicMemory.id)).toEqual(["4", "5"])
	expect(firstTopicMemoryPage.byteCount + secondTopicMemoryPage.byteCount).toBeLessThanOrEqual(1000)
})
