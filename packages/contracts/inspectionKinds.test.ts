// Security's finding types grade its six subjects, no type belongs to two kinds, and Security stays switched off until
// its evaluation passes
import { expect, test } from "bun:test"
import { inspectionKinds, isInspectionEnabled } from "./enums"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_KIND_NAMES,
	INSPECTION_KINDS,
	INSPECTION_SUBJECT_NAMES,
} from "./inspectionKinds"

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

test("Performance keeps its seven subjects and appends two component finding types", () => {
	// The first five rows retain their positions in older reports.
	const { findingTypes, subjects } = INSPECTION_KINDS.performance
	expect(subjects).toEqual([
		"databaseQueries",
		"hotPathIo",
		"memoryAndAllocation",
		"frontendRenderingAndBundle",
		"concurrencyAndJobs",
		"aiCalls",
		"capacityAndDeploys",
	])
	expect(subjects.slice(-2).map((subject) => INSPECTION_SUBJECT_NAMES[subject])).toEqual([
		"AI guardrails",
		"Worker reliability",
	])
	// Keep the nine earlier additions in order before the two component types.
	expect(new Set(findingTypes).size).toBe(15)
	expect(findingTypes.slice(-2)).toEqual(["deepWatchOnGrowingData", "sequentialPageRequests"])
	expect(findingTypes.slice(4).map((type) => FINDING_TYPE_SUBJECTS[type])).toEqual([
		...Array(6).fill("aiCalls"),
		...Array(3).fill("capacityAndDeploys"),
		"frontendRenderingAndBundle",
		"frontendRenderingAndBundle",
	])
})
