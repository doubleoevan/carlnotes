import { expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { SOURCE_READER_RULES_VERSION } from "@carlnotes/contracts/sourceReader"
import { INSPECTABLE_FILE_RULES_VERSION, toInspectableFiles } from "./inspectableFiles"
import { collectInspectionFindingCandidates } from "./inspectionCandidates"
import { toFindingPass } from "./inspectionFindingPrompts"
import { INSPECTION_MAP_VERSION } from "./inspectionRepositoryMap"
import {
	hasCurrentFileRules,
	INSPECTION_SCANNER_VERSIONS,
	inspectionPolicyKey,
	inspectionSubjectPaths,
} from "./inspectionScopes"
import { readTestModelFiles } from "./packageRepositoryTestFixtures"
import { expandQualityReadPaths } from "./qualityReader"
import { findSecretValues } from "./secretValues"
import {
	findTestClones,
	readTestMap,
	readTestSource,
	runTestQualityChecks,
	runTestSecurityChecks,
} from "./sourceReadTestFixtures"

test("Security guide exceptions keep local settings, Terraform state and caches private", () => {
	// mix private local settings with an eligible configuration template
	const treeEntries = [
		".env.production.txt",
		"config.tfstate.txt",
		"config.tfvars.md",
		"plan.tfplan.txt",
		"infra/.terraform/private.txt",
		"infra/.terraform/.env.example",
		"infra/.env.example",
	].map((filePath) => ({ path: filePath, size: 34 }))
	expect(
		toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind: "security" }).files.map(
			(inspectableFile) => inspectableFile.path,
		),
	).toEqual(["infra/.env.example"])
})

test("mask commented passwords and copies in other files before quoting any source", () => {
	// plant the synthetic credential in two different file types
	const credential = "SyntheticValue8091"
	const settings = `database_password=${credential} # local`
	const snapshotFiles = new Map([
		[".env.sample", settings],
		["README.md", `${credential}\nNext line`],
	])
	expect(findSecretValues(settings)).toEqual([credential])
	// check the masked view without changing the original snapshot
	const maskedFiles = readTestModelFiles("security", snapshotFiles)
	expect([...maskedFiles.values()].join("\n")).not.toContain(credential)
	expect(maskedFiles.get("README.md")?.split("\n")[1]).toBe("Next line")
	expect(snapshotFiles.get(".env.sample")).toBe(settings)
})

test("unmatched SQL verbs stay out of the scope and actual operations remain visible", () => {
	// put repeated SQL verbs next to two real statements
	const snapshotFiles = new Map([
		["a.ts", "SELECT UPDATE ".repeat(10000)],
		["b.ts", "SELECT field\nFROM records"],
		["c.ts", "UPDATE records SET a=1"],
	])
	const repositoryMap = readTestMap(snapshotFiles)
	// check both consumers of SQL operation evidence.
	for (const inspectionSubject of ["databaseQueries", "injection"] as const) {
		const scopePaths = inspectionSubjectPaths({ files: snapshotFiles, map: repositoryMap, subject: inspectionSubject })
		expect(scopePaths.has("a.ts")).toBe(false)
		expect(scopePaths.has("b.ts")).toBe(true)
		expect(scopePaths.has("c.ts")).toBe(true)
	}
})

test("keep every dependency lead without crowding out boundary evidence", async () => {
	// include a prohibited import before filling the Cleanup limit
	const snapshotFiles = new Map([
		["AGENTS.md", "app must not import lib"],
		["app/main.ts", "import {x} from '../lib/x'"],
		["lib/x.ts", "export const x=1"],
	])
	for (let i = 0; i < 8; i++) {
		const dependencies = Object.fromEntries(
			Array.from({ length: 250 }, (_, dependencyIndex) => [`p${dependencyIndex}`, "1"]),
		)
		snapshotFiles.set(`w${i}/package.json`, JSON.stringify({ dependencies }))
	}
	// Keep the ordinary cap and recover every site for a shared read.
	const options = {
		findingPass: toFindingPass("quality"),
		sourceRead: readTestSource(snapshotFiles, "quality"),
		snapshotFiles,
	}
	const ordinary = await collectInspectionFindingCandidates(options)
	const shared = await collectInspectionFindingCandidates({ ...options, allLeads: true })
	// Require the boundary check on both paths.
	expect(ordinary.get("cleanup")).toHaveLength(1000)
	expect(shared.get("cleanup")).toHaveLength(2000)
	expect(ordinary.get("structure")?.length).toBeGreaterThan(0)
	expect(shared.get("structure")).toEqual(ordinary.get("structure"))
})

test("reserve the full set of Performance candidates for a shared read", async () => {
	// Place more model calls on one path than a single subject prompt accepts.
	const snapshotFiles = new Map([["calls.ts", "client.chat.completions.create(input)\n".repeat(150)]])
	const options = {
		findingPass: toFindingPass("performance"),
		sourceRead: readTestSource(snapshotFiles),
		snapshotFiles,
	}
	const ordinary = await collectInspectionFindingCandidates(options)
	const shared = await collectInspectionFindingCandidates({ ...options, allLeads: true })
	// Compare both paths on exactly the same input.
	expect(ordinary.get("aiCalls")).toHaveLength(100)
	expect(shared.get("aiCalls")).toHaveLength(150)
})

test("a late clone beyond the full scanner index stays incremental", async () => {
	// fill the bounded index with unrelated Python modules
	const snapshotFiles = new Map<string, string>()
	for (let i = 0; i < 40; i++) {
		snapshotFiles.set(
			`other${i}.py`,
			Array.from({ length: 850 }, (_, lineIndex) => `def f${i}_${lineIndex}(): pass`).join("\n"),
		)
	}
	// put the second copy after the full index fills.
	const clonedText = Array.from({ length: 15 }, (_, lineIndex) => `values[${lineIndex}] = compute(${lineIndex})`).join(
		"\n",
	)
	snapshotFiles.set("changed.py", clonedText)
	snapshotFiles.set("z.py", clonedText)
	expect(await expandQualityReadPaths(snapshotFiles, ["changed.py"], 10000)).toEqual(["changed.py", "z.py"])
})

test("every kind's policy key holds the source reader's rules version", () => {
	for (const inspectionKind of inspectionKinds) {
		expect(inspectionPolicyKey(inspectionKind).split(".")[2]).toBe(String(SOURCE_READER_RULES_VERSION))
	}
})

test("the Swift selection rules change every kind's policy key and keep the map version", () => {
	// compare each key with the key that the file rules version before these rules gives
	const earlierFileRulesVersions = { performance: 12, security: 12, quality: 12, upgrades: 15 }
	expect(INSPECTABLE_FILE_RULES_VERSION).toEqual({ performance: 13, security: 13, quality: 13, upgrades: 17 })
	for (const inspectionKind of inspectionKinds) {
		const [scopeVersion, fileRulesVersion, ...otherVersions] = inspectionPolicyKey(inspectionKind).split(".")
		const earlierPolicyKey = [scopeVersion, earlierFileRulesVersions[inspectionKind], ...otherVersions].join(".")
		expect(fileRulesVersion).toBe(String(INSPECTABLE_FILE_RULES_VERSION[inspectionKind]))
		expect(inspectionPolicyKey(inspectionKind)).not.toBe(earlierPolicyKey)
	}
	// keep every stored repository map readable
	expect(INSPECTION_MAP_VERSION).toBe(2)
})

test("a saved read goes on after a change of a scanner, and not after one of the files or of their parser", () => {
	for (const inspectionKind of inspectionKinds) {
		expect(hasCurrentFileRules(inspectionPolicyKey(inspectionKind), inspectionKind)).toBe(true)
		// lower one version at a time. the scanners' versions stand after the first three
		const policyVersions = inspectionPolicyKey(inspectionKind).split(".")
		for (const [versionIndex, version] of policyVersions.entries()) {
			const earlierPolicyKey = policyVersions.with(versionIndex, String(Number(version) - 1)).join(".")
			expect(hasCurrentFileRules(earlierPolicyKey, inspectionKind)).toBe(versionIndex > 2)
		}
	}
})

test("a Cleanup rules change invalidates only Quality confirmations", () => {
	// capture both policy identities before updating Cleanup
	const performancePolicy = inspectionPolicyKey("performance")
	const qualityPolicy = inspectionPolicyKey("quality")
	const scannerVersion = INSPECTION_SCANNER_VERSIONS.cleanup
	try {
		// keep unrelated confirmations valid across a scanner update.
		Object.assign(INSPECTION_SCANNER_VERSIONS, { cleanup: scannerVersion + 1 })
		expect(inspectionPolicyKey("quality")).not.toBe(qualityPolicy)
		expect(inspectionPolicyKey("performance")).toBe(performancePolicy)
	} finally {
		// restore the scanner policy for following tests.
		Object.assign(INSPECTION_SCANNER_VERSIONS, { cleanup: scannerVersion })
	}
})

test("a source identifier cannot create a credential lead when masking preserves the reference", async () => {
	// compare the same bare word in source and settings
	const candidates = await runTestSecurityChecks(
		new Map([
			["settings.py", "password = defaultPassword"],
			["settings.yaml", "password: defaultPassword"],
		]),
	)
	expect(
		candidates.filter((candidate) => candidate.checkName === "secretShapedValue").map((candidate) => candidate.path),
	).toEqual(["settings.yaml"])
})

test("Cleanup counts imported packages per workspace and Structure respects nested prohibitions", async () => {
	// declare the same dependency in two workspaces and use it in one
	const manifestText = JSON.stringify({ dependencies: { "left-pad": "1.3.0" } })
	const snapshotFiles = new Map([
		["AGENTS.md", "src/client must not import src/client/private"],
		["src/client/view.ts", "import {order} from './private/order'"],
		["src/client/private/order.ts", "export const order=1"],
		["a/package.json", manifestText],
		["b/package.json", manifestText],
		["b/index.ts", "import pad from 'left-pad'\npad('a',3)"],
	])
	// verify both the dependency owner and the prohibited edge
	const leads = await runTestQualityChecks(snapshotFiles)
	expect(leads.filter((lead) => lead.checkName === "declaredDependency").map((lead) => lead.path)).toEqual([
		"a/package.json",
	])
	expect(leads.find((lead) => lead.checkName === "moduleBoundary")).toMatchObject({
		path: "src/client/view.ts",
		matchingFilePath: "src/client/private/order.ts",
	})
})

test("a short or compressed earlier match leaves both full clone spans available", () => {
	// present 49 matching tokens before two complete occurrences
	const cloneTokens = Array.from({ length: 50 }, (_, i) => `token${i}`)
	const cloneText = cloneTokens.join("\n")
	const snapshotFiles = new Map([
		["a.ts", cloneTokens.slice(0, 49).join("\n")],
		["b.ts", cloneTokens.join(" ")],
		["c.ts", cloneText],
		["d.ts", cloneText],
	])
	const cloneResult = findTestClones(snapshotFiles)
	// require the qualifying pair even when both earlier matches fail
	expect(cloneResult.complete).toBe(true)
	expect(cloneResult.pairs).toEqual([
		{ left: { path: "c.ts", line: 1, endLine: 50 }, right: { path: "d.ts", line: 1, endLine: 50 } },
	])
})

test("repeated single-line tokens exhaust bounded comparisons without reporting a clone", () => {
	// force the comparison limit well before the window limit
	const snapshotFiles = new Map([["dense.ts", "x ".repeat(2000)]])
	expect(findTestClones(snapshotFiles)).toEqual({ pairs: [], complete: false })
})

test("ignored roots and transit files still lead Cleanup to reachable dependencies", async () => {
	// keep the generated import edge but suppress leads on the ignored file
	const snapshotFiles = new Map([
		["knip.json", JSON.stringify({ ignore: ["src/generated.ts"] })],
		["src/main.ts", "import './generated'"],
		["src/generated.ts", "import './live'"],
		["src/live.ts", "run()"],
		["src/unused.ts", "unused()"],
	])
	// report only the genuinely unreachable module
	const leads = await runTestQualityChecks(snapshotFiles)
	expect(leads.filter((lead) => lead.checkName === "noStaticCallers").map((lead) => lead.path)).toEqual([
		"src/unused.ts",
	])
})

test.each([
	["config.ts", "const defaults = `", "`"],
	["config.py", 'settings = """', '"""'],
	["config.go", "var config = `", "`"],
	["config.rb", "config = <<CONFIG", "CONFIG"],
	["config.java", 'String config = """', '""";'],
])("embedded settings in %s cannot expose a credential to the finder", async (filePath, openingLine, closingLine) => {
	// keep the literal synthetic and verify the scanner and model view together
	const credential = ["Mint42", "Cedar"].join("")
	const sourceText = [openingLine, `DATABASE_PASSWORD=${credential}`, closingLine].join("\n")
	const snapshotFiles = new Map([
		[filePath, sourceText],
		["copy.txt", credential],
	])
	// require a lead at the original setting
	const hits = await runTestSecurityChecks(snapshotFiles)
	expect(hits.some((hit) => hit.checkName === "secretShapedValue" && hit.path === filePath)).toBe(true)
	// require every copy to be masked before the model sees the files
	const maskedFiles = readTestModelFiles("security", snapshotFiles)
	expect(maskedFiles.get(filePath)).not.toContain(credential)
	expect(maskedFiles.get("copy.txt")).not.toContain(credential)
})

test("a here document protects settings through its delimiter and preserves the following code", () => {
	// separate the two matching settings with the indented Ruby delimiter
	const sourceText = [
		"config = <<~'OPTIONS'",
		"  password=Mint42Cedar",
		"  OPTIONS",
		"password = defaultPassword",
	].join("\n")
	expect(findSecretValues(sourceText, "config.rb")).toEqual(["Mint42Cedar"])
})

test("a comment apostrophe leaves later source references readable", () => {
	// preserve ordinary references after a comment with an unmatched quote
	const sourceText = "// don't pass a literal here\npassword = defaultPassword"
	expect(findSecretValues(sourceText, "client.ts")).toEqual([])
})

test.each([". must not import private", "client must not import .", ". may only import public"])(
	"Structure applies the repository root in %s",
	async (rule) => {
		// cross from a nested module to a disallowed dependency
		const snapshotFiles = new Map([
			["AGENTS.md", rule],
			["client/main.ts", "import '../private/keys'"],
			["private/keys.ts", "export const key = 0"],
		])
		// verify the exact import edge named by the lead
		const leads = await runTestQualityChecks(snapshotFiles)
		expect(leads.find((lead) => lead.checkName === "moduleBoundary")).toMatchObject({
			path: "client/main.ts",
			matchingFilePath: "private/keys.ts",
		})
	},
)
