import { expect, test } from "bun:test"
import { sourceReaderResult } from "@carlnotes/contracts/sourceReader"
import { toInspectableFiles } from "./inspectableFiles"
import { isActionableLine } from "./inspectionFocusLines"
import { toInspectionReadNeighbors } from "./inspectionReadNeighbors"
import { compareInspectionMaps, toInspectionMap, toStoredInspectionMap } from "./inspectionRepositoryMap"
import { inspectionSubjectPaths } from "./inspectionScopes"
import { findScreenLibraryPattern } from "./inspectionSubjectPatterns"
import { readSymbolRanges } from "./inspectionSymbolRanges"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { runSourceReader } from "./sourceReadTestFixtures"
import { markSwiftTestProjects } from "./swiftProjects"
import { swiftSettings } from "./swiftSettings"
import { verifyInspectionFinding } from "./verifyInspectionFinding"
import { REPORT } from "./verifyInspectionFindingTestFixtures"

const manifest =
	'// swift-tools-version:6.0\nimport PackageDescription\nlet package = Package(name:"App", dependencies:[.package(url:"https://github.com/vapor/vapor.git", from: "4.0.0")],targets:[.target(name:"App"),.testTarget(name:"Specs",path:"Odd")])'
const manifestPath = "Package.swift"
const sourcePath = "Sources/App/Item.swift"
const callerPath = "Sources/App/Main.swift"

test("Swift ranges retain the implementation after if try and if await", () => {
	const code = [
		"protocol Store {func save()}",
		"struct Box: Store {",
		"var ready:Bool {true}",
		"init() {}",
		"func save() {}",
		"}",
		"actor Mail {}",
		"enum Level {}",
		"extension Box {func load() {} }",
		"class Clock {}",
		"func run() async throws { if try check() { return }; if await slow() { return } }",
		"func later() {}",
	].join("\n")
	const files = new Map([
		[manifestPath, manifest],
		[sourcePath, code],
	])
	const result = sourceReaderResult.parse(runSourceReader(files, "quality"))
	const mapFile = result.files.find((file) => file.path === sourcePath)
	// Check raw declaration lines including both method owners.
	for (const [symbolName, line] of Object.entries({
		Store: 1,
		Box: 2,
		ready: 3,
		init: 4,
		"Box.save": 5,
		Mail: 7,
		Level: 8,
		load: 9,
		Clock: 10,
		run: 11,
		later: 12,
	})) {
		expect(readSymbolRanges({ mapFile, symbolName }).map((range) => range.startLine)).toContain(line)
	}
	expect(result.packageManifests[0]).toMatchObject({
		manifestKind: "swift",
		package: { dependencies: [{ line: 3, requirement: { upToNextMajor: "4.0.0" } }] },
	})
})

test("an uncertain use stays incremental in one target with 1,000 Swift files", () => {
	const protocol = "Sources/App/Store.swift"
	const other = "Sources/App/Backup.swift"
	const client = "Sources/App/Client.swift"
	const secondCaller = "Sources/App/SecondCaller.swift"
	const sameField = "Sources/App/Detail.swift"
	// Keep the protocol, its callers and both implementations in separate files.
	const files = new Map([
		[manifestPath, manifest],
		[protocol, "protocol Store { func save() }"],
		[other, "struct Backup: Store {func save() {}}"],
		[client, "func write(value: any Store){ value.save() }"],
		[secondCaller, "func submit(value: AnyObject){ value.save() }"],
		[sameField, "func size(value: AnyObject) { print(value.pier) }"],
		[sourcePath, "struct Box: Store {var pier: Int; func save() {}}"],
		[callerPath, "func act(value:AnyObject){ print(value.pier); value.save() }"],
	])
	for (let index = 0; index < 993; index++) {
		files.set("Sources/App/Entry" + index + ".swift", "struct Entry" + index + " {}")
	}
	// Build both genuine maps. The caller has no import or statically bound receiver.
	const stored = () =>
		toStoredInspectionMap(toInspectionMap(sourceReaderResult.parse(runSourceReader(files, "performance")).files))
	const previousMap = stored()
	files.set(sourcePath, "struct Box: Store {var pier: Int; func save() {print(1)}}")
	const currentMap = stored()
	const neighbors = toInspectionReadNeighbors({ previousMap, currentMap, seedPaths: [sourcePath] })
	// Keep every plausible caller in the incremental selection.
	expect(neighbors.has(callerPath)).toBeTrue()
	expect(neighbors.has(client)).toBeTrue()
	expect(neighbors.has(secondCaller)).toBeTrue()
	expect(neighbors.size).toBeLessThan(7)
	// Changing a call must reach its possible implementations in either revision.
	files.set(callerPath, "func act(value:AnyObject){ value.close() }")
	const revised = stored()
	for (const seed of [callerPath, client]) {
		const reached = toInspectionReadNeighbors({ previousMap: currentMap, currentMap: revised, seedPaths: [seed] })
		// Check both concrete conformances and keep unrelated files outside the read.
		expect(reached.has(sourcePath)).toBeTrue()
		expect(reached.has(other)).toBeTrue()
		expect(reached.size).toBeLessThan(6)
	}
	// Keep the other possible caller even after the original spelling disappears.
	const previousUses = toInspectionReadNeighbors({
		previousMap: currentMap,
		currentMap: revised,
		seedPaths: [callerPath],
	})
	expect(previousUses.has(secondCaller)).toBeTrue()
	expect(previousUses.has(sameField)).toBeFalse()
	expect(compareInspectionMaps(previousMap, currentMap).unaffectedPaths.size).toBeGreaterThan(990)
})

test("Swift build products stay out, project limits are independent and custom tests follow their target", async () => {
	const skip = [".build", "DerivedData", "Pods", "Carthage", "SourcePackages", "App.xcassets"].map(
		(folder) => folder + "/Copy.swift",
	)
	const paths = [
		...skip,
		manifestPath,
		sourcePath,
		"Odd/Smoke.swift",
		"AppUITests/Screen.swift",
		"AppTests.swift",
		"View.generated.swift",
		"Main.storyboard",
		"Test.xib",
		"Podfile",
		"Podfile.lock",
	]
	const entries = paths.map((path) => ({ path, size: 100 }))
	// Admit exact bounds, then reject a byte more.
	for (const [name, size] of [
		["project.pbxproj", 4000000],
		["project.xcproj", 2000000],
	] as const) {
		entries.push({ path: "App.xcodeproj/" + name, size }, { path: "Big.xcodeproj/" + name, size: size + 1 })
	}
	const treeEntries = await markSwiftTestProjects(
		entries.slice(0, paths.length),
		async () => new Map([[manifestPath, manifest]]),
	)
	treeEntries.push(...entries.slice(paths.length))
	const selection = (inspectionKind: "quality" | "security" | "performance" | "upgrades") =>
		toInspectableFiles({ treeEntries, inspectionKind, modulePaths: null }).files.map((file) => file.path)
	for (const kind of ["quality", "security", "performance", "upgrades"] as const) {
		const actual = selection(kind)
		// Check every excluded path against the final selection.
		expect(actual).toContain(sourcePath)
		expect(actual).toContain("App.xcodeproj/project.pbxproj")
		expect(actual).toContain("App.xcodeproj/project.xcproj")
		expect(
			actual.some((path) => path.startsWith("Big.") || skip.includes(path) || /generated|storyboard|xib/.test(path)),
		).toBeFalse()
		for (const path of ["Odd/Smoke.swift", "AppUITests/Screen.swift", "AppTests.swift"]) {
			expect(actual.includes(path)).toBe(kind === "quality" || kind === "security")
		}
	}
	expect(selection("upgrades")).toContain("Podfile.lock")
})

test("every kind masks Swift secrets and copies of private addresses before building evidence", () => {
	const snapshotFiles = new Map([
		[manifestPath, 'let url="https://name:token123@github.com/team/Hidden.git?token=topsecret"'],
		["Keys.xcconfig", "API_KEY = credential_764"],
		["Next.xcodeproj/project.xcproj", '{"settings":{"APP_TOKEN":"credential_951"}}'],
		[
			"App.xcodeproj/project.pbxproj",
			'repositoryURL = "https%3A%2F%2Fuser%3Akey788%40github.com%2Fowner%2FPrivateKit.git";',
		],
		["Package.resolved", '{"location":"https://github.com/team/PrivateFork.git"}'],
		["App.plist", "<key>AccessToken</key><string>plist-token-971</string>"],
		[
			sourcePath,
			'let keyName = "credential_764 credential_951 plist-token-971 team/Hidden token123 topsecret key788 owner/PrivateKit team/PrivateFork"',
		],
	])
	const repository = { githubRepositoryId: 1, visibility: "private" as const }
	for (const inspectionKind of ["quality", "security", "performance", "upgrades"] as const) {
		const view = redactInspectionModelFiles({
			inspectionKind,
			snapshotFiles,
			selectionFiles: snapshotFiles,
			repository,
		})
		expect([...view.values()].join("\n")).not.toMatch(
			/token123|Hidden|topsecret|credential_764|credential_951|plist-token-971|key788|PrivateKit|PrivateFork/,
		)
	}
})

test("conditional build settings stay private while Swift dictionary keys keep their meaning", () => {
	const snapshotFiles = new Map([
		["Keys.xcconfig", "SERVICE_KEY[sdk=iphoneos*][arch=arm64] = scoped_742"],
		["App.xcodeproj/project.pbxproj", '"API_TOKEN[sdk=macosx*]" = "desktop_333";'],
		[sourcePath, 'let key = item.id\nlet token = 1\nlet label = "scoped_742 desktop_333"'],
		[callerPath, "func amount() -> Int { return item.id + 1 }"],
	])
	for (const inspectionKind of ["quality", "security", "performance", "upgrades"] as const) {
		const view = redactInspectionModelFiles({
			inspectionKind,
			snapshotFiles,
			selectionFiles: snapshotFiles,
			repository: { githubRepositoryId: 1, visibility: "private" },
		})
		// Keep ordinary names outside the file where they might look like credentials.
		expect([...view.values()].join("\n")).not.toMatch(/scoped_742|desktop_333/)
		expect(view.get(callerPath)).toBe(snapshotFiles.get(callerPath))
	}
})

test("a Swift subject can read the file without static hints", () => {
	const files = new Map([
		[sourcePath, "import SwiftUI\nstruct Row: View {var body:some View {Text(value())}}\nfunc value(){fetch()}"],
	])
	const map = toInspectionMap(sourceReaderResult.parse(runSourceReader(files, "performance")).files)
	for (const subject of [
		"databaseQueries",
		"concurrencyAndJobs",
		"frontendRenderingAndBundle",
		"accessControl",
		"inputHandling",
		"stackHealth",
		"secrets",
		"cleanup",
		"structure",
	] as const) {
		expect(inspectionSubjectPaths({ subject, files, map, candidates: [] }).has(sourcePath)).toBeTrue()
	}
})

test("keep the same Swift dispatch identity at the caller and in the implementation", () => {
	const files = new Map([
		[manifestPath, manifest],
		[sourcePath, "func send(_ jobs: [Job]) {\n for job in jobs {\n group.submit {\n await job.perform()\n }\n }\n}"],
		[callerPath, "func act() {\n send(jobs)\n}"],
	])
	const map = toInspectionMap(sourceReaderResult.parse(runSourceReader(files, "performance")).files)
	const mapFilesByPath = new Map(map.files.map((file) => [file.path, file]))
	const call = { filePath: callerPath, symbolName: "act", startLine: 1, endLine: 3, focusLine: 2 }
	const operation = { filePath: sourcePath, symbolName: "send", startLine: 1, endLine: 7, focusLine: 4 }
	// Require a verified call to the cited declaration and preserve the submitted source line.
	const check = (site: typeof call, other: typeof call) =>
		verifyInspectionFinding({
			snapshotFiles: files,
			mapFilesByPath,
			inspectionKind: "performance",
			report: {
				...REPORT,
				...site,
				subject: "concurrencyAndJobs",
				findingType: "unboundedFanOut",
				mechanism: "Each input immediately dispatches a job without a limit.",
				fix: "Use a fixed pool.",
				supportingSites: [other],
			},
		})
	const result = check(call, operation)
	expect(result).toMatchObject({
		status: "verified",
		inspectionFinding: { filePath: sourcePath, symbolName: "send", focusLine: 3 },
	})
	expect(result.status === "verified" && result.inspectionFinding.qualityEvidence?.sites).toContainEqual({
		path: sourcePath,
		line: 4,
	})
	// Keep an already precise dispatch within a loop's trailing closure.
	files.set(sourcePath, files.get(sourcePath)!.replace("for job in jobs {", "jobs.forEach {"))
	expect(check({ ...operation, focusLine: 3 }, call)).toMatchObject({ inspectionFinding: { focusLine: 3 } })
	// Leave an uncertain call and an independent loop at the caller.
	files.set(callerPath, "func act() {\n for row in rows {send(row.jobs)}\n}")
	expect(check(call, operation)).toMatchObject({ status: "verified", inspectionFinding: { filePath: callerPath } })
	expect(check(call, { ...operation, symbolName: "unrelated" }).status).toBe("refused")
})

test("follow a Swift type through a re-export and a type alias in either revision", () => {
	const core = "Sources/Core/Value.swift"
	const bridge = "Sources/Bridge/Public.swift"
	const alias = "Sources/App/Alias.swift"
	const files = new Map([
		[
			manifestPath,
			'import PackageDescription\nlet package = Package(name:"App",targets:[.target(name:"Core"),.target(name:"Bridge",dependencies:["Core"]),.target(name:"App",dependencies:["Bridge"])])',
		],
		[core, "public struct Value { public init() {} }"],
		[bridge, "@_exported import Core"],
		[alias, "import Bridge\npublic typealias Item = Value"],
		[callerPath, "func run() { let _ = Item() }"],
	])
	// Serialize the compact baseline to exclude any transient reader facts.
	const stored = () =>
		toStoredInspectionMap(toInspectionMap(sourceReaderResult.parse(runSourceReader(files, "performance")).files))
	const original = JSON.parse(JSON.stringify(stored())) as ReturnType<typeof stored>
	files.delete(core)
	files.set(alias, "public typealias Item = Int")
	const changed = stored()
	// Cover both adding and removing the declaration behind the alias.
	for (const [previousMap, currentMap] of [
		[original, changed],
		[changed, original],
	] as const) {
		const neighbors = toInspectionReadNeighbors({ previousMap, currentMap, seedPaths: [core] })
		expect(neighbors.has(alias)).toBeTrue()
		expect(neighbors.has(callerPath)).toBeTrue()
	}
})

test("link identical Swift bodies independently and keep their own package call sites", () => {
	const files = new Map<string, string>([
		[
			manifestPath,
			'import PackageDescription\nlet package=Package(name:"App",targets:[.target(name:"North"),.target(name:"South")])',
		],
	])
	for (const target of ["North", "South"]) {
		files.set("Sources/" + target + "/Work.swift", "func work() { }")
		files.set("Sources/" + target + "/Caller.swift", "import Vapor\nfunc act() { work(); Vapor.Client.fetch() }")
	}
	// Use the same bytes with another grammar and a path outside either Swift target.
	files.set("client.rb", "func work() { }")
	const result = sourceReaderResult.parse(runSourceReader(files, "upgrades"))
	for (const target of ["North", "South"]) {
		const root = "Sources/" + target + "/"
		const caller = result.files.find((file) => file.path === root + "Caller.swift")
		expect(caller?.references).toContain(root + "Work.swift")
		expect(caller?.references.some((path) => path.endsWith("Work.swift") && !path.startsWith(root))).toBeFalse()
		expect(result.packageCallSites).toContainEqual(
			expect.objectContaining({ filePath: root + "Caller.swift", api: "Client.fetch" }),
		)
	}
	expect(result.files.find((file) => file.path === "client.rb")?.language).toBe("ruby")
})

test("keep async actor calls actionable without treating them as UI", () => {
	const line = "return await actor.fetchAll()"
	expect(isActionableLine(line, sourcePath)).toBeTrue()
	expect(isActionableLine("actor.fetchAll()", sourcePath)).toBeTrue()
	expect(isActionableLine("public actor Cache {", sourcePath)).toBeFalse()
	expect(findScreenLibraryPattern(sourcePath)?.test(line)).toBeFalse()
	expect(swiftSettings("API_KEY = $(ENV_KEY)\nCLIENT_TOKEN = ${TOKEN}", "Env.xcconfig")).toEqual([])
})

test("match fallback test target directories in SwiftPM order", async () => {
	const implicit = manifest.replace(',path:"Odd"', "")
	for (const folder of ["Sources", "Source", "src", "srcs"]) {
		const path = folder + "/Specs/Check.swift"
		const entries = [manifestPath, path, folder + "/App/Code.swift"].map((path) => ({ path, size: 50 }))
		const marked = await markSwiftTestProjects(entries, async () => new Map([[manifestPath, implicit]]))
		// Keep production targets in the same folder.
		expect(marked[1]?.isTestProject).toBeTrue()
		expect(marked[2]?.isTestProject).toBeFalse()
	}
})

test("consider sequential waits in a Swift data source without a screen declaration", () => {
	const files = new Map([
		[sourcePath, "func pages() async { for index in indices { await fetch(index) } }"],
		[callerPath, "func status() async { await ping() }"],
	])
	const map = toInspectionMap(sourceReaderResult.parse(runSourceReader(files, "performance")).files)
	// Keep the page loop in scope without treating every async function as UI.
	const selected = inspectionSubjectPaths({ subject: "frontendRenderingAndBundle", files, map, candidates: [] })
	expect(selected.has(sourcePath)).toBeTrue()
	expect(selected.has(callerPath)).toBeFalse()
})
