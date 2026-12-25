import { expect, test } from "bun:test"
import { toAgentReadinessLayout } from "./inspectionAgentReadiness"
import { inspectionSubjectPaths } from "./inspectionScopes"
import { readTestMap } from "./sourceReadTestFixtures"
import { type InspectionFindingVerification, verifyInspectionFinding } from "./verifyInspectionFinding"
import { REPORT } from "./verifyInspectionFindingTestFixtures"

test.each(["", "books/"])(
	"a large module with two entry points and no local instructions restores full Agent readiness coverage at %s",
	(moduleFolder) => {
		// Construct a folder that exactly meets the source and entry thresholds.
		const moduleFiles = new Map<string, string>([
			["other/AGENTS.md", "Build with bun"],
			["other/x.ts", "export const unrelated=1"],
		])
		for (let fileIndex = 0; fileIndex < 23; fileIndex++) {
			moduleFiles.set(`${moduleFolder}part${fileIndex}.ts`, "export const value=1")
		}
		// Confirm the fallback is independent of directory and entry names.
		moduleFiles.set(`${moduleFolder}read.ts`, "export {value} from './part0'")
		moduleFiles.set(`${moduleFolder}buy.ts`, "export {value} from './part1'")
		const readAgentReadinessPaths = (): Set<string> =>
			inspectionSubjectPaths({ files: moduleFiles, map: readTestMap(moduleFiles), subject: "agentReadiness" })
		expect(readAgentReadinessPaths()).toEqual(new Set(moduleFiles.keys()))
		const agentReadinessLayout = toAgentReadinessLayout(readTestMap(moduleFiles), moduleFiles)
		expect(JSON.parse(agentReadinessLayout.split("\n")[0] ?? "{}")).toMatchObject({
			folder: moduleFolder,
			entryPointCount: 2,
			entryPoints: [`${moduleFolder}buy.ts`, `${moduleFolder}read.ts`],
			sourceFiles: 25,
			guides: [],
		})
		expect(agentReadinessLayout).not.toContain("unrelated")
		moduleFiles.set(`${moduleFolder}AGENTS.md`, "Read from read.ts and buy from buy.ts")
		expect(readAgentReadinessPaths()).not.toContain("other/x.ts")
		expect(readAgentReadinessPaths()).toContain(`${moduleFolder}AGENTS.md`)
	},
)

test("a Go workspace's guide is read beside its go.work and its modules", () => {
	const workspaceFiles = new Map([
		["AGENTS.md", "Run `go build ./gateway/...`"],
		["go.work", "go 1.24.0\n\nuse ./gateway"],
		["gateway/go.mod", "module example.com/gateway"],
		["gateway/price.go", "package gateway"],
	])
	expect(
		inspectionSubjectPaths({ files: workspaceFiles, map: readTestMap(workspaceFiles), subject: "agentReadiness" }),
	).toEqual(new Set(["AGENTS.md", "go.work", "gateway/go.mod"]))
})

test("the guide of a PHP application is read beside its composer.json", () => {
	const applicationFiles = new Map([
		["AGENTS.md", "Run `composer test`"],
		["README.md", "# Orders"],
		["composer.json", '{ "scripts": { "test": "phpunit" } }'],
		["app/Order.php", "<?php\nclass Order {}\n"],
	])
	expect(
		inspectionSubjectPaths({ files: applicationFiles, map: readTestMap(applicationFiles), subject: "agentReadiness" }),
	).toEqual(new Set(["AGENTS.md", "README.md", "composer.json"]))
})

test.each([
	[["pom.xml", "orders/pom.xml"]],
	[["settings.gradle", "orders/build.gradle"]],
	[["settings.gradle.kts", "orders/build.gradle.kts"]],
])("a Java build's guide is read beside its build files %p", (buildPaths) => {
	const buildFiles = new Map([
		["AGENTS.md", "Build with the wrapper"],
		...buildPaths.map((path): [string, string] => [path, ""]),
		["orders/src/main/java/com/acme/Order.java", "package com.acme;\n\nclass Order {}"],
	])
	expect(
		inspectionSubjectPaths({ files: buildFiles, map: readTestMap(buildFiles), subject: "agentReadiness" }),
	).toEqual(new Set(["AGENTS.md", ...buildPaths]))
})

test("a .NET solution's guide is read beside its solution, SDK version, shared settings and projects", () => {
	const guidePaths = ["AGENTS.md", "Clinic.slnx", "global.json", "Directory.Packages.props", "src/Api/Api.csproj"]
	const solutionFiles = new Map([
		...guidePaths.map((path): [string, string] => [path, ""]),
		["src/Api/Program.cs", "WebApplication.CreateBuilder(args).Build().Run();"],
		["src/Api/appsettings.json", "{}"],
	])
	expect(
		inspectionSubjectPaths({ files: solutionFiles, map: readTestMap(solutionFiles), subject: "agentReadiness" }),
	).toEqual(new Set(guidePaths))
})

test("standalone manifest commands count toward the same Agent readiness threshold as imports", () => {
	// List the same script twice and declare a second independent entry point.
	const moduleFiles = new Map([
		[
			"pkg/package.json",
			JSON.stringify({ scripts: { build: "bun make.ts", also: "bun make.ts", start: "bun ./start.ts" } }),
		],
		["pkg/make.ts", "write()"],
		["pkg/start.ts", "start()"],
	])
	for (let i = 0; i < 22; i++) {
		moduleFiles.set(`pkg/code${i}.ts`, "export const price=1")
	}
	const readScope = (): Set<string> =>
		inspectionSubjectPaths({ files: moduleFiles, map: readTestMap(moduleFiles), subject: "agentReadiness" })
	expect(readScope()).toEqual(new Set(["pkg/package.json", "pkg/make.ts", "pkg/start.ts"]))
	// Cross the threshold without changing either entry.
	moduleFiles.set("pkg/extra.ts", "export const price=2")
	expect(readScope()).toEqual(new Set(moduleFiles.keys()))
	const layoutText = toAgentReadinessLayout(readTestMap(moduleFiles), moduleFiles)
	expect(JSON.parse(layoutText)).toMatchObject({
		entryPointCount: 2,
		entryPoints: ["pkg/make.ts", "pkg/start.ts"],
		sourceFiles: 25,
	})
})

test("Agent readiness counts executable entries without promoting filenames from package descriptions", () => {
	const snapshotFiles = new Map([
		[
			"package.json",
			JSON.stringify({ main: "./main.ts", description: "See ./legacy.ts", exports: { ".": { default: "./main.ts" } } }),
		],
		["main.ts", "start()"],
		["legacy.ts", "old()"],
	])
	// Meet the file threshold with only one real entry point.
	for (let fileIndex = 0; fileIndex < 23; fileIndex++) {
		snapshotFiles.set(`part${fileIndex}.ts`, "void 0")
	}
	const repositoryMap = readTestMap(snapshotFiles)
	expect(inspectionSubjectPaths({ subject: "agentReadiness", files: snapshotFiles, map: repositoryMap })).toEqual(
		new Set(["package.json", "main.ts"]),
	)
	expect(JSON.parse(toAgentReadinessLayout(repositoryMap, snapshotFiles))).toMatchObject({ entryPointCount: 1 })
})

test.each(["src", "packages/orders"])("Agent readiness counts the whole %s module and its own guide", (modulePath) => {
	// Spread the source and the two entries across different directories in a single module.
	const snapshotFiles = new Map([
		["package.json", JSON.stringify(modulePath === "src" ? {} : { workspaces: ["packages/*"] })],
		[`${modulePath}/package.json`, JSON.stringify({ scripts: { build: "bun build.ts", start: "bun start.ts" } })],
		[`${modulePath}/start.ts`, "start()"],
		[`${modulePath}/build.ts`, "build()"],
		["README.md", "Overview"],
	])
	for (let index = 0; index < 23; index++) {
		snapshotFiles.set(`${modulePath}/domain/value${index}.ts`, "export const value=1")
	}
	// Verify that both readers use the same module totals.
	const readScope = (): Set<string> =>
		inspectionSubjectPaths({ subject: "agentReadiness", files: snapshotFiles, map: readTestMap(snapshotFiles) })
	expect(readScope()).toEqual(new Set(snapshotFiles.keys()))
	const layoutText = toAgentReadinessLayout(readTestMap(snapshotFiles), snapshotFiles)
	expect(JSON.parse(layoutText.split("\n")[0] ?? "{}")).toMatchObject({
		folder: `${modulePath}/`,
		entryPointCount: 2,
		sourceFiles: 25,
	})
	// A guide only in a subfolder does not cover its parent.
	snapshotFiles.set(`${modulePath}/domain/AGENTS.md`, "Local guide")
	expect(readScope()).toContain(`${modulePath}/domain/value0.ts`)
	snapshotFiles.set(`${modulePath}/AGENTS.md`, "Module guide")
	expect(readScope()).not.toContain(`${modulePath}/domain/value0.ts`)
})

test("a missing guide keeps one fingerprint across entry point order and uses only cited sites in its module", () => {
	const snapshotFiles = new Map([
		["orders/write.ts", "export {save} from './store'"],
		["orders/read.ts", "// Read orders\nexport {get} from './store'"],
		["other/index.ts", "export {save} from '../orders/store'"],
		["orders/store.ts", "export const get=()=>1; export const save=()=>2"],
	])
	// Qualify the orders module with two roots in reverse order.
	for (let index = 0; index < 22; index++) {
		snapshotFiles.set(`orders/item${index}.ts`, "export const count=1")
	}
	const mapFilesByPath = new Map(readTestMap(snapshotFiles).files.map((file) => [file.path, file]))
	function verify(
		filePath: string,
		focusLine: number,
		relatedSites: { path: string; line: number }[],
	): InspectionFindingVerification {
		return verifyInspectionFinding({
			inspectionKind: "quality",
			snapshotFiles,
			mapFilesByPath,
			report: {
				...REPORT,
				subject: "agentReadiness",
				findingType: "missingModuleAgentGuidance",
				symbolName: "<module>",
				filePath,
				startLine: focusLine,
				endLine: focusLine,
				focusLine,
				relatedSites,
			},
		})
	}
	// Keep the original primary as evidence and align the accepted span with the other verified entry.
	const write = { path: "orders/write.ts", line: 1 }
	const read = { path: "orders/read.ts", line: 2 }
	const other = { path: "other/index.ts", line: 1 }
	const first = verify(write.path, write.line, [other, read])
	const next = verify(read.path, read.line, [write])
	if (first.status !== "verified" || next.status !== "verified") {
		throw new Error("Expected two verified guide reports")
	}
	// Verify a stable identity without crossing module boundaries.
	expect(first.inspectionFinding).toMatchObject({
		filePath: read.path,
		focusLine: 2,
		startLine: 2,
		endLine: 2,
		fingerprint: next.inspectionFinding.fingerprint,
		qualityEvidence: { sites: [read, write, other] },
	})
	expect(verify(write.path, write.line, [other])).toMatchObject({ inspectionFinding: { filePath: write.path } })
	expect(verify(write.path, write.line, [{ ...read, line: 90 }]).status).toBe("refused")
})
