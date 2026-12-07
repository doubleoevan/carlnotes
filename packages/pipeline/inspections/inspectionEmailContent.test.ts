// inspection email content tests: the first three findings in chapter order, the podcast episode's page, and each
// recipient's unsubscribe link and headers
import { afterEach, beforeEach, expect, test } from "bun:test"
import type { InspectionFindingImpact, InspectionFindingStatus } from "@carlnotes/contracts/inspections"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	type InspectionEmailFindingRow,
	type ToInspectionEmailPropsOptions,
	toInspectionEmailProps,
	toInspectionMessage,
} from "./inspectionEmailContent"

// a fixed app url and auth secret, put back after each test
const restoreEnvSettings = saveEnvSettings(["BETTER_AUTH_URL", "BETTER_AUTH_SECRET"])
beforeEach(() => {
	Bun.env.BETTER_AUTH_URL = "https://carlnotes.example.com"
	Bun.env.BETTER_AUTH_SECRET = "inspection-email-test-secret"
})
afterEach(restoreEnvSettings)

// a finding named by its symbol, with an impact, a status, and Carl's rank of it
function toFindingRow({
	symbolName,
	impact,
	status = "open",
	severityRank = null,
}: {
	symbolName: string
	impact: InspectionFindingImpact
	status?: InspectionFindingStatus
	severityRank?: number | null
}): InspectionEmailFindingRow {
	return { symbolName, impact, status, severityRank, filePath: "src/orders.ts", mechanism: `${symbolName} is slow` }
}

// the options of an Inspection of acme/shop with the given findings
function toOptions(findings: InspectionEmailFindingRow[]): ToInspectionEmailPropsOptions {
	return {
		topic: { id: "topic-1", name: "acme shop" },
		inspectionKind: "performance",
		githubOwner: "acme",
		githubName: "shop",
		commitSha: "abc1234def",
		counts: { newCount: 1, fixedCount: 3, stillOpenCount: 2, reopenedCount: 0 },
		findings,
		podcastEpisode: { title: "Five hundred queries", season: 2026, episodeNumber: 3 },
	}
}

// the symbol names of the findings the email lists
function toListedSymbolNames(findings: InspectionEmailFindingRow[]): string[] {
	return toInspectionEmailProps(toOptions(findings)).sharedProps.findings.map((finding) => finding.symbolName)
}

test("an Inspection with more than three findings lists the first three by impact", () => {
	const findings = [
		toFindingRow({ symbolName: "lowOne", impact: "low" }),
		toFindingRow({ symbolName: "mediumOne", impact: "medium" }),
		toFindingRow({ symbolName: "highOne", impact: "high" }),
		toFindingRow({ symbolName: "mediumTwo", impact: "medium" }),
		toFindingRow({ symbolName: "highTwo", impact: "high" }),
	]
	expect(toListedSymbolNames(findings)).toEqual(["highOne", "highTwo", "mediumOne"])
})

test("Carl's ranks are listed first whatever the impact, then the unranked findings by impact", () => {
	const findings = [
		toFindingRow({ symbolName: "unrankedHigh", impact: "high" }),
		toFindingRow({ symbolName: "rankedSecond", impact: "high", status: "reopened", severityRank: 2 }),
		toFindingRow({ symbolName: "rankedFirst", impact: "low", severityRank: 1 }),
	]
	expect(toListedSymbolNames(findings)).toEqual(["rankedFirst", "rankedSecond", "unrankedHigh"])
})

test("a fixed or dismissed finding is not listed", () => {
	const findings = [
		toFindingRow({ symbolName: "fixed", impact: "high", status: "fixed" }),
		toFindingRow({ symbolName: "dismissed", impact: "high", status: "dismissed" }),
		toFindingRow({ symbolName: "open", impact: "medium" }),
		toFindingRow({ symbolName: "reopened", impact: "low", status: "reopened" }),
	]
	expect(toListedSymbolNames(findings)).toEqual(["open", "reopened"])
})

test("the props name the repository and link the podcast episode's page", () => {
	const { subject, sharedProps } = toInspectionEmailProps(toOptions([]))
	expect(subject).toBe("Health Code Performance Inspection of acme/shop: 1 new, 3 fixed")
	expect(sharedProps.podcastEpisodeUrl).toBe("https://carlnotes.example.com/topics/topic-1/acme-shop/episodes/2026/3")
	expect(sharedProps.findings).toEqual([])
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
