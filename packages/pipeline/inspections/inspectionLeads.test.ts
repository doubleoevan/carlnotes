import { expect, test } from "bun:test"
import { toInspectionCoverageGroups } from "@carlnotes/contracts/inspectionReportCards"
import type { InspectionFileNote } from "./inspectionFileNotes"
import {
	canCarryDecision,
	groupLeads,
	groupLeadsByFile,
	hasEnoughLeadDecisions,
	type LeadDecisions,
	type LocatedLead,
	measureStoredFindingRecall,
} from "./inspectionLeads"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"

const lead: LocatedLead = {
	kind: "performance",
	subject: "databaseQueries",
	findingType: "nPlusOneQuery",
	line: 1,
	reason: "One request per row",
	symbol: "list",
	strength: "strong",
	path: "a.ts",
	priority: 1,
	id: "a",
}
const fact = { line: 1, purpose: "List orders", operations: [], packages: [], flows: [] }
const note: InspectionFileNote = { facts: [fact], leads: [lead] }

test("retry an unresolved group first, tolerate one of twenty, never tolerate unstarted work", () => {
	const due = Array.from({ length: 20 }, (_, index) => ({ ...lead, id: String(index), symbol: String(index) }))
	const evidence = { hashes: { "a.ts": "a" }, queries: [], seen: [] }
	const decisions: LeadDecisions = Object.fromEntries(due.map((item) => [item.id, { outcome: "accepted", evidence }]))
	decisions["9"] = { outcome: "unresolved", evidence }
	expect(hasEnoughLeadDecisions(due, decisions)).toBe(true)
	expect(hasEnoughLeadDecisions(due.slice(0, 19), decisions)).toBe(false)
	// Preserve the gap note without removing the grade.
	expect(
		toInspectionCoverageGroups([{ reason: "subject" }], { unresolvedLeads: 1 } as Parameters<
			typeof toInspectionCoverageGroups
		>[1])[0]?.items,
	).toEqual(["1 lead due for another check"])
	const groups = groupLeads([...due, { ...lead, symbol: "9", id: "sibling", strength: "weak" }], decisions)
	expect(groups[0]?.map((item) => item.id)).toEqual(["9", "sibling"])
	delete decisions["0"]
	expect(hasEnoughLeadDecisions(due, decisions)).toBe(false)
})

test("carry a rejection only while every consulted helper and negative search is unchanged", () => {
	const files = new Map([
		["a.ts", "orders"],
		["helper.ts", "return 0"],
	])
	const hashes = new Map([
		["a.ts", "a"],
		["helper.ts", "b"],
	])
	const evidence = { hashes: Object.fromEntries(hashes), queries: [], seen: [] }
	const decision = { outcome: "rejected" as const, reason: "Already bounded", evidence }
	expect(canCarryDecision(decision, files, hashes)).toBe(true)
	// Replay negative evidence and refuse a changed or missing dependency.
	const query = { name: "searchText", input: { text: "new" }, digest: "stale" }
	expect(canCarryDecision({ ...decision, evidence: { ...evidence, queries: [query] } }, files, hashes)).toBe(false)
	hashes.set("helper.ts", "edited")
	expect(canCarryDecision(decision, files, hashes)).toBe(false)
	hashes.delete("helper.ts")
	expect(canCarryDecision(decision, files, hashes)).toBe(false)
})

test("deduplicate open issue recall, excluding changed paths and distinguishing unavailable notes", () => {
	const row = {
		filePath: "a.ts",
		status: "open",
		symbolName: "list",
		findingType: lead.findingType,
		fingerprint: "hit",
	} as RecheckableInspectionFinding
	const rows = [
		row,
		row,
		{ ...row, filePath: "b.ts", fingerprint: "miss" },
		{ ...row, filePath: "c.ts", fingerprint: "unknown" },
		{ ...row, filePath: "d.ts", fingerprint: "changed" },
	]
	const notes = new Map([
		["a.ts", note],
		["b.ts", { facts: [], leads: [] }],
	])
	expect(measureStoredFindingRecall(rows, notes, new Set(["a.ts", "b.ts", "c.ts"]), "performance")).toEqual({
		matchedOpenIssues: 1,
		missedOpenIssues: 1,
		unknownOpenIssues: 1,
	})
})

test("pack functions of one file into a single call and preserve every weak overflow site", () => {
	const due = Array.from({ length: 35 }, (_, index) => ({
		...lead,
		id: String(index),
		symbol: String(index),
		strength: "weak" as const,
	}))
	const groups = groupLeadsByFile([...due, { ...lead, id: "urgent", path: "b.ts" }], {})
	expect(groups[0]?.map((item) => item.id)).toEqual(["urgent"])
	expect(groups.map((group) => group.length)).toEqual([1, 16, 16, 3])
	expect(new Set(groups.flat().map((item) => item.id)).size).toBe(36)
})
