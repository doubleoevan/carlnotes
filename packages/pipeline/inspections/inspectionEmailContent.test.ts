// inspection email content tests: the first five Inspection Findings in chapter order, the podcast episode's page, and each
// recipient's unsubscribe link and headers
import { afterEach, beforeEach, expect, test } from "bun:test"
import type { InspectionFindingImpact, InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	type EmailInspectionFindingRow,
	type ToInspectionEmailPropsOptions,
	toInspectionEmailProps,
	toInspectionMessage,
	toRestrictedInspectionEmailProps,
} from "./inspectionEmailContent"

// a fixed app url and auth secret, put back after each test
const restoreEnvSettings = saveEnvSettings(["BETTER_AUTH_URL", "BETTER_AUTH_SECRET"])
beforeEach(() => {
	Bun.env.BETTER_AUTH_URL = "https://carlnotes.example.com"
	Bun.env.BETTER_AUTH_SECRET = "inspection-email-test-secret"
})
afterEach(restoreEnvSettings)

// an Inspection Finding named by its symbol, with an impact, a status, and Carl's rank of it
function toInspectionFindingRow({
	symbolName,
	impact,
	status = "open",
	severityRank = null,
}: {
	symbolName: string
	impact: InspectionFindingImpact
	status?: InspectionFindingStatus
	severityRank?: number | null
}): EmailInspectionFindingRow {
	return {
		symbolName,
		impact,
		status,
		severityRank,
		title: null,
		filePath: "src/orders.ts",
		mechanism: `${symbolName} is slow`,
		startLine: 10,
		endLine: 20,
		lastSeenCommitSha: "abc1234def",
	}
}

// the options of an Inspection of acme/shop with the given Inspection Findings
function toOptions(inspectionFindings: EmailInspectionFindingRow[]): ToInspectionEmailPropsOptions {
	return {
		topic: { id: "topic-1", name: "acme shop", imageHash: null },
		inspectionKind: "performance",
		githubOwner: "acme",
		githubName: "shop",
		commitSha: "abc1234def",
		commitSubject: "Speed up checkout",
		counts: { newCount: 1, fixedCount: 3, stillOpenCount: 2, reopenedCount: 0 },
		inspectionFindings,
		podcastEpisode: {
			id: "podcast-episode-1",
			title: "Five hundred queries",
			description: "Carl and Vienna count the queries.",
			season: 2026,
			episodeNumber: 3,
			imageHash: "image-hash",
		},
	}
}

// the symbol names of the Inspection Findings that the email lists
function toListedSymbolNames(inspectionFindings: EmailInspectionFindingRow[]): string[] {
	return toInspectionEmailProps(toOptions(inspectionFindings)).sharedProps.inspectionFindings.map(
		(inspectionFinding) => inspectionFinding.symbolName,
	)
}

test("an Inspection with more than five Inspection Findings links every issue by impact", () => {
	const inspectionFindings = [
		toInspectionFindingRow({ symbolName: "lowOne", impact: "low" }),
		toInspectionFindingRow({ symbolName: "mediumOne", impact: "medium" }),
		toInspectionFindingRow({ symbolName: "highOne", impact: "high" }),
		toInspectionFindingRow({ symbolName: "mediumTwo", impact: "medium" }),
		toInspectionFindingRow({ symbolName: "highTwo", impact: "high" }),
		toInspectionFindingRow({ symbolName: "lowTwo", impact: "low" }),
		toInspectionFindingRow({ symbolName: "mediumThree", impact: "medium" }),
	]
	expect(toListedSymbolNames(inspectionFindings)).toEqual([
		"highOne",
		"highTwo",
		"mediumOne",
		"mediumTwo",
		"mediumThree",
		"lowOne",
		"lowTwo",
	])
})

test("Carl's ranks are listed first whatever the impact, then the unranked Inspection Findings by impact", () => {
	const inspectionFindings = [
		toInspectionFindingRow({ symbolName: "unrankedHigh", impact: "high" }),
		toInspectionFindingRow({ symbolName: "rankedSecond", impact: "high", status: "reopened", severityRank: 2 }),
		toInspectionFindingRow({ symbolName: "rankedFirst", impact: "low", severityRank: 1 }),
	]
	expect(toListedSymbolNames(inspectionFindings)).toEqual(["rankedFirst", "rankedSecond", "unrankedHigh"])
})

test("a fixed or dismissed Inspection Finding is not listed", () => {
	const inspectionFindings = [
		toInspectionFindingRow({ symbolName: "fixed", impact: "high", status: "fixed" }),
		toInspectionFindingRow({ symbolName: "dismissed", impact: "high", status: "dismissed" }),
		toInspectionFindingRow({ symbolName: "open", impact: "medium" }),
		toInspectionFindingRow({ symbolName: "reopened", impact: "low", status: "reopened" }),
	]
	expect(toListedSymbolNames(inspectionFindings)).toEqual(["open", "reopened"])
})

test("the props name the repository and link the podcast episode's page and cover", () => {
	const { subject, sharedProps } = toInspectionEmailProps(toOptions([]))
	expect(subject).toBe("Health Code Performance Inspection of Shop: 1 new, 3 fixed")
	expect(sharedProps.podcastEpisodeUrl).toBe("https://carlnotes.example.com/topics/topic-1/acme-shop/episodes/2026/3")
	expect(sharedProps.podcastEpisodeCoverUrl).toStartWith("https://carlnotes.example.com/")
	expect(sharedProps.commitSubject).toBe("Speed up checkout")
	expect(sharedProps.inspectionFindings).toEqual([])
})

test("a listed Inspection Finding links its lines on GitHub at the commit that last saw it", () => {
	const inspectionFindings = [
		{ ...toInspectionFindingRow({ symbolName: "loadOrders", impact: "high" }), lastSeenCommitSha: "older123" },
	]
	const [listedInspectionFinding] = toInspectionEmailProps(toOptions(inspectionFindings)).sharedProps.inspectionFindings
	expect(listedInspectionFinding?.permalink).toBe("https://github.com/acme/shop/blob/older123/src/orders.ts#L10-L20")
})

test("each recipient's copy has their unsubscribe link and the one-click headers", async () => {
	// render one recipient's copy
	const { subject, sharedProps } = toInspectionEmailProps(toOptions([]))
	const message = await toInspectionMessage({
		recipient: { userId: "user-1", email: "reader@example.com" },
		topicId: "topic-1",
		subject,
		sharedProps,
	})

	// the unsubscribe link is in the body and in both headers
	const unsubscribeUrl = message.headers?.["List-Unsubscribe"]?.slice(1, -1) ?? ""
	expect(unsubscribeUrl).toStartWith("https://carlnotes.example.com/api/unsubscribe?token=")
	expect(message.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
	expect(message.emailContent).toContain(`href="${unsubscribeUrl.replaceAll("&", "&amp;")}"`)
	expect(message.emailKind).toBe("inspection")
	expect(message.to).toBe("reader@example.com")
})

test("the complete restricted report contains only titles, neutral links and subscriber information", async () => {
	// distinct values catch leaks in the preview, headers, plain text and hidden URLs
	const inspectionEmailOptions = toOptions([])
	const inspectionFindings = [
		{
			...toInspectionFindingRow({ symbolName: "privateSymbol", impact: "high" }),
			title: "First <em>issue</em> at host.example",
			mechanism: "privateMechanism",
			startLine: 77387,
			endLine: 87379,
		},
		...[null, "Second", "Third", "Fourth", "Fifth"].map((title) => ({
			...toInspectionFindingRow({ symbolName: "neverFallback", impact: "low" }),
			title,
		})),
	]
	const restrictedReport = toRestrictedInspectionEmailProps(inspectionEmailOptions, inspectionFindings)
	const inspectionMessage = await toInspectionMessage({
		...restrictedReport,
		topicId: inspectionEmailOptions.topic.id,
		recipient: { userId: "reader", email: "reader@example.com" },
	})
	const serializedMessage = JSON.stringify(inspectionMessage)
	for (const excludedDetail of [
		"acme",
		"shop",
		"privateSymbol",
		"neverFallback",
		"privateMechanism",
		"src/orders.ts",
		"77387",
		"87379",
		"abc1234",
		"Speed up checkout",
		"github.com",
		"count the queries",
		"Fifth",
	]) {
		expect(serializedMessage).not.toContain(excludedDetail)
	}

	// both formats keep the episode link and the Topic link, even with no detailed report attached
	expect(inspectionMessage.subject).toBe("Health Code inspection")
	for (const renderedContent of [inspectionMessage.emailContent, inspectionMessage.plainTextContent]) {
		expect(renderedContent).toContain("host[.]example")
		expect(renderedContent).toContain("Five hundred queries")
		expect(renderedContent).toContain("/topics/topic-1/inspection/episodes/2026/3")
		// the neutral route opens the original episode
		expect(renderedContent).toContain("/topics/topic-1")
		expect(renderedContent).toContain("/api/unsubscribe")
		expect(renderedContent).toMatch(/Second[\s\S]*Third[\s\S]*Fourth/)
	}
	expect(inspectionMessage.emailContent).toContain("/api/podcast-covers/")
	// only the HTML includes the cover image
	expect(inspectionMessage.emailContent).not.toContain("<em>issue")
	expect(inspectionMessage.emailContent).toContain("&lt;em&gt;")
	expect(inspectionMessage.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
	expect(toRestrictedInspectionEmailProps(inspectionEmailOptions, []).sharedProps.podcastEpisodeTitle).toBe(
		"Five hundred queries",
	)
})

test("the immediate report links all Fix Prompts and the existing episode and film players", async () => {
	const issue = toInspectionFindingRow({ symbolName: "example", impact: "high" })
	const options = toOptions(Array.from({ length: 7 }, (_, index) => ({ ...issue, id: `issue-${index}` })))
	const content = toInspectionEmailProps({ ...options, podcastEpisode: undefined })
	const message = await toInspectionMessage({
		...content,
		topicId: options.topic.id,
		recipient: { userId: "reader", email: "reader@example.com" },
	})
	for (const text of [message.emailContent, message.plainTextContent]) {
		expect(text).toContain("#podcast")
		expect(text).toContain("#film")
		expect(text).toContain("inspection-findings/issue-6/fix-prompt")
	}
})
