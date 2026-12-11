// Security's finding types grade its six subjects, no type belongs to two kinds, and Security stays switched off until
// its evaluation passes
import { expect, test } from "bun:test"
import { inspectionKinds, isInspectionEnabled } from "./enums"
import { FINDING_TYPE_SUBJECTS, INSPECTION_KIND_NAMES, INSPECTION_KINDS } from "./inspectionKinds"

test("each of Security's 26 finding types grades one of its six subjects, and every subject is graded", () => {
	// the types and the subjects
	const { findingTypes, subjects } = INSPECTION_KINDS.security
	expect(findingTypes).toHaveLength(26)
	expect(subjects).toEqual(["injection", "accessControl", "secrets", "inputHandling", "cryptography", "configuration"])

	// each type's subject is a Security subject, and each subject has a type
	const gradedSubjects = new Set(findingTypes.map((findingType) => FINDING_TYPE_SUBJECTS[findingType]))
	expect([...gradedSubjects].sort()).toEqual([...subjects].sort())
	expect(INSPECTION_KIND_NAMES.security).toBe("Security")
	expect(INSPECTION_KINDS.security.fixPromptCases.default.shape).toBe("testFirst")
})

test("no finding type belongs to two inspection kinds", () => {
	// count each type across every kind
	const kindCounts = new Map<string, number>()
	for (const inspectionKind of inspectionKinds) {
		for (const findingType of INSPECTION_KINDS[inspectionKind].findingTypes) {
			kindCounts.set(findingType, (kindCounts.get(findingType) ?? 0) + 1)
		}
	}
	expect([...kindCounts.values()].every((kindCount) => kindCount === 1)).toBe(true)
})

test("Security is switched on by default and switches off with its flag alone", () => {
	expect(isInspectionEnabled("security")).toBe(true)
	expect(isInspectionEnabled("security", true, false)).toBe(false)
	expect(isInspectionEnabled("performance", true, false)).toBe(true)
})
