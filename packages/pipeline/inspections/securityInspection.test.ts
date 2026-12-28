// the Security inspection: verification's limits, refusals, hot path and affected sites, the redaction of a key in
// every stored text and in guidance, the isolated candidate pre-pass with its sinks and its secret text pass, and the
// Security prompts the builders choose
import { afterEach, expect, mock, test } from "bun:test"
import { existsSync } from "node:fs"
import { toUntrustedFences } from "@carlnotes/models/prompts/untrustedFenceTestFixtures"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { buildInspectionFindingsPrompt } from "./inspectionFindingPrompts"
import { prepareInspectionGuidance } from "./inspectionGuidance"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { buildInspectionFindingRecheckPrompt } from "./inspectionRecheckModel"
import { PRIVATE_REPOSITORY, readTestModelFiles } from "./packageRepositoryTestFixtures"
import { toRunMarkerConfig, toTestCheckpointStore, toVerifiedTestFinding } from "./repositoryReaderTestFixtures"
import { toRedactedSecret } from "./secretValues"
import { readSecurityInspectionFindingCandidates } from "./securityReader"
import { readTestSource, runTestSecurityChecks } from "./sourceReadTestFixtures"
import { limitedSeverity, type VerifiedInspectionFinding, verifyInspectionFinding } from "./verifyInspectionFinding"
import { toLimitedSecuritySeverity } from "./verifySecurityInspectionFinding"

// a unique live key and a test-mode key, joined at run time so the source holds no key-shaped literal
const KEY_MARKER = ["sk", "live", "Q7xMarker9Zk2Lw5Pv8"].join("_")
const TEST_KEY = ["sk", "test", "Q7xMarker9Zk2Lw5Pv8"].join("_")

// a route that builds a query from a request, a committed key, its copies in an example and in test mode, a control, a
// password hash, a permissive cors setting, and a backtracking pattern
const SNAPSHOT_FILES = new Map([
	[
		"api/search.ts",
		[
			"export function searchOrders(request) {",
			"  const name = request.query.name",
			'  return db.query("select * from orders where name = \'" + name + "\'")',
			"}",
		].join("\n"),
	],
	["api/billing.ts", `export const billingClient = createClient({\n  apiKey: "${KEY_MARKER}",\n})`],
	["examples/billing.ts", `export const billingClient = createClient({\n  apiKey: "${KEY_MARKER}",\n})`],
	["api/testBilling.ts", `export const billingClient = createClient({\n  apiKey: "${TEST_KEY}",\n})`],
	["api/auth.ts", "export function requireUser(request) {\n  return request.user\n}"],
	["api/passwords.ts", "export function hashPassword(password) {\n  return md5(password)\n}"],
	["api/server.ts", 'export const corsOptions = { origin: "*", credentials: true }'],
	["api/validate.ts", "export function isEmail(text) {\n  return /^(a+)+$/.test(text)\n}"],
	["config/application.properties", "spring.datasource.username=orders\nspring.datasource.password=Tr0ub4dor"],
	["api/seeds.ts", 'export function createLibraryAdmin() {\n  return { name: "Reader", password: "Library" }\n}'],
])

// a report of the route's query, which reaches it from a public request past one control
const SEARCH_REPORT = {
	filePath: "api/search.ts",
	symbolName: "searchOrders",
	findingType: "queryInjection",
	subject: "injection",
	startLine: 1,
	endLine: 4,
	focusLine: 3,
	pathSites: [
		{ path: "api/search.ts", line: 2 },
		{ path: "api/search.ts", line: 3 },
	],
	controlSites: [{ path: "api/auth.ts", line: 1 }],
	reachability: "public",
	isEveryControlRead: true,
	mechanism: "Builds the order query from the request's name.",
	fix: "Pass the name as a query parameter.",
	impact: "high",
	severity: "critical",
	isOnHotPath: false,
	fixEffort: "small",
}

// a report of the committed key, and one of a file's single symbol with no path
const KEY_REPORT = {
	...SEARCH_REPORT,
	filePath: "api/billing.ts",
	symbolName: "billingClient",
	findingType: "hardcodedSecret",
	subject: "secrets",
	startLine: 1,
	endLine: 3,
	focusLine: 2,
	pathSites: [],
	controlSites: [],
}
function toSymbolReport(filePath: string, symbolName: string, findingType: string, inspectionSubject: string): object {
	const endLine = SNAPSHOT_FILES.get(filePath)?.split("\n").length ?? 1
	return { ...KEY_REPORT, filePath, symbolName, findingType, subject: inspectionSubject, endLine, focusLine: 1 }
}

// put every spy back
afterEach(() => {
	mock.restore()
})

// a Security report's verification over the snapshot
function verifySecurityReport(securityReport: object): ReturnType<typeof verifyInspectionFinding> {
	return verifyInspectionFinding({ inspectionKind: "security", report: securityReport, snapshotFiles: SNAPSHOT_FILES })
}

// a verified Security finding, or the refusal's reason as an error
function toVerifiedFinding(report: object): VerifiedInspectionFinding {
	return toVerifiedTestFinding({ inspectionKind: "security", report, snapshotFiles: SNAPSHOT_FILES })
}

// a refused Security report's reason, or an empty reason if it was verified
function toRefusalReason(securityReport: object): string {
	const verificationResult = verifySecurityReport(securityReport)
	return verificationResult.status === "refused" ? verificationResult.reason : ""
}

test("Configuration and Cryptography are high at most, a backtracking pattern medium, and a test credential low", () => {
	// injection and a live key keep their severity
	expect(toVerifiedFinding(SEARCH_REPORT).severity).toBe("critical")
	expect(toVerifiedFinding(KEY_REPORT).severity).toBe("critical")

	// Configuration and Cryptography
	expect(
		toVerifiedFinding(toSymbolReport("api/server.ts", "corsOptions", "permissiveCors", "configuration")).severity,
	).toBe("high")
	expect(
		toVerifiedFinding(toSymbolReport("api/passwords.ts", "hashPassword", "weakPasswordHashing", "cryptography"))
			.severity,
	).toBe("high")

	// a regular expression denial of service, which cites its input first
	const patternReport = toSymbolReport("api/validate.ts", "isEmail", "regexDenialOfService", "inputHandling")
	const patternSites = [{ path: "api/validate.ts", line: 1 }]
	expect(toVerifiedFinding({ ...patternReport, pathSites: patternSites }).severity).toBe("medium")

	// a key in an example path or in a provider's test mode
	expect(toVerifiedFinding({ ...KEY_REPORT, filePath: "examples/billing.ts" }).severity).toBe("low")
	expect(toVerifiedFinding({ ...KEY_REPORT, filePath: "api/testBilling.ts" }).severity).toBe("low")

	// a test mode key beside a password that counts only in a properties file
	const settingLines = [`stripe.api-key=${TEST_KEY}`, "spring.datasource.password=Tr0ub4dor"]
	const toSettingSeverity = (sourceLines: string[]): string =>
		toLimitedSecuritySeverity("hardcodedSecret", "critical", {
			filePath: "config/application.properties",
			linesText: sourceLines.join("\n"),
		})
	expect(toSettingSeverity(settingLines.slice(0, 1))).toBe("low")
	expect(toSettingSeverity(settingLines)).toBe("critical")

	// a finding type with no lines, and a severity below its limit
	expect(limitedSeverity("security", "hardcodedSecret", "critical")).toBe("critical")
	expect(limitedSeverity("security", "insecureCookie", "low")).toBe("low")
})

test("a committed credential in a package below a Java source root is no test or example credential", () => {
	// a package named example or test keeps the credential's severity
	const linesText = `String apiKey = "${KEY_MARKER}";`
	const toCredentialSeverity = (filePath: string): string =>
		toLimitedSecuritySeverity("hardcodedSecret", "critical", { filePath, linesText })
	expect(toCredentialSeverity("src/main/java/com/example/demo/BillingConfig.java")).toBe("critical")
	expect(toCredentialSeverity("src/main/kotlin/com/acme/test/Probe.kt")).toBe("critical")

	// a test source set and an examples folder above the source root still limit it
	expect(toCredentialSeverity("src/test/java/com/example/demo/BillingConfigTest.java")).toBe("low")
	expect(toCredentialSeverity("examples/billing/src/main/java/com/acme/Billing.java")).toBe("low")
})

test("an unknown reach, an unread control, a missing source, and another kind's type each yield no finding", () => {
	// who can reach it, and every control on the path
	expect(toRefusalReason({ ...SEARCH_REPORT, reachability: "unknown" })).toContain("external entry point")
	expect(toRefusalReason({ ...SEARCH_REPORT, isEveryControlRead: false })).toContain("control")
	const { reachability: _reachability, ...reportWithoutReach } = SEARCH_REPORT
	expect(toRefusalReason(reportWithoutReach)).toContain("reachability")

	// the source first, the type's own subject, and a Security type
	expect(toRefusalReason({ ...SEARCH_REPORT, pathSites: [] })).toContain("pathSites")
	expect(toRefusalReason({ ...SEARCH_REPORT, subject: "configuration" })).toBe("Wrong Security subject for type")
	expect(toRefusalReason({ ...SEARCH_REPORT, findingType: "nPlusOneQuery" })).toContain("findingType must be one of")
	expect(toRefusalReason({ ...SEARCH_REPORT, controlSites: [{ path: "api/auth.ts", line: 9 }] })).toBe(
		"Cite nonempty lines in the snapshot",
	)
})

test("a Performance or Quality report that names a Security type is refused", () => {
	// a Security finding type under each other source kind
	for (const inspectionKind of ["performance", "quality"] as const) {
		const verificationResult = verifyInspectionFinding({
			inspectionKind,
			report: SEARCH_REPORT,
			snapshotFiles: SNAPSHOT_FILES,
		})
		expect(verificationResult.status === "refused" ? verificationResult.reason : "").toContain(
			"findingType must be one of",
		)
	}
})

test("only a public reach is on the hot path, and the distinct source, hop and sink lines are the affected sites", () => {
	// the report's own flag is replaced by its reach
	const inspectionFinding = toVerifiedFinding(SEARCH_REPORT)
	expect(inspectionFinding.isOnHotPath).toBe(true)
	expect(toVerifiedFinding({ ...SEARCH_REPORT, reachability: "signedIn", isOnHotPath: true }).isOnHotPath).toBe(false)

	// the focus line and the path once each, and the stored sites with the control
	expect(inspectionFinding.affectedSites).toBe(2)
	expect(inspectionFinding.qualityEvidence?.sites).toEqual([
		{ path: "api/search.ts", line: 3 },
		{ path: "api/search.ts", line: 2 },
		{ path: "api/auth.ts", line: 1 },
	])
	expect(inspectionFinding.fingerprint).not.toBe(
		toVerifiedFinding({ ...SEARCH_REPORT, findingType: "codeInjection" }).fingerprint,
	)
})

test("a committed credential needs a value in its lines and a symbol name that is not the value", () => {
	expect(toRefusalReason({ ...KEY_REPORT, filePath: "api/auth.ts", symbolName: "requireUser" })).toContain(
		"no credential value",
	)
	expect(toRefusalReason({ ...KEY_REPORT, symbolName: KEY_MARKER })).toContain("never the value")

	// a password that is a word can be a part of the function's name
	const seedReport = { ...KEY_REPORT, filePath: "api/seeds.ts", symbolName: "createLibraryAdmin" }
	expect(toVerifiedFinding(seedReport).symbolName).toBe("createLibraryAdmin")

	// a value that counts only in a properties file is still a credential, and no stored text keeps it
	const settingReport = {
		...KEY_REPORT,
		filePath: "config/application.properties",
		symbolName: "spring.datasource.password",
		startLine: 2,
		endLine: 2,
		mechanism: "Commits the database password Tr0ub4dor.",
	}
	expect(toVerifiedFinding(settingReport).mechanism).toBe("Commits the database password ••••.")
	const usernameLines = { startLine: 1, endLine: 1, focusLine: 1, symbolName: "spring.datasource.username" }
	expect(toRefusalReason({ ...settingReport, ...usernameLines })).toContain("no credential value")
})

test("a key appears in no stored field of a finding and in none of its guidance", async () => {
	// a report and a model that repeat the key
	const keyText = `The client sends ${KEY_MARKER} with each charge.`
	const inspectionFinding = toVerifiedFinding({ ...KEY_REPORT, mechanism: keyText, fix: keyText, fixSketch: keyText })
	stubInspectModel(async () => toStubTextTurn(JSON.stringify({ confirmed: true, guidance: `Rotate ${KEY_MARKER}.` })))

	// the guidance pass over a checkpoint that holds the Inspection Finding
	const inspectionFindingPass = { ...toFreshInspectionFindingPass(100), findings: [inspectionFinding] }
	const checkpointStore = await toTestCheckpointStore({ pass: inspectionFindingPass })
	await prepareInspectionGuidance({
		inspectionKind: "security",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries: [],
		storedFindings: [],
		checkpointStore,
		reservedCents: 52500,
	})

	// every stored text shows the key only redacted
	const [storedFinding] = (await checkpointStore.read())?.pass.findings ?? []
	const storedText = JSON.stringify(storedFinding)
	expect(storedFinding?.fixGuidance).toStartWith("Rotate ••••")
	expect(storedFinding?.mechanism).toContain(toRedactedSecret(KEY_MARKER))
	expect(storedText).not.toContain(KEY_MARKER)
})

test("the guidance prompt names one default fix and a local measurement", async () => {
	// a model that records each request it is sent
	const requestTexts: string[] = []
	stubInspectModel(async (request) => {
		requestTexts.push(JSON.stringify(request))
		return toStubTextTurn(JSON.stringify({ confirmed: true, guidance: "Load the key from configuration." }))
	})

	// the guidance pass over a checkpoint that holds one Inspection Finding
	const inspectionFindingPass = { ...toFreshInspectionFindingPass(100), findings: [toVerifiedFinding(KEY_REPORT)] }
	const checkpointStore = await toTestCheckpointStore({ pass: inspectionFindingPass })
	await prepareInspectionGuidance({
		inspectionKind: "security",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries: [],
		storedFindings: [],
		checkpointStore,
		reservedCents: 52500,
	})

	// the guidance prompt holds the fix guidance rules
	expect(requestTexts.join("\n")).toContain(
		"Give an alternative only in this form, “Only if <condition>, <alternative> instead.”",
	)
	expect(requestTexts.join("\n")).toContain("ten times the page or batch size")
})

test("a credential in a Rust constant gives a lead, stays out of the model's files and supports a finding", async () => {
	// Rust needs a type between a constant's name and its value. the value has no provider's prefix
	const credential = ["Q7xMarker9Zk2", "Lw5Pv8"].join("")
	const filePath = "src/settings.rs"
	const snapshotFiles = new Map([[filePath, `// payments\npub const PAYMENT_KEY: &str = "${credential}";`]])

	// the lead names the constant's line, and the model's view hides the value
	const securityLeads = await runTestSecurityChecks(snapshotFiles)
	expect(securityLeads.map(({ checkName, path, line }) => ({ checkName, path, line }))).toEqual([
		{ checkName: "secretShapedValue", path: filePath, line: 2 },
	])
	expect(readTestModelFiles("security", snapshotFiles).get(filePath)).not.toContain(credential)

	// the verifier accepts a report of that line
	const keyReport = { ...KEY_REPORT, filePath, symbolName: "PAYMENT_KEY", startLine: 2, endLine: 2 }
	expect(verifyInspectionFinding({ inspectionKind: "security", report: keyReport, snapshotFiles }).status).toBe(
		"verified",
	)
})

test("the pre-pass reports each sink with a value that is not constant, and nothing for fixed values", async () => {
	// each sink once, at its line
	const sinkLines = [
		"export function run(request) {",
		"  exec(request.query.command)",
		"  childProcess.spawnSync(request.body.tool)",
		"  eval(request.body.code)",
		"  new Function(request.body.code)",
		"  db.$queryRawUnsafe(request.body.sql)",
		'  db.query("select * from orders where id = " + request.params.id)',
		"  element.innerHTML = request.body.html",
		"  fs.readFileSync(request.query.path)",
		"  fetch(request.query.url)",
		"}",
	]

	// fixed values, a pattern's exec, a parameterized query, and a file in another language
	const fixedLines = [
		'exec("git status")',
		"pattern.exec(text)",
		'db.query("select * from orders where id = $1", [id])',
		"db.query(`select * from orders`)",
		'eval("1 + 1")',
		'fetch("/health")',
		'fs.readFileSync("config.json")',
		'element.innerHTML = "<b>ready</b>"',
	]
	const inspectionFindingCandidates = await runTestSecurityChecks(
		new Map([
			["src/sinks.ts", sinkLines.join("\n")],
			["src/view.tsx", "export const View = ({ html }) => <div dangerouslySetInnerHTML={{ __html: html }} />"],
			["src/fixed.ts", fixedLines.join("\n")],
			["src/main.py", "os.system(request.args['command'])"],
		]),
	)

	// the sinks by file and line, each under its subject
	const sinkCallLines = inspectionFindingCandidates
		.map(({ path, line, checkName, subject }) => `${path}:${line} ${checkName} ${subject}`)
		.sort((firstSinkLine, secondSinkLine) => firstSinkLine.localeCompare(secondSinkLine, "en", { numeric: true }))
	expect(sinkCallLines).toEqual([
		"src/sinks.ts:2 shellCommand injection",
		"src/sinks.ts:3 shellCommand injection",
		"src/sinks.ts:4 dynamicCode injection",
		"src/sinks.ts:5 dynamicCode injection",
		"src/sinks.ts:6 rawQuery injection",
		"src/sinks.ts:7 rawQuery injection",
		"src/sinks.ts:8 rawHtml injection",
		"src/sinks.ts:9 fileSystemPath inputHandling",
		"src/sinks.ts:10 requestUrl inputHandling",
		"src/view.tsx:1 rawHtml injection",
	])
})

test("the secret text pass reports keys by prefix and by entropy, shown redacted, and nothing for placeholders", async () => {
	// a key by its prefix, a random value under a secret's name, and a password
	const randomValue = ["Zq8Lw3Vt", "6Np1Rx4Ks"].join("")
	const configLines = [
		`export const stripeKey = "${KEY_MARKER}"`,
		`const sessionSecret = "${randomValue}"`,
		'const apiToken = "aaaaaaaaaaaaaaaaaaaa"',
		'const apiKey = "your-api-key-here"',
		"const authToken = process.env.AUTH_TOKEN",
		'const accessKey = "ACCESS_KEY_PLACEHOLDER"',
		'const password = "hunter22"',
	]
	const inspectionFindingCandidates = await runTestSecurityChecks(new Map([["src/config.ts", configLines.join("\n")]]))

	// each value at its line under Secrets, with only its redacted form in the observation
	expect(inspectionFindingCandidates.map(({ line, subject, checkName }) => [line, subject, checkName])).toEqual([
		[1, "secrets", "secretShapedValue"],
		[2, "secrets", "secretShapedValue"],
		[7, "secrets", "secretShapedValue"],
	])
	const candidatesJson = JSON.stringify(inspectionFindingCandidates)
	expect(candidatesJson).toContain(toRedactedSecret(KEY_MARKER))
	for (const secretValue of [KEY_MARKER, randomValue, "hunter22"]) {
		expect(candidatesJson).not.toContain(secretValue)
	}

	// a password that counts only in a properties file is at its own line
	const settingLines = ["spring.datasource.username=app", "spring.datasource.password=Tr0ub4dor"]
	const settingCandidates = await runTestSecurityChecks(new Map([["application.properties", settingLines.join("\n")]]))
	expect(settingCandidates.map(({ line, checkName }) => [line, checkName])).toEqual([[2, "secretShapedValue"]])
	expect(JSON.stringify(settingCandidates)).not.toContain("Tr0ub4dor")
})

test("the isolated Security pre-pass never loads a config and survives syntax outside its parser", async () => {
	// configs that would write a marker if anything ran them
	const { marker, config } = toRunMarkerConfig("security-reader-")
	const snapshotFiles = new Map([
		["babel.config.js", config],
		["eslint.config.js", config],
		["src/run.ts", "exec(request.query.command)"],
		["src/unreadable.ts", "const ="],
	])

	// the child process reads the sink and runs nothing
	const inspectionFindingCandidates = await readSecurityInspectionFindingCandidates(
		snapshotFiles,
		readTestSource(snapshotFiles, "security"),
	)
	expect(inspectionFindingCandidates.map(({ path, checkName }) => [path, checkName])).toEqual([
		["src/run.ts", "shellCommand"],
	])
	expect(existsSync(marker)).toBe(false)
})

test("the Security kind writes its own finding and recheck prompts and fences their repository values", async () => {
	// the finding pass, with the module paths fenced and the Security checks and conduct rule written outside them
	const findingsPrompt = await buildInspectionFindingsPrompt(["api", "web"], "security")
	expect(findingsPrompt.name).toBe("inspection-security-findings")
	expect(toUntrustedFences(findingsPrompt.prompt).map(({ value }) => value)).toEqual(["api\nweb"])
	expect(findingsPrompt.prompt).toContain("hardcodedSecret (secrets)")
	expect(findingsPrompt.prompt).toContain("- Never write a secret value, an exploit")
	expect(findingsPrompt.prompt).not.toContain("nPlusOneQuery")

	// the recheck, with the finding and its lines fenced
	const inspectionFinding = { ...KEY_REPORT, findingType: "hardcodedSecret" as const, severity: "low" as const }
	const symbolLines = { ranges: [], text: "1: export const billingClient = createClient({", isCut: false }
	const recheckPrompt = await buildInspectionFindingRecheckPrompt({
		inspectionKind: "security",
		finding: inspectionFinding,
		symbolLines,
	})
	expect(recheckPrompt.name).toBe("inspection-security-recheck")
	const untrustedFences = toUntrustedFences(recheckPrompt.prompt)
	expect(untrustedFences.map(({ value }) => value.split("\n")[0])).toEqual([
		"file: api/billing.ts",
		symbolLines.text,
		"null",
	])
	expect(new Set(untrustedFences.map(({ nonce }) => nonce)).size).toBe(1)
})

test("the isolated scanner reports repeated secrets in support files without copying a value", async () => {
	const fixtureText = JSON.stringify({ example: KEY_MARKER })
	const securityCandidates = await runTestSecurityChecks(
		new Map([["evals/test.json", [fixtureText, fixtureText].join("\n")]]),
	)
	expect(securityCandidates.map((securityCandidate) => securityCandidate.line)).toEqual([1, 2])
	expect(JSON.stringify(securityCandidates)).not.toContain(KEY_MARKER)
})
