import type { ExpectedBehavior } from "@carlnotes/contracts/securityProof"
import { assessProof, proofWindow } from "./securityProofTests"

export const expectedBehavior: ExpectedBehavior = {
	sentence: "Only editors can save",
	cases: [
		{ inputClass: "Readers", outcome: "refuse", expectedResult: "Save is refused" },
		{ inputClass: "Editors", outcome: "keep", expectedResult: "Change is saved" },
	],
}
export const behavior = { expectedBehavior, testForm: "testCases" as const }
export const source = "test('roles',()=>{\n  expect(save(reader)).toBe(false)\n  expect(save(editor)).toBe(true)\n})"
export const path = "orders.test.ts"
export const candidate = proofWindow(path, source, 1)
export const rows = [0, 1].map((caseIndex) => ({
	caseIndex,
	asserted: true,
	candidateIndex: 0,
	label: "roles",
	startLine: 1,
	endLine: 4,
	assertionLine: caseIndex + 2,
}))
export const credited = assessProof(behavior, [candidate], rows)
