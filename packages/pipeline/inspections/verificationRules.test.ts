import { expect, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { toFindingReportSchema } from "./inspectionFindingReports"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { toTestSourceRead, toTestSourceReaderFile } from "./sourceReadTestFixtures"
import { toCorrection, toFailedRuleName } from "./verificationRules"
import { verifyInspectionFinding } from "./verifyInspectionFinding"

// a text that every path, name, line and explanation has, and no rule
const PRIVATE_TEXT = "privateText"
const SOURCE_PATH = `src/${PRIVATE_TEXT}.ts`
const WORKER_PATH = `src/${PRIVATE_TEXT}Worker.ts`
const OTHER_MODULE_PATH = `${PRIVATE_TEXT}/index.ts`
const SECRET_VALUE = `sk_live_${PRIVATE_TEXT}4eC39HqLyjWDarjtT1zdp7dc`
const EMPTY_LINE = 11
// a file of 300 lines with one empty line, a worker, a file of another module and a credential
const SNAPSHOT_FILES = new Map([
	[SOURCE_PATH, Array.from({ length: 300 }, (_, i) => (i + 1 === EMPTY_LINE ? "" : toSourceLine(i + 1))).join("\n")],
	[WORKER_PATH, `export const ${PRIVATE_TEXT} = new Worker("${PRIVATE_TEXT}", deliver)`],
	[OTHER_MODULE_PATH, toSourceLine(1)],
	["src/key.ts", `export const client = connect("${SECRET_VALUE}")`],
])

type Report = Record<string, unknown>
// the fields that a report of every kind has
const SHARED_REPORT_FIELDS = {
	filePath: SOURCE_PATH,
	symbolName: `${PRIVATE_TEXT}5`,
	startLine: 5,
	endLine: 9,
	focusLine: 5,
	mechanism: PRIVATE_TEXT,
	fix: PRIVATE_TEXT,
	fixSketch: PRIVATE_TEXT,
	impact: "high",
	severity: "high",
	isOnHotPath: true,
	fixEffort: "small",
}
// one report of each kind that no rule refuses
const VERIFIED_REPORTS: Record<InspectionKind, Report> = {
	upgrades: { ...SHARED_REPORT_FIELDS, findingType: "adoptPackageFeature", subject: "stackHealth" },
	performance: {
		...SHARED_REPORT_FIELDS,
		findingType: "modelCallWithoutDeadline",
		subject: "aiCalls",
		controlCheckExplanation: PRIVATE_TEXT,
		supportingSites: [
			{ ...SHARED_REPORT_FIELDS, symbolName: `${PRIVATE_TEXT}20`, startLine: 20, endLine: 20, focusLine: 20 },
		],
	},
	quality: {
		...SHARED_REPORT_FIELDS,
		findingType: "duplicateLogic",
		subject: "duplication",
		relatedSites: [{ path: SOURCE_PATH, line: 20 }],
		responsibilities: [`${PRIVATE_TEXT} one`, `${PRIVATE_TEXT} two`],
	},
	security: {
		...SHARED_REPORT_FIELDS,
		findingType: "queryInjection",
		subject: "injection",
		pathSites: [{ path: SOURCE_PATH, line: 20 }],
		controlSites: [{ path: SOURCE_PATH, line: 21 }],
		reachability: "public",
		isEveryControlRead: true,
	},
}
const INSPECTION_KINDS = Object.keys(VERIFIED_REPORTS) as InspectionKind[]
const NAMING_REPORT_FIELDS = {
	findingType: "moduleNamingAndComments",
	subject: "namingAndComments",
	namingEvidence: "ordinary",
}
const WORKER_LOCATION = { filePath: WORKER_PATH, symbolName: PRIVATE_TEXT, startLine: 1, endLine: 1, focusLine: 1 }

// each rule that a verifier can fail, with the kind and the fields of a report that fails it
const REFUSED_REPORTS: [rule: string, inspectionKind: InspectionKind, fields: Report][] = [
	["fix_missing", "upgrades", { fix: undefined }],
	["mechanism_tooLong", "quality", { mechanism: PRIVATE_TEXT.repeat(30) }],
	["fixSketch_tooLong", "performance", { fixSketch: `${PRIVATE_TEXT}\n`.repeat(16) }],
	["severity_wrongValue", "security", { severity: PRIVATE_TEXT }],
	["relatedSites.path_missing", "quality", { relatedSites: [{ [PRIVATE_TEXT]: PRIVATE_TEXT, line: 1 }] }],
	["unknownFindingType", "upgrades", { findingType: PRIVATE_TEXT }],
	["unknownSubject", "performance", { subject: PRIVATE_TEXT }],
	["wrongSubject", "performance", { subject: "databaseQueries" }],
	["wrongSubject", "quality", { subject: "structure" }],
	["wrongSubject", "security", { subject: "secrets" }],
	["unknownFile", "upgrades", { filePath: `${PRIVATE_TEXT}.ts` }],
	["reversedRange", "quality", { endLine: 4 }],
	["rangeTooLong", "security", { endLine: 205 }],
	["focusOutsideRange", "performance", { focusLine: 100 }],
	["rangePastFileEnd", "quality", { symbolName: "<module>", startLine: 299, focusLine: 300, endLine: 301 }],
	["symbolOutsideRange", "upgrades", { symbolName: `${PRIVATE_TEXT}Missing` }],
	["emptyCitation", "quality", { relatedSites: [{ path: SOURCE_PATH, line: EMPTY_LINE }] }],
	["emptyCitation", "security", { controlSites: [{ path: SOURCE_PATH, line: EMPTY_LINE }] }],
	["missingReleaseInstruction", "performance", { ...WORKER_LOCATION, ...toFindingType("deployInterruptsLongWork") }],
	["missingControlExplanation", "performance", { controlCheckExplanation: undefined }],
	["inactiveFocusLine", "performance", { endLine: 15, focusLine: EMPTY_LINE }],
	["missingSecondCopy", "quality", { relatedSites: [] }],
	[
		"missingResponsibilities",
		"quality",
		{ ...toFindingType("mixedResponsibilities"), responsibilities: [PRIVATE_TEXT] },
	],
	[
		"citationOutsideModule",
		"quality",
		{ ...NAMING_REPORT_FIELDS, relatedSites: [{ path: OTHER_MODULE_PATH, line: 1 }] },
	],
	["missingNamingEvidence", "quality", { ...NAMING_REPORT_FIELDS, namingEvidence: undefined }],
	["tooFewNamingExamples", "quality", NAMING_REPORT_FIELDS],
	["unknownReachability", "security", { reachability: "unknown" }],
	["unreadControl", "security", { isEveryControlRead: false }],
	["missingPathSource", "security", { pathSites: [] }],
	["missingCredentialValue", "security", toFindingType("hardcodedSecret")],
	["secretInSymbolName", "security", { ...toKeyLocation(), ...toFindingType("hardcodedSecret") }],
]

test("each refusal of a verifier names its rule, and the correction explains it without a private text", () => {
	// Start from a report of every kind that no rule refuses.
	for (const inspectionKind of INSPECTION_KINDS) {
		expect(verifyReport(inspectionKind, {})).toMatchObject({ status: "verified" })
	}
	for (const [rule, inspectionKind, fields] of REFUSED_REPORTS) {
		expect([rule, ...toRefusal(inspectionKind, fields)]).toEqual([rule, rule, expect.any(String)])
	}
})

test("a location outside its declaration names the rule and no symbol", () => {
	const symbol = { name: `${PRIVATE_TEXT}5`, kind: "function" as const, line: 5, endLine: 6, exported: true }
	const { map } = toTestSourceRead({ files: [toTestSourceReaderFile(SOURCE_PATH, { symbols: [symbol] })] })
	const mapFilesByPath = new Map(map.files.map((file) => [file.path, file]))
	expect(toRefusal("quality", {}, mapFilesByPath)[0]).toBe("symbolRange")
	// Tell several locations of one report apart by their focus line alone.
	const refusal = verifyReport("performance", {}, mapFilesByPath)
	expect(refusal).toMatchObject({ failedRule: { problem: "symbolRange", focusLine: 5 } })
})

test("no value, list or key in any field reaches a correction", () => {
	const values = [
		undefined,
		null,
		-1,
		PRIVATE_TEXT,
		`${PRIVATE_TEXT}\n`.repeat(200),
		[PRIVATE_TEXT],
		{ [PRIVATE_TEXT]: PRIVATE_TEXT },
		[{ [PRIVATE_TEXT]: PRIVATE_TEXT }],
		Array(600).fill({ ...SHARED_REPORT_FIELDS, path: SOURCE_PATH, line: 1 }),
	]
	// Put each value in each field that the kind's schema has.
	let refusalCount = 0
	for (const inspectionKind of INSPECTION_KINDS) {
		for (const field of Object.keys(toFindingReportSchema(inspectionKind).shape)) {
			for (const value of values) {
				// Check the correction of every refused report.
				const verification = verifyReport(inspectionKind, { [field]: value })
				if (verification.status === "refused") {
					refusalCount++
					expect(JSON.stringify(toCorrection([verification.failedRule]))).not.toContain(PRIVATE_TEXT)
				}
			}
		}
	}
	// Prove that the values were refused at all.
	expect(refusalCount).toBeGreaterThan(400)
})

function toSourceLine(line: number): string {
	return `export const ${PRIVATE_TEXT}${line} = items.map(load${PRIVATE_TEXT})`
}

function toFindingType(findingType: string): Report {
	const subjects: Record<string, string> = {
		deployInterruptsLongWork: "capacityAndDeploys",
		mixedResponsibilities: "structure",
		hardcodedSecret: "secrets",
	}
	return { findingType, subject: subjects[findingType] }
}

function toKeyLocation(): Report {
	return { filePath: "src/key.ts", symbolName: SECRET_VALUE, startLine: 1, endLine: 1, focusLine: 1 }
}

function verifyReport(
	inspectionKind: InspectionKind,
	fields: Report,
	mapFilesByPath?: Map<string, InspectionRepositoryMapFile>,
): ReturnType<typeof verifyInspectionFinding> {
	const report = { ...VERIFIED_REPORTS[inspectionKind], ...fields }
	return verifyInspectionFinding({ inspectionKind, report, snapshotFiles: SNAPSHOT_FILES, mapFilesByPath })
}

// Return the failed rule's name and its explanation, and check that neither holds the private text.
function toRefusal(...[inspectionKind, fields, mapFilesByPath]: Parameters<typeof verifyReport>): unknown[] {
	const verification = verifyReport(inspectionKind, fields, mapFilesByPath)
	if (verification.status === "verified") {
		return ["verified"]
	}
	// Check the whole message that the model receives.
	const correction = toCorrection([verification.failedRule])
	expect(JSON.stringify(correction)).not.toContain(PRIVATE_TEXT)
	return [toFailedRuleName(verification.failedRule), correction.explanation]
}
