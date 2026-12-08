import { expect, test } from "bun:test"
import { guidanceEvidence } from "./inspectionGuidance"

test("refresh guidance for changed implementations and reuse it for unrelated edits", () => {
	const caller = 'import {load} from "./load"\nexport function list(){return load()}\nexport function other(){return 1}'
	const finding = { filePath: "entry.ts", symbolName: "list", startLine: 2, endLine: 2 }
	const evidence = (source: string, helper: string) =>
		guidanceEvidence(
			new Map([
				["entry.ts", source],
				["load.ts", helper],
			]),
			finding,
		)
	const original = evidence(caller, "export function load(){return 2}")
	expect(original.dependencies).toHaveLength(1)
	expect(evidence(caller, "export function load(){return 3}").digest).not.toBe(original.digest)
	expect(evidence(caller.replace("return 1", "return 0"), "export function load(){return 2}").digest).toBe(
		original.digest,
	)
})
