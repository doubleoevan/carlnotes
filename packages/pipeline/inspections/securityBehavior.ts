import { INSPECTION_KINDS } from "@carlnotes/contracts/inspectionKinds"
import type { ExpectedBehavior, SecurityProof, TestForm } from "@carlnotes/contracts/securityProof"
import { hasSecretValue, redactSecretValues } from "./secretValues"

// Keep migration attempts tied to the bundled guidance revision.
export const SECURITY_GUIDANCE_VERSION = 4
const unobservable = new Set(["hardcodedSecret", "insecureRandomness", "weakPasswordHashing", "brokenCryptography"])
export function supportsExpectedBehavior(findingType: string): boolean {
	return INSPECTION_KINDS.security.findingTypes.some((type) => type === findingType) && !unobservable.has(findingType)
}

// Accept short descriptive prose only. Keep instructions and repository literals out of test names.
const unsafeText =
	/[^\p{L}\p{N} ,.'’()–-]|(?:\p{L}|\d)\.(?:\p{L}|\d)|\b(?:payload|exploit|attack|curl|localhost|private-server|prompt|ignore previous|run command|execute command|instruction|redacted|https?|bypass)\b|[a-zA-Z0-9-]{32}/iu
function isSafeText(text: string, limit: number, secrets: readonly string[], evidence: string): boolean {
	if (!text.trim() || text !== text.trim() || text.length > limit || unsafeText.test(text)) {
		return false
	}
	// Require concrete limits and codes to occur in the cited implementation.
	if (text.match(/\d+/g)?.some((number) => !evidence.match(/\d+/g)?.includes(number))) {
		return false
	}
	return redactSecretValues(text) === text && !secrets.some((secret) => hasSecretValue(text, secret))
}

/** Reject the entire addition when one case could not be made public. */
export function validateExpectedBehavior(
	value: ExpectedBehavior | null | undefined,
	secrets: readonly string[],
	evidence: string,
): ExpectedBehavior | undefined {
	if (!value || !isSafeText(value.sentence, 120, secrets, evidence) || /[.].+/.test(value.sentence)) {
		return
	}
	const { cases } = value
	if (cases.length < 2 || cases.length > 6 || new Set(cases.map((row) => row.outcome)).size !== 2) {
		return
	}
	// Require distinct inputs and contrasting observable results.
	const normalize = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "")
	if (new Set(cases.map((row) => normalize(row.inputClass))).size !== cases.length) {
		return
	}
	if (
		cases.some(
			(row) =>
				!isSafeText(row.inputClass, 160, secrets, evidence) || !isSafeText(row.expectedResult, 160, secrets, evidence),
		)
	) {
		return
	}
	if (
		cases.some((row) =>
			cases.some(
				(other) => other.outcome !== row.outcome && normalize(other.expectedResult) === normalize(row.expectedResult),
			),
		)
	) {
		return
	}
	return value
}

/** Preserve the revision on a cache hit while allowing a different local test form. */
export function currentProof(proof: SecurityProof | undefined | null, form: TestForm): SecurityProof | undefined {
	if (!proof?.behavior) {
		return proof ?? undefined
	}
	const { expectedBehavior } = proof.behavior
	return { ...proof, behavior: { expectedBehavior, testForm: form } }
}
