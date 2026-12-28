import { z } from "zod"

// Keep the model schema structural. Validate semantics before storing a revision.
export const expectedBehavior = z.strictObject({
	sentence: z.string(),
	cases: z.array(
		z.strictObject({ inputClass: z.string(), outcome: z.enum(["refuse", "keep"]), expectedResult: z.string() }),
	),
})
const proofTest = z.discriminatedUnion("coverage", [
	z.object({ coverage: z.literal("all") }),
	z.object({ coverage: z.literal("some"), missingCaseIndexes: z.array(z.number().int().min(0).max(5)).min(1).max(5) }),
	z.object({ coverage: z.literal("none") }),
])

// Leave earlier responses and findings outside Security unchanged.
const testForm = z.enum(["propertyBased", "testCases"])
export const securityProofFields = {
	expectedBehavior: expectedBehavior.optional(),
	testForm: testForm.optional(),
	proofTest: proofTest.optional(),
}
export type ExpectedBehavior = z.infer<typeof expectedBehavior>
export type TestForm = z.infer<typeof testForm>
export type ProofTest = z.infer<typeof proofTest>

// Bind a credited assertion to the test actually cited, including tests found via imports.
export type CreditedTest = {
	path: string
	label: string
	labelOffset: number
	digest: string
	startLine: number
	endLine: number
	caseIndexes: number[]
	pending?: boolean
}

// Keep attempt metadata private even if no usable expectation was returned.
export type SecurityProof = {
	digest: string
	promptVersion: number
	behavior?: {
		expectedBehavior: ExpectedBehavior
		testForm: TestForm
		proofTest?: ProofTest
		creditedTests?: CreditedTest[]
	}
}
