import { expect, test } from "bun:test"
import { type Card, chatSource, chooseCards, compare, type Label, label, readReviewCard } from "./labelCards"
import { matchesReport, verifiedOwner } from "./reportEvidence"
import { reviewHandler } from "./reviewHandler"
import { pairPhone } from "./reviewPairing"

const cards: Card[] = Array.from({ length: 30 }, (_, i) => ({
	id: crypto.randomUUID(),
	kind: i < 10 ? "scan-report" : i < 20 ? "topic-post-summary" : i < 25 ? "topic-chat" : "team-chat",
	source: "A record",
	answer: `Answer ${i}`,
	graderFoundSupport: i % 3 !== 0,
}))
const origin = "http://127.0.0.1:3103"

test("resume older review cards without losing a negative decision or changing the answer order", () => {
	// read both versions without writing to the owner's files
	const legacy = cards.map(({ graderFoundSupport, ...card }) => ({ ...card, supported: graderFoundSupport }))
	expect(legacy.map(readReviewCard)).toEqual(cards)
	expect(cards.map(readReviewCard)).toEqual(cards)
	expect(() =>
		readReviewCard({ id: crypto.randomUUID(), kind: "topic-chat", source: "Evidence", answer: "Reply" }),
	).toThrow("Missing grader decision")
})

test("one vote per card, both directions of disagreement, unsure and shortages", () => {
	const answers: Label[] = [
		{ id: cards[0]?.id ?? "", choice: "yes" },
		{ id: cards[0]?.id ?? "", choice: "no" },
		{ id: cards[1]?.id ?? "", choice: "yes" },
		{ id: cards[2]?.id ?? "", choice: "unsure" },
	]
	const counts = compare(cards, answers)
	expect(counts).toMatchObject({ wronglyFailed: 1, wronglyPassed: 1, unsure: 1, missing: 27 })
	expect(chooseCards(cards).chosen).toHaveLength(30)
	expect(chooseCards([...cards.slice(0, 1), ...cards.slice(0, 1)]).chosen).toHaveLength(1)
	expect(chooseCards([]).missing["team-chat"]).toBe(5)
	expect(label.safeParse({ id: cards[1]?.id ?? "", choice: "yes", note: "a".repeat(281) }).success).toBe(false)
})

test("save corrections, reject cross-origin posts and never return a grade", async () => {
	let saved: Label[] = []
	const make = (): ReturnType<typeof reviewHandler> =>
		reviewHandler(cards, saved, origin, "/private", { "/": "home" }, (rows) => {
			saved = rows
		})
	// simulate a browser on the same network
	const path = `${origin}/private/card`
	const send = (id: string, choice: string, who = origin): Request =>
		new Request(path, {
			method: "POST",
			headers: { origin: who, "content-type": "application/json" },
			body: JSON.stringify({ id, choice, note: "Detail" }),
		})
	const handle = make()
	const response = await handle(new Request(path))
	const page = await response.json()
	expect(Object.keys(page.card).sort()).toEqual(["answer", "id", "source"])
	const { id } = page.card
	// reject forged origins and identifiers before accepting an answer
	expect((await handle(send(id, "no", "http://example.org"))).status).toBe(403)
	expect((await handle(send(crypto.randomUUID(), "no"))).status).toBe(400)
	expect((await handle(send(id, "yes"))).status).toBe(204)
	expect(saved[0]?.note).toBe("Detail")
	expect((await make()(new Request(path))).status).toBe(200)
	expect((await handle(send(id, "no"))).status).toBe(204)
	expect(saved[0]?.note).toBeUndefined()
	// resume at the next unanswered card without leaking the verdict
	const resumed = await make()(new Request(path))
	expect((await resumed.json()).index).toBe(1)
	for (const url of [path, `${path}?index=0`, `${origin}/private/results`, `${origin}/private/`]) {
		expect(await (await make()(new Request(url))).text()).not.toMatch(
			/supported|graderFoundSupport|score|pass|judge|grade|scan-report/i,
		)
	}
})

test("only the paired phone can request cards or label them", async () => {
	// keep the code, card and cookie separate
	const address = "https://192.168.0.4:3103"
	const root = `${address}/review`
	const auth = pairPhone(
		async () => new Response("answer"),
		address,
		"/review",
		"12345678",
		() => {},
	)
	const login = (code: string): Response | Promise<Response> =>
		auth(new Request(`${root}/pair`, { method: "POST", headers: { origin: address, "x-review-code": code } }), "phone")
	expect((await auth(new Request(`${root}/card`), "phone")).status).toBe(401)
	expect((await login("wrong")).status).toBe(403)
	// pair once and reject other addresses and repeated submissions
	const approved = await login("12345678")
	expect(approved.status).toBe(204)
	expect((await login("12345678")).status).toBe(403)
	const cookie = approved.headers.get("set-cookie")?.split(";")[0] ?? ""
	const req = new Request(`${root}/card`, { headers: { cookie } })
	expect((await auth(req, "other")).status).toBe(401)
	expect(await (await auth(req, "phone")).text()).toBe("answer")
})

test("require the same public owner and a complete original report", async () => {
	const owner = { id: "one" }
	expect(verifiedOwner([owner, owner])).toEqual(owner)
	expect(() => verifiedOwner([owner])).toThrow()
	expect(() => verifiedOwner([owner, { id: "two" }])).toThrow()
	// refuse changed and missing findings
	const items = [{ contextHash: "original", note: "One item" }]
	expect(matchesReport(items, 1, "original")).toBe(true)
	expect(matchesReport(items, 2, "original")).toBe(false)
	expect(matchesReport(items, 1, "revised")).toBe(false)
	expect(matchesReport([{ ...items[0], contextHash: "original", note: " " }], 1, "original")).toBe(false)
	// keep the read-only transaction and source restrictions on the real query
	const query = await Bun.file("evals/labels/labelExport.ts").text()
	for (const guard of [
		'accessMode: "read only"',
		'eq(topics.visibility, "public")',
		"eq(topics.ownerId, account.id)",
		"lte(resources.fetchedAt, scans.finishedAt)",
		"eq(findings.reviewedContentHash, resources.contentHash)",
		"from(attachments)",
		"isNull(topicPosts.editedAt)",
	]) {
		expect(query).toContain(guard)
	}
	expect(query).not.toMatch(/\.(insert|update|delete)\(|from\((chat|comments)/i)
})

test("keep the previous choice when a private correction cannot be written", async () => {
	// Start with a saved vote and a destination that cannot accept a write.
	const id = cards[0]?.id ?? ""
	let writable = false
	const handle = reviewHandler(cards, [{ id, choice: "no" }], origin, "/private", {}, () => {
		if (!writable) {
			throw Error("Full disk")
		}
	})
	// Attempt to correct the vote at the maximum note length.
	const path = `${origin}/private/card`
	const submit = (): Promise<Response> =>
		handle(
			new Request(path, {
				method: "POST",
				headers: { origin, "content-type": "application/json" },
				body: JSON.stringify({ id, choice: "yes", note: "a".repeat(280) }),
			}),
		)
	// Read the earlier choice back, then allow the same correction.
	const read = async (): Promise<{ choice: string; note?: string }> =>
		(await (await handle(new Request(`${path}?index=0`))).json()).card
	expect((await submit()).status).toBe(503)
	expect((await read()).choice).toBe("no")
	writable = true
	expect((await submit()).status).toBe(204)
	expect((await read()).note).toHaveLength(280)
})

test("show the same dated Finding, score and recent Scan text as the chat writer", () => {
	// Use fabricated material with different Finding and Scan times.
	const source = chatSource("What changed?", {
		findings: [
			{
				title: "High tide",
				url: "https://port.example/tide",
				foundAt: "2026-05-04T23:14:00.000Z",
				relevanceScore: 0.6159,
				relevanceExplanation: "Nearby",
				text: "North Pier",
			},
		],
		sources: [],
		scanSummaries: ["This week I kept one."],
		topicSettings: {
			frequency: "weekly",
			scheduledDayOfWeek: "monday",
			scheduledTime: "09:30:00",
			scheduledTimeZone: "UTC",
			maxTopicFindings: 10,
		},
	})
	expect(source).toContain("Found: 2026-05-04")
	expect(source).toContain("Relevance: 0.62")
	expect(source).toContain("This week I kept one.")
	expect(source).toContain("monday 09:30 UTC")
})
