import { expect, spyOn, test } from "bun:test"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { sourceReaderResult } from "@carlnotes/contracts/sourceReader"
import { swiftRepository, swiftVersion } from "@carlnotes/contracts/swiftPackage"
import * as githubSettings from "@carlnotes/server/githubPublicSettings"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { toInspectionMap } from "./inspectionRepositoryMap"
import type { PackageChangeRead } from "./packageChangeFinder"
import { bindPodImports } from "./podImports"
import { createPodSourceReader, verifiedPodSource } from "./podSource"
import { loadRegistryPackageChanges } from "./registryPackageChanges"
import { runSourceReader } from "./sourceReadTestFixtures"
import { swiftModules } from "./swiftCalls"
import { readSwiftDependencies } from "./swiftDependencies"
import { readSwiftPins } from "./swiftPins"
import { createSwiftRegistry, swiftReleaseEvidence, swiftTags } from "./swiftRegistry"

const VAPOR_PACKAGE_NAME = "github.com/vapor/vapor"
const link = "https://github.com/Vapor/Vapor.git"
const rev = "a".repeat(40)
const pin = { location: link, state: { version: "4.0.0", revision: rev } }
const manifest =
	'import PackageDescription\nlet package=Package(name:"App",dependencies:[.package(url:"' +
	link +
	'",from:"4.0.0")],targets:[.target(name:"App")])'

function loadPackages(pins: unknown[], source = manifest, otherLock?: string) {
	const files = new Map([
		["Package.swift", source],
		["Package.resolved", JSON.stringify({ version: 3, pins })],
		["Sources/App/Run.swift", "import Vapor\nfunc run(){ Vapor.Client.fetch() }"],
	])
	if (otherLock) {
		files.set("App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved", otherLock)
	}
	// Keep a local module with the same name in another workspace.
	files.set(
		"Other/Package.swift",
		'import PackageDescription\nlet package = Package(name:"Other", targets:[.target(name:"Vapor")])',
	)
	const result = sourceReaderResult.parse(runSourceReader(files, "upgrades"))
	const gaps: PackageCoverageGap[] = []
	const dependencies = readSwiftDependencies(
		files,
		{ ...result, unreadPaths: result.unreadPaths.map((row) => row.path), map: toInspectionMap(result.files) },
		gaps,
	)
	return { dependencies, gaps }
}

test("Swift locks match full addresses, versions, revisions and a unique module", () => {
	expect(swiftRepository(link)).toBe(VAPOR_PACKAGE_NAME)
	expect(swiftRepository("fork/vapor")).not.toBe(VAPOR_PACKAGE_NAME)
	for (const bad of ["https://x@github.com/org/repo", "github.com/a/b/c", "a/..", "a/b?token=x"]) {
		expect(swiftRepository(bad)).toBeUndefined()
	}
	// Preserve v1 pins and reject head-only entries even with the right repository name.
	const legacy = JSON.stringify({ version: 1, object: { pins: [{ repositoryURL: link, state: pin.state }] } })
	expect(readSwiftPins(legacy)?.get(VAPOR_PACKAGE_NAME)?.version).toBe("4.0.0")
	expect(swiftModules(VAPOR_PACKAGE_NAME)).toContain("Vapor")
	const { dependencies, gaps } = loadPackages([pin])
	expect(gaps).toEqual([])
	expect(dependencies[0]).toMatchObject({ packageName: VAPOR_PACKAGE_NAME, lockCommit: rev, declarationLine: 2 })
	expect(dependencies[0]?.packageCallSites).toContainEqual(expect.objectContaining({ api: "Client.fetch", line: 2 }))
})

test("an incompatible release, branch, fork or conflicting pin leaves a gap", () => {
	const pins = [
		[{ ...pin, state: { version: "5.0.0" } }],
		[{ ...pin, state: { branch: "main", revision: rev } }],
		[{ ...pin, state: { revision: rev } }],
		[{ ...pin, location: "https://github.com/fork/vapor" }],
		[pin, { ...pin, state: { version: "4.1.0" } }],
	]
	for (const entries of pins) {
		const { dependencies, gaps } = loadPackages(entries)
		expect(dependencies).toHaveLength(0)
		expect(gaps).not.toHaveLength(0)
	}
})

test("a second workspace lock cannot override conflicting or unreadable evidence", () => {
	const exact = manifest.replace("from:", "exact:")
	const lock = (version: string) => JSON.stringify({ version: 2, pins: [{ ...pin, state: { ...pin.state, version } }] })
	expect(loadPackages([pin], exact, lock("4.0.0")).dependencies).toHaveLength(1)
	// Reject the lock even if the direct declaration has the desired release.
	for (const otherLock of ["{", lock("4.2.0")]) {
		const { dependencies, gaps } = loadPackages([pin], exact, otherLock)
		expect(dependencies).toHaveLength(0)
		expect(gaps.length).toBeGreaterThan(0)
	}
})

test("tag aliases must agree and pod metadata must identify its release", () => {
	const tag = (name: string, sha: string) => ({ name, commit: { sha } })
	const tags = swiftTags([tag("1.0.0", rev), tag("v1.0.0", "b".repeat(40)), tag("v2.0.0", rev), tag("main", rev)])
	expect([...tags.keys()]).toEqual(["2.0.0"])
	expect(swiftVersion(rev)).toBeUndefined()
	const spec = JSON.stringify({ name: "Widget", version: "2.0.0", source: { git: link, tag: "v2.0.0" } })
	// Require the verified podspec source.
	expect(verifiedPodSource("Widget", "2.0.0", spec)?.repository).toBe(VAPOR_PACKAGE_NAME)
	expect(verifiedPodSource("Other", "2.0.0", spec)).toBeUndefined()
})

test("private reads skip unknown coordinates and continue after a public outage", async () => {
	const { dependencies } = loadPackages([pin])
	const known = dependencies[0]!
	const calls: string[] = []
	const packageChangeRead: PackageChangeRead = {
		metadata: new Map(),
		isPrivate: true,
		save: async () => {},
		loadSwiftEvidence: async (packageName) => {
			calls.push(packageName)
			if (packageName === VAPOR_PACKAGE_NAME) {
				throw Error("Unavailable")
			}
			return {
				latestStablePackageVersion: "4.0.0",
				packageMetadataByVersion: { "4.0.0": {} },
				publishedAtByPackageVersion: {},
				changes: [],
				archived: false,
				url: "https://" + packageName,
				swiftCommits: { "4.0.0": rev },
			}
		},
	}
	// Neither a private fork nor its identity can reach the outside.
	const packageCoverageGaps: PackageCoverageGap[] = []
	const names = [VAPOR_PACKAGE_NAME, "github.com/hidden-org/vapor", "github.com/apple/swift-nio"]
	const result = await loadRegistryPackageChanges({
		packageRegistry: createSwiftRegistry(packageChangeRead),
		packageChangeRead,
		dependencies: names.map((packageName) => ({ ...known, packageName })),
		packageCoverageGaps,
	})
	expect(calls.sort()).toEqual([names[2]!, VAPOR_PACKAGE_NAME])
	expect(result.hasEvidence).toBeTrue()
	expect(JSON.stringify(packageCoverageGaps)).not.toContain("hidden-org")
})

test("a tag redirect cannot name an unproved fork and cancellation stops the first request", async () => {
	const calls: string[] = []
	const send = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url) => {
		calls.push(new URL(url).pathname)
		return new Response(null, { status: 302, headers: { location: "https://api.github.com/repos/other/vapor/tags" } })
	})
	// Use the real GitHub reader with a local credential and transport.
	const token = spyOn(githubSettings, "readGitHubPublicToken").mockReturnValue("test")
	try {
		const read: PackageChangeRead = { metadata: new Map(), isPrivate: true, save: async () => {} }
		await expect(createSwiftRegistry(read).readEvidence(VAPOR_PACKAGE_NAME, [])).rejects.toThrow()
		expect(calls.length).toBeGreaterThan(0)
		expect(new Set(calls)).toEqual(new Set(["/repos/vapor/vapor/tags"]))
		// Refuse cancellation and unlisted private packages before sending even a single page.
		calls.length = 0
		await expect(createSwiftRegistry(read, AbortSignal.abort()).readEvidence(VAPOR_PACKAGE_NAME, [])).rejects.toThrow()
		await expect(createSwiftRegistry(read).readEvidence("github.com/other/vapor", [])).rejects.toThrow()
		expect(calls).toEqual([])
	} finally {
		// Restore the authenticated reader after this isolated test.
		token.mockRestore()
		send.mockRestore()
	}
})

test("tag, release and changelog reads use one verified GitHub coordinate", async () => {
	const calls: string[] = []
	const reader = createGitHubRepositoryReader({
		isInstalled: true,
		fetchUrl: async (url) => {
			const path = new URL(url).pathname
			calls.push(path)
			if (path.endsWith("/tags")) {
				return Response.json([
					{ name: "v4.0.0", commit: { sha: rev } },
					{ name: "4.2.0", commit: { sha: "b".repeat(40) } },
				])
			}
			if (path.endsWith("/releases")) {
				return Response.json([
					{
						tag_name: "4.2.0",
						name: "Release",
						published_at: "2026-10-01T00:00:00Z",
						draft: false,
						prerelease: false,
						body: "Added Client.fetch options.",
					},
				])
			}
			if (path === "/repos/vapor/vapor") {
				return Response.json({
					id: 1,
					name: "vapor",
					owner: { login: "vapor" },
					full_name: "vapor/vapor",
					default_branch: "main",
					private: false,
					archived: false,
					description: null,
					homepage: null,
					html_url: link,
				})
			}
			return new Response("", { status: 404 })
		},
	})
	const evidence = await swiftReleaseEvidence({
		name: VAPOR_PACKAGE_NAME,
		coordinate: VAPOR_PACKAGE_NAME,
		ecosystem: "swift",
		reader,
		asOf: new Date("2026-12-01"),
	})
	expect(evidence.changes.map((note) => note.version)).toContain("4.2.0")
	// Withhold an upgrade when every release is undated or newer than the read.
	const historical = await swiftReleaseEvidence({
		name: VAPOR_PACKAGE_NAME,
		coordinate: VAPOR_PACKAGE_NAME,
		ecosystem: "swift",
		reader,
		asOf: new Date("2026-01-01"),
	})
	expect(historical.latestStablePackageVersion).toBe("")
	expect(calls.every((path) => path.startsWith("/repos/vapor/vapor"))).toBeTrue()
})

test("bind a pod subspec to its verified module without following another pod's local override", async () => {
	const files = new Map([
		["Podfile", "pod 'Mail/Core', '~> 2.0'\npod 'Local', :path => '../Local'"],
		[
			"Podfile.lock",
			"PODS:\n  - Mail/Core (2.4.1)\n  - Local (1.0.0)\n\nDEPENDENCIES:\n  - Mail/Core (~> 2.0)\n\nEXTERNAL SOURCES:\n  Local:\n    :path: ../Local",
		],
		["App/Send.swift", "import Postal\nfunc send(){ Postal.Outbox.send() }"],
	])
	const parsed = sourceReaderResult.parse(runSourceReader(files, "upgrades"))
	const usage = {
		...parsed,
		unreadPaths: parsed.unreadPaths.map((row) => row.path),
		map: toInspectionMap(parsed.files),
	}
	const gaps: PackageCoverageGap[] = []
	const dependencies = readSwiftDependencies(files, usage, gaps)
	expect(dependencies.map((row) => row.packageName)).toEqual(["Mail/Core"])
	expect(dependencies[0]?.installedPackageVersion).toBe("2.4.1")
	// A matching import can never turn an unknown private pod into a public probe.
	let requests = 0
	const read = { isPrivate: true, metadata: new Map<string, string>(), save: async () => {} }
	const spec = async () => {
		requests++
		return { repository: "github.com/acme/mailer", module: "Postal" }
	}
	// Prove the unknown pod triggers no request.
	await bindPodImports(usage, dependencies, read, gaps, undefined, spec)
	expect(requests).toBe(0)
	expect(dependencies[0]?.packageCallSites).toEqual([])
	// Use an explicit module in verified public metadata, distinct from both the repository and the pod.
	await bindPodImports(usage, dependencies, { ...read, isPrivate: false }, gaps, undefined, spec)
	expect(requests).toBe(1)
	expect(dependencies[0]?.packageCallSites).toMatchObject([{ filePath: "App/Send.swift", line: 2 }])
})

test("share podspecs only within one authorized Inspection and release", async () => {
	let requests = 0
	const load = async () => {
		requests++
		return { repository: "github.com/acme/mailer", module: "Postal" }
	}
	// Share the pending request across two verified subspecs.
	const read = createPodSourceReader(load)
	const both = await Promise.all(["Mail/Core", "Mail/UI"].map((name) => read(name, "2.0.0", () => true)))
	expect(both[0]?.module).toBe("Postal")
	expect(both[1]).toEqual(both[0])
	expect(requests).toBe(1)
	// Reject a denied read even after a public lookup has finished.
	expect(await read("Mail", "2.0.0", () => false)).toBeUndefined()
	expect(requests).toBe(1)
	await read("Mail", "2.1.0", () => true)
	await createPodSourceReader(load)("Mail", "2.0.0", () => true)
	expect(requests).toBe(3)
})

test("conflicting Swift pins never select a version by file order", () => {
	const other = { location: link, state: { version: "4.1.1", revision: "a".repeat(40) } }
	const original = { location: link, state: { version: "4.0.0", revision: rev } }
	for (const pins of [
		[original, other],
		[other, original],
		[original, other, original],
	]) {
		const resolved = readSwiftPins(JSON.stringify({ version: 3, pins }))
		expect(resolved?.has(VAPOR_PACKAGE_NAME)).toBeTrue()
		expect(resolved?.get(VAPOR_PACKAGE_NAME)).toBeUndefined()
	}
})

test("preserve pod versions, pessimistic bounds and custom index exclusions", () => {
	const files = new Map([
		["Podfile", "pod('Short', '~> 0.1')\npod 'Patch', '~> 0.1.1'\npod 'Hidden'\npod 'Good', '~> 0.1.1'"],
		[
			"Podfile.lock",
			"PODS:\n  - Short (0.8)\n  - Patch (0.2.0)\n  - Hidden (1.0.0)\n  - Good (0.1.2)\nSPEC REPOS:\n  trunk:\n    - Short\n    - Patch\n    - Good\n  private:\n    - Hidden",
		],
	])
	const result = sourceReaderResult.parse(runSourceReader(files, "upgrades"))
	const gaps: PackageCoverageGap[] = []
	// Verify public matches even when the same lock contains a private pod.
	const dependencies = readSwiftDependencies(
		files,
		{ ...result, unreadPaths: [], map: toInspectionMap(result.files) },
		gaps,
	)
	expect(dependencies.map((row) => [row.packageName, row.installedPackageVersion])).toEqual([
		["Short", "0.8"],
		["Good", "0.1.2"],
	])
	expect(gaps.length).toBeGreaterThan(0)
})

test("retry failed podspec requests on the next check", async () => {
	let attempts = 0
	const read = createPodSourceReader(async () => {
		if (++attempts === 1) {
			throw new Error("timeout")
		}
		return { repository: "github.com/acme/mail", module: "Mail" }
	})
	// Discard the rejected request before trying again.
	await expect(read("Mail", "1.0.0", () => true)).rejects.toThrow("timeout")
	expect((await read("Mail", "1.0.0", () => true))?.module).toBe("Mail")
})

test("reject a lock that omits the exact declared Swift repository", () => {
	const exact = manifest.replace("from:", "exact:")
	for (const entries of [[], [{ ...pin, location: "https://github.com/fork/vapor" }]]) {
		const { dependencies, gaps } = loadPackages(entries, exact)
		expect(dependencies).toHaveLength(0)
		expect(gaps[0]?.packageCoverageReason).toContain("release pin")
	}
})

test("distinguish module calls from shadowing parameters and local bindings", () => {
	const code = [
		"import Vendor",
		"func local(_ Vendor: Client) { Vendor.run() }",
		"func real() { Vendor.run() }",
		"func scoped() { let Vendor = Client()\n Vendor.run() }",
		"func after() { Vendor.run() }",
	].join("\n")
	// Retain the genuine module calls on either side of a local declaration.
	const files = new Map([["Sources/Run.swift", code]])
	const result = sourceReaderResult.parse(runSourceReader(files, "upgrades"))
	expect(result.packageCallSites.map((site) => site.line)).toEqual([3, 6])
})

test("report all affected imports when a Swift file exceeds the call limit", () => {
	const code = "import Vapor\nimport Logging\nfunc run() {\n" + "Vapor.run()\n".repeat(4096) + "Logging.log()\n}"
	const files = new Map([
		["Package.swift", manifest],
		["Package.resolved", JSON.stringify({ version: 3, pins: [pin] })],
		["Sources/App/Run.swift", code],
	])
	// Report the last import even when the reader stops before its first use.
	const result = sourceReaderResult.parse(runSourceReader(files, "upgrades"))
	expect(result.incompletePackages.map((row) => row.packageName).sort()).toEqual(["Logging", "Vapor"])
	const gaps: PackageCoverageGap[] = []
	const dependencies = readSwiftDependencies(
		files,
		{ ...result, unreadPaths: [], map: toInspectionMap(result.files) },
		gaps,
	)
	expect(dependencies[0]?.isPackageCallCoverageIncomplete).toBeTrue()
	expect(gaps.some((gap) => gap.filePath === "Sources/App/Run.swift")).toBeTrue()
})
