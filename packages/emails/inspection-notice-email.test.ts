// inspection notice tests: each notice's subject and copy, one link to the Topic's page and no unsubscribe link, and a
// send that takes the shared slot with no unsubscribe header
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { INSPECTION_SIZE_LIMIT_BYTES, toMegabyteText } from "@carlnotes/contracts/inspections"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	type InspectionNotice,
	type InspectionNoticeEmailProps,
	renderInspectionNoticeEmail,
	renderInspectionNoticeEmailText,
	toInspectionNoticeSubject,
} from "./inspection-notice-email"
import { sendInspectionNoticeEmail } from "./inspectionNoticeEmail"

// the Topic's page every notice links
const TOPIC_URL = "https://carlnotes.example.com/topics/acme-shop"

// a notice's props for acme/shop
function toNoticeProps(notice: InspectionNotice): InspectionNoticeEmailProps {
	return { githubOwner: "acme", githubName: "shop", topicUrl: TOPIC_URL, notice }
}

// the size limit as the email shows it
const SIZE_LIMIT_TEXT = toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)

// every notice the template sends
const NOTICES: InspectionNotice[] = [
	{ noticeKind: "archived" },
	{ noticeKind: "unavailable" },
	{ noticeKind: "oversized", hasModulePaths: true, inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES + 1_200_000 },
	{ noticeKind: "oversized", hasModulePaths: false, inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES + 2_000_000 },
	{ noticeKind: "budgetSkipped" },
]

test("provider pauses explain recovery without naming the repository, account or model", async () => {
	for (const reason of ["access", "credit", "rate", "entitlement", "unconfirmed", "limit"] as const) {
		const props = {
			...toNoticeProps({ noticeKind: "providerPaused", reason }),
			topicUrl: "https://carlnotes.example.com/topics/inspection",
		}
		const text = await renderInspectionNoticeEmailText(props)
		expect(text).toContain("Carl saved your progress")
		expect(text + toInspectionNoticeSubject(props)).not.toContain("acme/shop")
	}
})
// the real fetch and env to put back after each test
const realFetch = globalThis.fetch
const restoreEnvSettings = saveEnvSettings(["RESEND_API_KEY", "RESEND_FROM_EMAIL"])
afterEach(() => {
	globalThis.fetch = realFetch
	restoreEnvSettings()
	mock.restore()
})

test("every notice's subject names Health Code Inspection and the repository", () => {
	// a pause says paused, and a skip for budget says skipped
	expect(toInspectionNoticeSubject(toNoticeProps({ noticeKind: "archived" }))).toBe(
		"Health Code Inspection paused for acme/shop",
	)
	expect(toInspectionNoticeSubject(toNoticeProps({ noticeKind: "budgetSkipped" }))).toBe(
		"Health Code Inspection skipped for acme/shop",
	)

	// each one starts with the feature's name
	for (const notice of NOTICES) {
		expect(toInspectionNoticeSubject(toNoticeProps(notice))).toStartWith("Health Code Inspection ")
	}
})

test("an archived repository's notice says it was archived", async () => {
	const text = await renderInspectionNoticeEmailText(toNoticeProps({ noticeKind: "archived" }))
	expect(text).toContain("acme/shop was archived on GitHub, so Carl paused its Health Code Inspections.")
	expect(text).toContain("choose Check again")
})

test("an unavailable repository's notice says it is private or was deleted", async () => {
	const text = await renderInspectionNoticeEmailText(toNoticeProps({ noticeKind: "unavailable" }))
	expect(text).toContain("acme/shop is private or was deleted, so Carl paused its Health Code Inspections")
})

// the reader's token reads a private repository and a deleted one as not found, so both are one notice
test("a private repository and a deleted one get the same unavailable copy", async () => {
	// render the notice for a repository made private and for one deleted
	const privateRepositoryText = await renderInspectionNoticeEmailText({
		...toNoticeProps({ noticeKind: "unavailable" }),
		githubName: "made-private",
	})
	const deletedRepositoryText = await renderInspectionNoticeEmailText({
		...toNoticeProps({ noticeKind: "unavailable" }),
		githubName: "deleted",
	})

	// the copy differs only by the repository's name
	expect(privateRepositoryText).toContain("is private or was deleted")
	expect(privateRepositoryText.replaceAll("made-private", "deleted")).toBe(deletedRepositoryText)
})

test("an oversized notice gives the size and explains optional workspaces", async () => {
	// picked modules over the limit
	const pickedModulesText = await renderInspectionNoticeEmailText(toNoticeProps(NOTICES[2] as InspectionNotice))
	expect(pickedModulesText).toContain(
		`The workspaces picked in acme/shop are now ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES + 1_200_000)}, over the ${SIZE_LIMIT_TEXT} size limit.`,
	)
	expect(pickedModulesText).toContain("read what fits")

	// the whole repository over the limit
	const wholeRepositoryText = await renderInspectionNoticeEmailText(toNoticeProps(NOTICES[3] as InspectionNotice))
	expect(wholeRepositoryText).toContain(
		`acme/shop is now ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES + 2_000_000)}, over the ${SIZE_LIMIT_TEXT} size limit.`,
	)
})

test("a scheduled reservation refusal names the connected model’s spending limit", async () => {
	const text = await renderInspectionNoticeEmailText(toNoticeProps({ noticeKind: "budgetSkipped" }))
	// Keep a provider refusal distinct from the account's monthly Budget.
	expect(text).toContain("Carl couldn’t reserve the cost of the scheduled Health Code Inspection of acme/shop")
	expect(text).toContain("Check your connected model’s spending limit.")
	expect(text).not.toContain("monthly budget")
})

test("every notice links the Topic's page alone and has no unsubscribe link", async () => {
	for (const notice of NOTICES) {
		// the one link is the Topic's page
		const html = await renderInspectionNoticeEmail(toNoticeProps(notice))
		const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1])
		expect(hrefs).toEqual([TOPIC_URL])

		// and nothing offers to unsubscribe
		expect(html.toLowerCase()).not.toContain("unsubscribe")
	}
})

test("a notice is sent under its delivery id, on the shared slot, with no unsubscribe header", async () => {
	// a configured Resend that records its one call, and a free slot
	Bun.env.RESEND_API_KEY = "test-key"
	Bun.env.RESEND_FROM_EMAIL = "carl@example.com"
	const takeRateLimitSlotSpy = spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValue(0)
	const sentRequests: RequestInit[] = []
	globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
		sentRequests.push(init ?? {})
		return new Response("{}", { status: 200 })
	}) as typeof fetch

	// send the archived notice
	const resendCallResult = await sendInspectionNoticeEmail({
		...toNoticeProps({ noticeKind: "archived" }),
		topicUrl: TOPIC_URL,
		deliveryId: "topic-1/2026-12-03T00:00:00.000Z",
		to: "owner@example.com",
	})
	expect(resendCallResult).toEqual({ outcome: "accepted" })

	// one call under the notice's stable key, on the shared slot
	const [sentRequest] = sentRequests
	const requestHeaders = sentRequest?.headers as Record<string, string>
	expect(requestHeaders["Idempotency-Key"]).toBe("inspection-notice/topic-1/2026-12-03T00:00:00.000Z")
	expect(takeRateLimitSlotSpy.mock.calls.map(([rateLimitSlot]) => rateLimitSlot.key)).toEqual([
		"rate-limit:resend-calls",
	])

	// the message has no unsubscribe header
	const requestBody = JSON.parse(String(sentRequest?.body)) as { to: string; subject: string; headers?: unknown }
	expect(requestBody.to).toBe("owner@example.com")
	expect(requestBody.subject).toBe("Health Code Inspection paused for acme/shop")
	expect(requestBody.headers).toBeUndefined()
})

test("repository notices name the confirmed cause and distinguish a move from a pause", async () => {
	for (const [noticeKind, expectedReason] of [
		["moved", "moved on GitHub"],
		["removed", "access was removed"],
		["private", "became private"],
		["deleted", "was deleted"],
		["lost", "private repository"],
	] as const) {
		// Inspect both versions without contacting a mail service.
		const noticeProps = toNoticeProps({ noticeKind })
		const noticeText = await renderInspectionNoticeEmailText(noticeProps)
		expect(noticeText).toContain(expectedReason)
		expect(await renderInspectionNoticeEmail(noticeProps)).toContain(expectedReason)
		expect(noticeText).not.toContain("is private or was deleted")

		// Preserve public details only for a move.
		if (noticeKind === "moved") {
			expect(toInspectionNoticeSubject(noticeProps)).not.toContain("paused")
			expect(noticeText).toContain("Connect GitHub")
		} else {
			expect(noticeText + toInspectionNoticeSubject(noticeProps)).not.toContain("acme/shop")
		}
	}
})
