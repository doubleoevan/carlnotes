// the fix effort whose model lines a Fix Prompt shows: an issue's own or large if unjudged, and an export's from its
// hardest issue raised by its count of issues
import { expect, test } from "bun:test"
import type { InspectionFixEffort } from "@carlnotes/contracts/inspectionFindings"
import { toFixPromptExportFixEffort, toFixPromptFixEffort } from "./fixPromptFixEffort"

test("an issue shows its own fix effort's lines, and an unjudged issue the large lines", () => {
	expect(toFixPromptFixEffort("small")).toBe("small")
	expect(toFixPromptFixEffort("medium")).toBe("medium")
	expect(toFixPromptFixEffort(null)).toBe("large")
})

test("an export of a few issues shows its hardest issue's lines, and an unjudged issue counts as large", () => {
	expect(toFixPromptExportFixEffort([])).toBe("small")
	expect(toFixPromptExportFixEffort(["small", "small", "small"])).toBe("small")
	expect(toFixPromptExportFixEffort(["small", "medium"])).toBe("medium")
	expect(toFixPromptExportFixEffort(["small", null])).toBe("large")
})

test("an export of 4 or more issues shows at least the medium lines, and 10 or more the large lines", () => {
	// small issues raised by their count
	const toSmallIssues = (issueCount: number): InspectionFixEffort[] => Array(issueCount).fill("small")
	expect(toFixPromptExportFixEffort(toSmallIssues(4))).toBe("medium")
	expect(toFixPromptExportFixEffort(toSmallIssues(9))).toBe("medium")
	expect(toFixPromptExportFixEffort(toSmallIssues(10))).toBe("large")

	// a large issue keeps the large lines at any count
	expect(toFixPromptExportFixEffort([...toSmallIssues(4), "large"])).toBe("large")
})

test("a manifest review gets medium reasoning while a major migration keeps its effort", () => {
	// Apply the same rule to older declarations, including nested workspaces.
	const review = { findingType: "reviewPackageChange", filePath: "package.json" } as const
	expect(toFixPromptFixEffort("large", review)).toBe("medium")
	expect(toFixPromptFixEffort("large", { ...review, filePath: "apps/web/package.json" })).toBe("medium")
	expect(toFixPromptFixEffort("large", { ...review, filePath: "src/main.ts" })).toBe("large")
	expect(toFixPromptFixEffort("large", { ...review, findingType: "replacePackage" })).toBe("large")
})
