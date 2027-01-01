// the stored file lists of lead decisions. each file is stored once, and every decision comes back with its files
import { expect, test } from "bun:test"
import { canCarryDecision } from "./dueInspectionLeads"
import type { InspectionLeadDecision, LeadDecisions } from "./inspectionLeads"
import { packLeadDecisions, unpackLeadDecisions } from "./leadDecisionFiles"

function toContentHash(text: string): string {
	return new Bun.CryptoHasher("sha256").update(text).digest("hex")
}

// the rule files that every Code Quality decision depends on
const RULE_FILE_COUNT = 246
const RULE_FILE_PATHS = Array.from({ length: RULE_FILE_COUNT }, (_, i) => `.agents/skills/rules/references/rule${i}.md`)

// reject a lead after a check of these files, with a list object of its own
function toLeadDecision(filePaths: string[], fields: Partial<InspectionLeadDecision> = {}): InspectionLeadDecision {
	return {
		outcome: "rejected",
		reason: "The list has a fixed size",
		evidence: {
			hashes: Object.fromEntries(filePaths.map((filePath) => [filePath, toContentHash(filePath)])),
			queries: [],
			seen: [],
		},
		...fields,
	}
}

// store the decisions as JSON and read them again
function storeAndRestore(leadDecisions: LeadDecisions): {
	storedFindingPassText: string
	restoredLeadDecisions?: LeadDecisions
} {
	const storedFindingPassText = JSON.stringify(packLeadDecisions({ leadDecisions }))
	return {
		storedFindingPassText,
		restoredLeadDecisions: unpackLeadDecisions(JSON.parse(storedFindingPassText)).leadDecisions,
	}
}

test("a thousand decisions over the same rule files store each file once and come back unchanged", () => {
	// check every rule file and one file of its own in each decision
	const leadDecisions = Object.fromEntries(
		Array.from({ length: 1000 }, (_, i) => [`lead${i}`, toLeadDecision([`src/orders${i}.ts`, ...RULE_FILE_PATHS])]),
	)
	const { storedFindingPassText, restoredLeadDecisions } = storeAndRestore(leadDecisions)
	expect(restoredLeadDecisions).toEqual(leadDecisions)

	// expect one entry for each file, and less than a fiftieth of the size
	expect(JSON.parse(storedFindingPassText).leadDecisionFiles.files).toHaveLength(RULE_FILE_COUNT + 1000)
	expect(storedFindingPassText.length * 50).toBeLessThan(JSON.stringify({ leadDecisions }).length)
})

test("packing leaves the decisions in memory as they are", () => {
	const leadDecisions = { lead: toLeadDecision(RULE_FILE_PATHS) }
	const leadDecisionsBeforePacking = structuredClone(leadDecisions)
	packLeadDecisions({ leadDecisions })
	expect(leadDecisions).toEqual(leadDecisionsBeforePacking)
})

test("two decisions that saw different contents of a file keep their own hash", () => {
	const laterLeadDecision = toLeadDecision(["src/orders.ts"])
	laterLeadDecision.evidence.hashes["src/orders.ts"] = toContentHash("changed")
	const leadDecisions = { earlierLead: toLeadDecision(["src/orders.ts"]), laterLead: laterLeadDecision }
	expect(storeAndRestore(leadDecisions).restoredLeadDecisions).toEqual(leadDecisions)
})

test("a decision that an earlier version saved with its own files joins the packed ones", () => {
	// add two decisions to a stored pass, as a worker of an earlier version does: one with files and one without
	const packedFindingPass = packLeadDecisions({ leadDecisions: { packedLead: toLeadDecision(RULE_FILE_PATHS) } })
	const addedLeadDecisions = {
		addedLead: toLeadDecision(["src/orders.ts", ...RULE_FILE_PATHS]),
		unresolvedLead: toLeadDecision([], { outcome: "unresolved", reason: undefined }),
	}
	const storedFindingPass = {
		...packedFindingPass,
		leadDecisions: { ...packedFindingPass.leadDecisions, ...addedLeadDecisions },
	}
	const leadDecisions = { packedLead: toLeadDecision(RULE_FILE_PATHS), ...addedLeadDecisions }
	expect(unpackLeadDecisions(storedFindingPass)).toEqual({ leadDecisions })
})

test("a decision whose file list is missing keeps its outcome, and the next Inspection asks again", () => {
	const { leadDecisions } = packLeadDecisions({ leadDecisions: { lead: toLeadDecision(["src/orders.ts"]) } })
	const restoredLeadDecision = unpackLeadDecisions({ leadDecisions }).leadDecisions?.lead
	expect(restoredLeadDecision?.outcome).toBe("rejected")
	expect(restoredLeadDecision && canCarryDecision(restoredLeadDecision, new Map(), new Map())).toBe(false)
})
