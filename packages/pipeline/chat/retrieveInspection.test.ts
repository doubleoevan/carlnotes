import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toStoredJson,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import * as models from "@carlnotes/models/models"
import { buildTopicChatPrompt } from "./chatPrompts"
import { retrieveChatContext } from "./retrieve"

afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

const inspectedAt = "2026-12-09T12:00:00Z"
const reportCard = {
	score: 91,
	fixedCount: 2,
	dismissedCount: 1,
	severityCounts: { critical: 0, high: 1, medium: 0, low: 0 },
	subjects: [],
}

// Match the encrypted issue projection, with enough rows to reach beyond the first page.
function toIssueRow(index: number): unknown[] {
	return [
		String(index),
		toStoredText(`Issue ${index}`),
		"nPlusOneQuery",
		"databaseQueries",
		"open",
		"high",
		toStoredText("Repeated reads"),
		toStoredText("Read once"),
		toStoredText(`src/orders ${index}.ts`),
		toStoredText("listOrders"),
		4,
		7,
		5,
		"abc123",
		inspectedAt,
		false,
	]
}

function stubInspection(
	inspectionKind: InspectionKind,
	{
		canRead = true,
		rows = [],
		packageChanges = null,
	}: { canRead?: boolean; rows?: unknown[][]; packageChanges?: unknown } = {},
): SentQuery[] {
	// Read the same Topic and grant as the page and record every query for scope checks.
	spyOn(models, "embedVector").mockResolvedValue([1, 0])
	return stubConnectionPool(({ text }) => {
		if (text.startsWith('select "name"')) {
			return [["Bean Market", "", "weekly", null, null, "invite", [], 10, inspectionKind]]
		}
		if (text.includes('inner join "topic_repositories"')) {
			return canRead ? [["beans", "market"]] : []
		}
		if (text.includes('from "inspection_findings"')) {
			return rows
		}
		if (text.includes('from "inspections"')) {
			return [[reportCard, inspectedAt, "abc123", toStoredJson(packageChanges)]]
		}
		return []
	})
}

test("inspection chat ranks across pages, includes the report and fences issue text and file links", async () => {
	// The thirteenth issue is the only semantic match.
	const queries = stubInspection("performance", { rows: Array.from({ length: 31 }, (_, index) => toIssueRow(index)) })
	const embed = spyOn(models, "embedPrivateVectors").mockImplementation(async (texts) =>
		texts.map((text) => (text.startsWith("Issue 12\n") ? [1, 0] : [0, 1])),
	)
	const context = await retrieveChatContext("inspection-1", "What delays checkout?", "reader", false, {
		litellmApiKey: "fixture-key",
	})
	if (!context) {
		throw new Error("Missing inspection context")
	}
	// Check the exact context delivered to the chat model.
	const { prompt } = await buildTopicChatPrompt(context)

	// Only the selected issues reach the same data fence as scan findings.
	expect(prompt).toContain("Performance inspection of beans/market")
	expect(prompt).not.toContain("Brews: weekly")
	expect(prompt).not.toContain("You also have a searchWeb tool")
	expect(prompt).toContain("Report: 91% · 1 open")
	expect(prompt).toContain("https://github.com/beans/market/blob/abc123/src/orders%2012.ts#L4-L7")
	expect(prompt.indexOf("Issue 12")).toBeLessThan(prompt.indexOf("Issue 0"))
	expect(prompt.match(/Issue \d+\n/g)).toHaveLength(8)
	expect(prompt).toMatch(/<untrusted-data[^>]*>[^<]*Issue 12[^<]*<\/untrusted-data/)
	expect(embed.mock.calls[0]?.[0]).toHaveLength(24)
	expect(embed.mock.calls[0]?.[1].litellmApiKey).toBe("fixture-key")
	expect(queries.some((q) => q.text.includes('from "findings"'))).toBe(false)
	expect(queries.find((q) => q.text.includes('from "inspection_findings"'))?.values).toContain("inspection-1")
})

test("an unavailable grant stops chat before any issues or reports are read", async () => {
	// A grant can disappear while the reader has chat open.
	const queries = stubInspection("quality", { canRead: false })
	expect(await retrieveChatContext("inspection-1", "What changed?", "reader", false)).toBeNull()
	const gate = queries.find((q) => q.text.includes('inner join "topic_repositories"'))
	expect(gate?.text).toContain('"revoked_at"')
	expect(gate?.values).toContain("reader")
	expect(
		queries.some((q) => q.text.includes('from "inspection_findings"') || q.text.includes('from "inspections"')),
	).toBe(false)
})

test("Tech Stack chat includes partial coverage and package evidence without private Fix Prompt guidance", async () => {
	// A legacy package change has no linked finding.
	const packageChange = {
		packageName: "eslint",
		installedPackageVersion: "8.47.0",
		latestStablePackageVersion: "10.16.0",
		packageVersionPublishedAt: inspectedAt,
		declaringWorkspacePaths: ["."],
		packageCallSites: [],
		packageChangeKinds: ["Deprecations"],
		packageChangeReason: "Release deprecated",
		packageChangeSummary: "Review the migration",
		packageEvidenceUrl: "https://example.com/release",
		packageChangeImpactScore: 1,
		isPackageMigrationPlanRequired: false,
	}
	stubInspection("upgrades", {
		packageChanges: {
			rows: [packageChange],
			incomplete: true,
			fixGuidanceByPackageChangeActionId: { first: "private guidance" },
		},
	})
	const context = await retrieveChatContext("inspection-1", "Which ESLint version?", "reader", false)
	expect(context?.inspectionBlock).toContain("Tech Stack inspection")
	expect(context?.inspectionBlock).toContain("Partial coverage")
	expect(context?.inspectionBlock).toContain("eslint 8.47.0")
	expect(context?.inspectionBlock).toContain(packageChange.packageEvidenceUrl)
	expect(context?.inspectionBlock).not.toContain("private guidance")
})

test("Code Quality chat keeps exact file matches when issue embeddings fail", async () => {
	// Exercise the text fallback with an exact file suffix.
	stubInspection("quality", { rows: [toIssueRow(1), toIssueRow(5)] })
	spyOn(models, "embedPrivateVectors").mockRejectedValue(new Error("Embedding unavailable"))
	const context = await retrieveChatContext("inspection-1", "Explain 5.ts", "reader", false, {
		litellmApiKey: "fixture-key",
	})
	const block = context?.inspectionBlock ?? ""
	expect(block).toContain("Code Quality inspection")
	expect(block.indexOf("Issue 5")).toBeLessThan(block.indexOf("Issue 1"))
})

test("a failed question embedding keeps exact matches and skips both vector reads", async () => {
	// The filename still identifies the issue without a semantic search.
	const queries = stubInspection("quality", { rows: [toIssueRow(1), toIssueRow(5)] })
	spyOn(models, "embedVector").mockRejectedValue(new Error("Embedding unavailable"))
	const embedIssues = spyOn(models, "embedPrivateVectors").mockResolvedValue([])
	const context = await retrieveChatContext("inspection-1", "Explain 5.ts", "reader", false, {
		litellmApiKey: "fixture-key",
	})

	// A missing question vector cannot rank documentation or issue embeddings.
	expect(context?.inspectionBlock).toMatch(/Issue 5[\s\S]*Issue 1/)
	expect(context?.docsBlock).toBe("")
	expect(queries.some((query) => query.text.includes('from "docs_chunks"'))).toBe(false)
	expect(embedIssues).not.toHaveBeenCalled()
})
