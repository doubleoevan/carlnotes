// The closed list of rules that can refuse a report or an answer. A correction names only these rules and our own schema's
// fields, because a verifier's reason can hold private code or a value from the model.
import { MAX_FIX_SKETCH_LINES } from "@carlnotes/contracts/inspectionFindings"
import type { z } from "zod"

export const MAX_FINDING_RANGE_LINES = 200

// Tell the model what each rule needs, in as few words as possible.
const verificationRules = {
	// one field of the report schema
	missing: "Add this field.",
	tooLong: "Shorten this field to its limit.",
	wrongValue: "Give this field a value that the report schema allows.",
	// the type and the subject of a report
	unknownFindingType: "Use a findingType from the verdict rules.",
	unknownSubject: "Use a subject from the verdict rules.",
	wrongSubject: "Use the subject that owns the findingType.",
	// a cited location
	unknownFile: "Cite a file from the supplied evidence.",
	reversedRange: "Set endLine at or after startLine.",
	rangeTooLong: `Keep startLine to endLine within ${MAX_FINDING_RANGE_LINES} lines around the lead's line. Cite every other place as an additional site.`,
	focusOutsideRange: "Put focusLine between startLine and endLine.",
	rangePastFileEnd: "End the range at the last line of the file.",
	symbolRange: "Keep startLine and endLine inside the declaration of symbolName.",
	symbolOutsideRange: "Cite a range that contains symbolName.",
	emptyCitation: "Cite only nonempty lines.",
	// the evidence of a Performance report
	missingReleaseInstruction:
		"Report the instruction that replaces the worker as the location and cite the worker in supportingSites.",
	missingControlExplanation: "Explain in controlCheckExplanation which controls you checked and why they fail.",
	inactiveFocusLine: "Put focusLine on the call, registration or release instruction. Cite only nonempty lines.",
	// the evidence of a Quality report
	missingSecondCopy: "Cite both copies, the second one in relatedSites.",
	missingResponsibilities: "List at least two separate responsibilities.",
	citationOutsideModule: "Cite only lines in the module of filePath.",
	missingNamingEvidence: "Set namingEvidence to ordinary, brokenWrittenRule, contradiction or unexplained.",
	tooFewNamingExamples:
		"Cite more distinct lines in relatedSites. An ordinary group needs 3 lines in total and brokenWrittenRule needs 2.",
	// the evidence of a Security report
	unknownReachability: "Read the external entry point that reaches this code and set reachability.",
	unreadControl: "Read every control that could block the path and set isEveryControlRead.",
	missingPathSource: "Cite the untrusted source or the route first in pathSites.",
	missingCredentialValue: "Cite the lines that hold the credential's value. A placeholder is no finding.",
	secretInSymbolName: "Name the variable or the function in symbolName, never the value.",
	// an answer about a lead
	unseenCitation:
		"Cite only nonempty lines from the supplied source or readFile, never from a search result. Read the listed lines first, or leave them out.",
	leadLocation: "Match requiredReport and keep its line inside the range.",
	useReadTool: "Call readFile for those lines, then decide.",
	jsonArray: "Return only the JSON array, with no other text.",
	missingId: "Return one verdict for id 0.",
	duplicateId: "Return only one verdict for each id.",
	verdictFields: "Return only id and report, or only id, reason and lines with at least one path and line.",
	cutOffAnswer: "Return a shorter answer.",
	modelRefusal: "Return a report or a cited rejection.",
	unexpectedModel: "Decide from the lines that you were shown.",
} as const satisfies Record<string, string>

export type VerificationRule = keyof typeof verificationRules

// a failed rule with the field, the limit or the line that it concerns
export type FailedRule =
	| VerificationRule
	| { field: string; problem: "missing" | "wrongValue" }
	| { field: string; problem: "unseenCitation"; lines: number[] }
	| { field: string; problem: "tooLong"; limit: number; unit: "characters" | "items" | "lines" }
	| { problem: VerificationRule; focusLine: number }
	| { field: "symbolRange"; site: number; focusLine: number; allowedStartLine: number; allowedEndLine: number }

type RuleCorrection = { verificationFailure: FailedRule; explanation?: string }

/**
 * Returns what a correction tells the model: the last failed rule, what it needs and the rules that earlier answers
 * failed. The model no longer sees those answers. A rule that only an older checkpoint names has no explanation.
 */
export function toCorrection(
	failedRules: FailedRule[],
): Partial<RuleCorrection> & { earlierFailures?: RuleCorrection[] } {
	const [lastFailure, ...earlierFailures] = failedRules.toReversed().map((failedRule) => ({
		verificationFailure: failedRule,
		explanation: verificationRules[toVerificationRule(failedRule)],
	}))
	return { ...lastFailure, ...(earlierFailures.length ? { earlierFailures } : {}) }
}

/**
 * Returns a failed rule as one word to count it by, with the name of the schema field if it concerns one.
 */
export function toFailedRuleName(failedRule: FailedRule): string {
	const rule = toVerificationRule(failedRule)
	return typeof failedRule === "object" && "problem" in failedRule && "field" in failedRule
		? `${failedRule.field}_${rule}`
		: rule
}

/**
 * Returns the first field of a report that breaks its schema.
 */
export function toFailedField(schemaError: z.ZodError, report: unknown): FailedRule {
	const schemaIssue = schemaError.issues[0]
	if (!schemaIssue) {
		throw Error("Missing schema issue")
	}
	// Name only keys of our own schema. Leave out a list's position and every submitted value.
	const field = schemaIssue.path.filter((key) => typeof key === "string").join(".") || "report"
	const submittedValue = schemaIssue.path.reduce<unknown>((parent, key) => Object(parent)[key], report)
	if (submittedValue === undefined) {
		return { field, problem: "missing" }
	}
	// Give the exact limit of a text or a list that is too long.
	if (schemaIssue.code === "too_big" && (schemaIssue.origin === "string" || schemaIssue.origin === "array")) {
		const unit = schemaIssue.origin === "string" ? "characters" : "items"
		return { field, problem: "tooLong", limit: Number(schemaIssue.maximum), unit }
	}
	// The line limit of a sketch is the only check that the schema makes with its own code.
	return schemaIssue.code === "custom"
		? { field, problem: "tooLong", limit: MAX_FIX_SKETCH_LINES, unit: "lines" }
		: { field, problem: "wrongValue" }
}

function toVerificationRule(failedRule: FailedRule): VerificationRule {
	if (typeof failedRule === "string") {
		return failedRule
	}
	return "problem" in failedRule ? failedRule.problem : failedRule.field
}
