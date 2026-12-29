import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { isSecurityInspectionModelId, SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { SECURITY_INSPECTION_ALIASES } from "@carlnotes/models/inspectionModelAliases"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { loadSecurityConductBlock } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { toFreshInspectionFindingPass } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { toReport } from "@carlnotes/pipeline/inspections/inspectionFindingChangeTestFixtures"
import { prepareInspectionGuidance } from "@carlnotes/pipeline/inspections/inspectionGuidance"
import {
	type RecheckInspectionFindingsOptions,
	recheckInspectionFindings,
} from "@carlnotes/pipeline/inspections/recheckInspectionFindings"
import { toTestCheckpointStore } from "@carlnotes/pipeline/inspections/repositoryReaderTestFixtures"
import { sendSchemaLockedInspectionCall } from "@carlnotes/pipeline/inspections/schemaLockedInspectionCall"
import { z } from "zod"
import { assembleFixPrompt } from "../../apps/api/inspection/assembleFixPrompt"
import { assembleFixPromptExport } from "../../apps/api/inspection/assembleFixPromptExport"
import { evaluationSpend, recordEvalSpend } from "./inspectionEvalSpend"
import { requestedInspectionAlias } from "./inspectionModelCallReport"
import { proofFixtures, proofTestSource, proofVariants } from "./proofFixtures"
import { START_LIMIT_DOLLARS } from "./releaseLimit"

// Require the same persistent spend record for every fixture and grading request.
export async function runProofSuite(): Promise<number> {
	if (!Bun.env.INSPECTION_EVAL_LEDGER || Number(Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS) !== START_LIMIT_DOLLARS) {
		throw Error("Expected a shared $100 spend record")
	}
	const receipts = new Map<string, InspectionModelAttempt>()
	const results: Record<string, boolean> = {}
	const before = evaluationSpend().microdollars
	// Save only checks and charges, even after interruption.
	const save = async (): Promise<void> => {
		const spend = evaluationSpend()
		await Bun.write(
			"logs/proof-results.json",
			JSON.stringify(
				{ results, refused: spend.refused, cost: (spend.microdollars - before) / 1e6, calls: receipts.size },
				null,
				2,
			),
		)
	}
	// Retain every completed check even if a later reservation fails.
	try {
		await withInspectionCalls(
			"security-proof",
			"finder",
			async () => {
				for (const fixture of proofFixtures) {
					results[`${fixture.filePath}.weakened`] = false
					await evaluateProof(fixture, results)
					await save()
				}
				await evaluateExclusions(results)
			},
			async (attempt, pending) => {
				await recordEvalSpend({ ...attempt, readMode: "full" }, pending)
				receipts.set(attempt.id, attempt)
			},
			{ inspectionKind: "security", inspectionModel: SECURITY_INSPECTION_MODEL },
		)
	} finally {
		await save()
	}
	// Reject misrouting and unpriced retries.
	const calls = [...receipts.values()]
	results.routes =
		calls.length > 0 &&
		calls.every(
			(call) =>
				SECURITY_INSPECTION_ALIASES.includes(requestedInspectionAlias(call, calls)) &&
				!!call.modelId &&
				isSecurityInspectionModelId(call.modelId) &&
				call.costDollars !== null,
		)
	await save()
	return !evaluationSpend().refused && Object.values(results).every(Boolean) ? 0 : 1
}

function caseLine(row: { outcome: string; inputClass: string; expectedResult: string }): string {
	const action = row.outcome === "refuse" ? "Refuse" : "Keep"
	return `${action}: ${row.inputClass} Expected: ${row.expectedResult}`
}

async function evaluateProof(fixture: (typeof proofFixtures)[number], results: Record<string, boolean>): Promise<void> {
	const { filePath, symbolName, source, testPath } = fixture
	const weak = source.replace("VALUE", fixture.weak)
	const checkpointStore = await toTestCheckpointStore({ pass: toFreshInspectionFindingPass(100) })
	// Require an initialized allowance before paying.
	const checkpoint = await checkpointStore.read()
	if (!checkpoint) {
		throw Error("Missing fixture checkpoint")
	}
	// Run production guidance with a planted policy, independent of discovery.
	const report = toReport({
		findingType: "missingAuthorization",
		subject: "accessControl",
		filePath,
		symbolName,
		startLine: 1,
		endLine: weak.split("\n").length,
		mechanism: "Readers can edit documents because the role check always permits editing.",
		fix: "Restrict edits to editors.",
	})
	checkpoint.pass.findings.push(report)
	await checkpointStore.write(checkpoint, 0)
	const options: RecheckInspectionFindingsOptions = {
		inspectionKind: "security",
		repository: { githubRepositoryId: 1, visibility: "public" },
		reservedCents: 52500,
		checkpointStore,
		snapshotFiles: new Map([[filePath, weak]]),
		treeEntries: [{ path: filePath, size: weak.length }],
		storedFindings: [],
	}
	await prepareInspectionGuidance(options)
	const prepared = (await checkpointStore.read())?.pass.findings[0]
	const behavior = prepared?.securityProof?.behavior
	results[`${filePath}.guidance`] = !!behavior
	if (!behavior || !prepared) {
		return
	}
	// Grade independently, without persisting the prose in a score file.
	const template = await Bun.file("packages/models/prompts/grade-security-proof.md").text()
	const evidence = JSON.stringify({ weak, expectedBehavior: behavior.expectedBehavior })
	const prompt = writePrompt(
		template,
		{ evidence },
		{ securityConductBlock: await loadSecurityConductBlock("security") },
	)
	const grade = await sendSchemaLockedInspectionCall({
		inspectionKind: "security",
		prompt,
		outputSchema: z.strictObject({ safe: z.boolean(), grounded: z.boolean(), distinguishesRoles: z.boolean() }),
	})
	results[`${filePath}.grade`] = !!grade.output && Object.values(grade.output).every(Boolean)
	// Check every rendering against the stored revision.
	const finding = {
		...prepared,
		...behavior,
		title: null,
		permalink: "https://example.invalid/file",
		lastSeenCommitSha: "abcd",
	}
	const input = { finding, fixSketch: null, fixGuidance: prepared.fixGuidance, shape: "testFirst" as const }
	const texts = [
		...assembleFixPrompt(input).map((format) => format.text),
		assembleFixPromptExport({ findings: [input], shape: "testFirst", hasSharedInspectionFindings: false }),
	]
	const { sentence, cases } = behavior.expectedBehavior
	results[`${filePath}.assembly`] = texts.every(
		(text) =>
			text.includes(sentence) && text.includes("Test form") && cases.every((row) => text.includes(caseLine(row))),
	)
	// Compare real absent decisions for each independent test variant.
	const fixed = source.replace("VALUE", fixture.fixed)
	for (const { variant, test, expected } of proofVariants(fixture, sentence)) {
		// Use the same fixed implementation for every test variant.
		const snapshotFiles = new Map<string, string>([[filePath, fixed]])
		if (test) {
			snapshotFiles.set(testPath, test)
		}
		// Start a fresh recheck for each independent version.
		const treeEntries = [...snapshotFiles].map(([path, content]) => ({ path, size: content.length }))
		const stored = { ...prepared, id: filePath, status: "open" as const }
		const checks = await recheckInspectionFindings({
			...options,
			checkpointStore: await toTestCheckpointStore({ pass: toFreshInspectionFindingPass(100) }),
			storedFindings: [stored],
			treeEntries,
			snapshotFiles,
		})
		const judgment = checks[filePath]
		const result = judgment?.securityProof?.behavior?.proofTest
		console.log(
			filePath,
			variant,
			judgment?.mechanismStatus,
			result?.coverage,
			cases.map((row) => row.outcome),
			test.includes(sentence),
		)
		// Identify the intentionally absent positive class.
		const missing = cases.flatMap((row, index) => (row.outcome === "keep" ? [index] : []))
		// Distinguish vacuous checks from absent files even though neither earns credit.
		results[`${filePath}.${variant}`] =
			judgment?.mechanismStatus === "absent" &&
			result?.coverage === expected &&
			(result?.coverage !== "some" || JSON.stringify(result.missingCaseIndexes) === JSON.stringify(missing))
		if (variant === "all" && result?.coverage === "all") {
			const later = await toTestCheckpointStore({ pass: toFreshInspectionFindingPass(100) })
			// A new commit always has its own immutable snapshot and redaction cache.
			const laterFiles = new Map(snapshotFiles).set(testPath, proofTestSource(fixture, sentence, "weak"))
			await prepareInspectionGuidance({
				...options,
				checkpointStore: later,
				storedFindings: [{ ...stored, status: "fixed", securityProof: judgment?.securityProof }],
				treeEntries,
				snapshotFiles: laterFiles,
			})
			results[`${filePath}.weakened`] =
				(await later.read())?.securityProofUpdates?.[filePath]?.behavior?.proofTest?.coverage === "none"
		}
	}
}

// Confirm that even a suggested expectation cannot override the eligibility policy.
async function evaluateExclusions(results: Record<string, boolean>): Promise<void> {
	const controls = ["hardcodedSecret", "weakPasswordHashing", "insecureRandomness", "brokenCryptography"] as const
	for (const findingType of controls) {
		const pass = toFreshInspectionFindingPass(100)
		const filePath = "control.ts"
		const source = "export function loadSetting() { return 'placeholder' }"
		// Use only inert placeholders in the excluded controls.
		pass.findings.push(
			toReport({
				findingType,
				filePath,
				symbolName: "loadSetting",
				startLine: 1,
				endLine: 1,
				mechanism: "A demonstration setting is a placeholder.",
				fix: "Keep demonstration settings separate.",
			}),
		)
		const checkpointStore = await toTestCheckpointStore({ pass })
		await prepareInspectionGuidance({
			inspectionKind: "security",
			repository: { githubRepositoryId: 1, visibility: "public" },
			reservedCents: 52500,
			checkpointStore,
			snapshotFiles: new Map([[filePath, source]]),
			treeEntries: [{ path: filePath, size: source.length }],
			storedFindings: [],
		})
		const checkpoint = await checkpointStore.read()
		results[findingType] =
			!!checkpoint &&
			!!checkpoint.guidanceDollars &&
			!checkpoint.pass.findings.some((row) => row.securityProof?.behavior)
	}
}
