// check what Tech Stack reports for the crates of a Cargo package: the changes and their Fix Prompts
import { afterEach, beforeEach, expect, test } from "bun:test"
import { toGoSum } from "./goModuleTestFixtures"
import { packageChangeCandidates } from "./packageChangeCandidates"
import { dependency as npmDependency, files as npmFiles, source as npmSource } from "./packageChangeTestFixtures"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import {
	endRustRegistryTest,
	readRustPackageReport,
	startRustRegistryTest,
	stubCratesIo,
	toAskedCrateNames,
	toCargoLock,
	toCargoManifest,
	toCratesIoPackage,
	toCratesIoResponse,
	toRustEvidenceReader,
	YANKED_KETTLE_RELEASE,
} from "./rustPackageTestFixtures"
import type { RustEvidenceReader } from "./rustRegistry"
import { verifyPackageChanges } from "./verifyPackageChanges"

beforeEach(startRustRegistryTest)
afterEach(endRustRegistryTest)

// a program that calls the function that the release's note names
const KETTLE_MAIN_TEXT = "use kettle::Kettle;\n\nfn main() {\n    let kettle = Kettle::new();\n    kettle.boil();\n}\n"

test("a release that adds to a called function reports an adoption with the Cargo commands that move to it", async () => {
	const { packageChanges, packageCoverageGaps, fixGuidanceByActionId, inspectionFindings } =
		await readRustPackageReport({
			loadRustEvidence: toRustEvidenceReader(),
		})
	expect(packageCoverageGaps).toEqual([])
	expect(packageChanges).toMatchObject([
		{
			ecosystem: "cargo",
			packageName: "kettle",
			installedPackageVersion: "1.2.3",
			targetPackageVersion: "1.3.0",
			packageChangeKinds: ["New features"],
			packageChangeSummary: "- Add a timeout to `Kettle::boil`",
			packageEvidenceUrl: "https://github.com/example/kettle/releases/tag/v1.3.0",
			declaringWorkspacePaths: ["crates/api"],
			declarationPath: "Cargo.toml",
			isPackageMigrationPlanRequired: false,
		},
	])

	// the change cites only the call that the note names
	const [featureAdoption] = packageChanges
	expect(featureAdoption?.packageCallSites).toMatchObject([{ filePath: "crates/api/src/main.rs", line: 6 }])
	expect(inspectionFindings).toMatchObject([
		{ filePath: "crates/api/src/main.rs", focusLine: 6, findingType: "adoptPackageFeature" },
	])

	// the fix names the inherited requirement's line in the root manifest, the commands, the folder and the cited line
	expect(fixGuidanceByActionId[featureAdoption?.packageChangeActionId ?? ""]).toBe(
		[
			"Move kettle to 1.3.0",
			"- Add a timeout to `Kettle::boil`",
			"https://github.com/example/kettle/releases/tag/v1.3.0",
			"The requirement at `Cargo.toml:8` allows 1.3.0. In `crates/api`, run `cargo update -p kettle@1.2.3 --precise 1.3.0`, `cargo check` and `cargo test`.",
			"crates/api/src/main.rs:6",
		].join("\n"),
	)
})

test("a requirement that does not allow the release changes first, and a package with no Rust version is told what the release needs", async () => {
	const snapshotFiles = new Map([
		["Cargo.toml", toCargoManifest("api", "[dependencies]", 'kettle = "~1.2"')],
		["src/main.rs", KETTLE_MAIN_TEXT],
	])
	const cargoLock = toCargoLock([
		{ name: "api", version: "0.1.0", dependencies: ["kettle"] },
		toCratesIoPackage("kettle", "1.2.3"),
	])
	const loadRustEvidence = toRustEvidenceReader({
		kettle: { packageMetadataByVersion: { "1.2.3": {}, "1.3.0": { engines: { rust: "1.85" } } } },
	})
	const { packageChanges, fixGuidanceByActionId } = await readRustPackageReport({
		snapshotFiles,
		packageMetadata: [["Cargo.lock", cargoLock]],
		loadRustEvidence,
	})

	// a package that names no Rust version rules no release out
	expect(packageChanges).toMatchObject([{ packageName: "kettle", targetPackageVersion: "1.3.0" }])
	const fixGuidance = fixGuidanceByActionId[packageChanges[0]?.packageChangeActionId ?? ""]
	expect(fixGuidance).toContain(
		"Change the requirement at `Cargo.toml:7` to allow 1.3.0 first. In the repository root, run `cargo update -p kettle@1.2.3 --precise 1.3.0`, `cargo check` and `cargo test`.",
	)
	expect(fixGuidance).toContain("kettle 1.3.0 needs Rust 1.85 or later, and this package names no Rust version.")
})

test("a fix names the line of every requirement that declares the crate", async () => {
	const cargoLock = toCargoLock([
		{ name: "api", version: "0.1.0", dependencies: ["kettle"] },
		toCratesIoPackage("kettle", "1.2.3"),
	])
	for (const [cargoRequirement, requirementStep] of [
		["1.2", "The requirements at `Cargo.toml:7` and `Cargo.toml:10` allow 1.3.0."],
		["~1.2", "Change the requirements at `Cargo.toml:7` and `Cargo.toml:10` to allow 1.3.0 first."],
	]) {
		// the program and its build script declare the crate
		const kettleDeclaration = `kettle = "${cargoRequirement}"`
		const dependencyLines = ["[dependencies]", kettleDeclaration, "", "[build-dependencies]", kettleDeclaration]
		const snapshotFiles = new Map([
			["Cargo.toml", toCargoManifest("api", ...dependencyLines)],
			["src/main.rs", KETTLE_MAIN_TEXT],
		])
		const { packageChanges, fixGuidanceByActionId } = await readRustPackageReport({
			snapshotFiles,
			packageMetadata: [["Cargo.lock", cargoLock]],
			loadRustEvidence: toRustEvidenceReader(),
		})
		expect(fixGuidanceByActionId[packageChanges[0]?.packageChangeActionId ?? ""]).toContain(requirementStep)
	}
})

test("a release that needs a newer Rust than the project declares is not recommended", async () => {
	// the workspace declares Rust 1.80. a release that needs 1.80.0 fits, and one that needs 1.81 does not
	const toKettleEvidenceReader = (requiredRustVersion: string): RustEvidenceReader =>
		toRustEvidenceReader({
			kettle: { packageMetadataByVersion: { "1.2.3": {}, "1.3.0": { engines: { rust: requiredRustVersion } } } },
		})
	const fittingReport = await readRustPackageReport({ loadRustEvidence: toKettleEvidenceReader("1.80.0") })
	expect(fittingReport.packageChanges).toMatchObject([{ packageName: "kettle", targetPackageVersion: "1.3.0" }])
	expect(Object.values(fittingReport.fixGuidanceByActionId).join("\n")).not.toContain("needs Rust")

	// the release stays out of the list
	const newerRustReport = await readRustPackageReport({ loadRustEvidence: toKettleEvidenceReader("1.81") })
	expect(newerRustReport.packageChanges).toEqual([])
	expect(newerRustReport.inspectionFindings).toEqual([])
})

// the evidence of reqwest, which the workspace declares under the code name http and installs at 0.12.4. the target
// release adds to a function that the api member calls. a later release, if given, needs Rust 1.90
function toReqwestEvidenceReader(targetVersion: string, laterVersion?: string): RustEvidenceReader {
	const laterMetadata = laterVersion ? { [laterVersion]: { engines: { rust: "1.90" } } } : {}
	const laterPublishedAt = laterVersion ? { [laterVersion]: "2026-06-01T00:00:00Z" } : {}
	return toRustEvidenceReader({
		reqwest: {
			latestStablePackageVersion: laterVersion ?? targetVersion,
			packageMetadataByVersion: { "0.12.4": {}, [targetVersion]: {}, ...laterMetadata },
			publishedAtByPackageVersion: {
				"0.12.4": "2026-01-01T00:00:00Z",
				[targetVersion]: "2026-05-01T00:00:00Z",
				...laterPublishedAt,
			},
			changes: [
				{
					version: targetVersion,
					text: "- Add a timeout to `Client::new`",
					url: `https://github.com/example/reqwest/releases/tag/v${targetVersion}`,
				},
			],
		},
	})
}

test("a renamed dependency's release is recommended below a newer release that needs a newer Rust", async () => {
	// the workspace declares Rust 1.80, so 0.12.5 is the release to move to and 0.12.6 stays the latest stable one
	const { packageChanges, fixGuidanceByActionId } = await readRustPackageReport({
		loadRustEvidence: toReqwestEvidenceReader("0.12.5", "0.12.6"),
	})
	const featureAdoption = packageChanges.find(({ packageName }) => packageName === "reqwest")
	expect(featureAdoption).toMatchObject({
		installedPackageVersion: "0.12.4",
		targetPackageVersion: "0.12.5",
		latestStablePackageVersion: "0.12.6",
		packageChangeKinds: ["New features"],
		packageEvidenceUrl: "https://github.com/example/reqwest/releases/tag/v0.12.5",
		declarationPath: "Cargo.toml",
		isPackageMigrationPlanRequired: false,
	})

	// the change cites the call through the code name http, and the fix names the crate by its package name
	expect(featureAdoption?.packageCallSites).toMatchObject([{ filePath: "crates/api/src/main.rs", line: 7 }])
	expect(fixGuidanceByActionId[featureAdoption?.packageChangeActionId ?? ""]).toContain(
		"The requirement at `Cargo.toml:9` allows 0.12.5. In `crates/api`, run `cargo update -p reqwest@0.12.4 --precise 0.12.5`, `cargo check` and `cargo test`.",
	)
})

test("a 0.x release with another minor number needs a migration plan and a changed requirement", async () => {
	// Cargo counts 0.13.0 as a breaking release for code that uses 0.12.4, and the requirement 0.12 does not allow it
	const { packageChanges, fixGuidanceByActionId, inspectionFindings } = await readRustPackageReport({
		loadRustEvidence: toReqwestEvidenceReader("0.13.0"),
	})
	const featureAdoption = packageChanges.find(({ packageName }) => packageName === "reqwest")
	expect(featureAdoption).toMatchObject({ targetPackageVersion: "0.13.0", isPackageMigrationPlanRequired: true })
	expect(fixGuidanceByActionId[featureAdoption?.packageChangeActionId ?? ""]).toContain(
		"Change the requirement at `Cargo.toml:9` to allow 0.13.0 first.",
	)
	expect(inspectionFindings.find(({ focusLine }) => focusLine === 7)).toMatchObject({
		filePath: "crates/api/src/main.rs",
		findingType: "adoptPackageFeature",
		fixEffort: "large",
	})
})

test("a release published after the Inspection's time or yanked is not recommended", async () => {
	const laterReleaseReader = toRustEvidenceReader({
		kettle: { publishedAtByPackageVersion: { "1.2.3": "2026-01-01T00:00:00Z", "1.3.0": "2026-12-02T00:00:00Z" } },
	})
	expect((await readRustPackageReport({ loadRustEvidence: laterReleaseReader })).packageChanges).toEqual([])
	const yankedReleaseReader = toRustEvidenceReader({
		kettle: {
			packageMetadataByVersion: {
				"1.2.3": {},
				"1.3.0": { deprecated: "Release yanked on crates.io", isRetracted: true },
			},
		},
	})
	expect((await readRustPackageReport({ loadRustEvidence: yankedReleaseReader })).packageChanges).toEqual([])
})

test("an installed release that is yanked gets a review at its declaration, even with no call", async () => {
	const yankedMetadata = { deprecated: "Release yanked on crates.io", isRetracted: true }
	const { packageChanges, inspectionFindings } = await readRustPackageReport({
		loadRustEvidence: toRustEvidenceReader({ cc: { packageMetadataByVersion: { "1.0.99": yankedMetadata } } }),
	})
	const yankedChange = packageChanges.find(({ packageName }) => packageName === "cc")
	expect(yankedChange).toMatchObject({
		ecosystem: "cargo",
		packageChangeKinds: ["Deprecations"],
		packageChangeSummary: "cc 1.0.99 is yanked.",
		packageEvidenceUrl: "https://crates.io/crates/cc/1.0.99",
		packageCallSites: [],
	})

	// the review cites the line of the member's manifest that declares the crate
	const apiFinding = inspectionFindings.find(({ filePath }) => filePath === "crates/api/Cargo.toml")
	expect(apiFinding).toMatchObject({ symbolName: "cc", focusLine: 16, findingType: "reviewPackageChange" })
	expect(apiFinding?.fix).toContain("fits the repository’s Rust version")
	expect(apiFinding?.fix).toContain("Run `cargo check` and `cargo test`.")
})

test("a crate with no call and a version to move to names the Cargo commands at its declaration", () => {
	const crateDependency: PackageDependency = {
		...npmDependency,
		ecosystem: "cargo",
		workspace: "crates/api",
		packageCallSites: [],
		cargoDeclarations: [{ filePath: "crates/api/Cargo.toml", line: 7, requirement: "1.0" }],
		declarationLine: 7,
		workspaceCheckCommands: ["cargo check"],
	}

	// a row without a call names no version to move to yet, so the test adds one to the yanked release's row
	const yankedEvidence = {
		...npmSource,
		packageMetadataByVersion: { "1.0.0": { deprecated: "Yanked", isRetracted: true } },
		changes: [],
	}
	const orderedPackageChanges = packageChangeCandidates(crateDependency, yankedEvidence).map((packageChange) => ({
		...packageChange,
		targetPackageVersion: "1.1.0",
	}))
	const manifestText = toCargoManifest("api", "[dependencies]", 'pages = "1.0"')
	const { inspectionFindings } = verifyPackageChanges({
		orderedPackageChanges,
		dependencies: [crateDependency],
		snapshotFiles: new Map([["crates/api/Cargo.toml", manifestText]]),
		packageManifests: [],
	})

	// the review cites the requirement's line and names the command that moves the lock
	expect(inspectionFindings).toMatchObject([
		{
			filePath: "crates/api/Cargo.toml",
			focusLine: 7,
			fix: "pages 1.0.0 is yanked. Plan the migration before you upgrade. The requirement at `crates/api/Cargo.toml:7` allows 1.1.0. In `crates/api`, run `cargo update -p pages@1.0.0 --precise 1.1.0`, `cargo check`.",
		},
	])
})

test("a yanked release that links its replacement crate reports the replacement at the crate's calls", async () => {
	// crates.io lists the installed kettle as yanked with a link to samovar, and samovar as a current crate
	const cratesIoRequests = stubCratesIo(
		toCratesIoResponse({
			kettle: [YANKED_KETTLE_RELEASE],
			samovar: [{ version: "2.0.0", publishedAt: "2026-09-01T00:00:00Z", rustVersion: "1.75" }],
			reqwest: [{ version: "0.12.4", publishedAt: "2026-01-01T00:00:00Z" }],
			cc: [{ version: "1.0.99", publishedAt: "2026-01-01T00:00:00Z" }],
		}),
	)
	const { packageChanges, fixGuidanceByActionId, inspectionFindings } = await readRustPackageReport()
	const packageReplacement = packageChanges.find(({ packageName }) => packageName === "kettle")
	expect(packageReplacement).toMatchObject({
		ecosystem: "cargo",
		packageChangeKinds: ["Replacements"],
		packageChangeSummary: "Replace kettle with samovar",
		replacementPackageName: "samovar",
		replacementPackageVersion: "2.0.0",
		packageEvidenceUrl: "https://crates.io/crates/kettle",
	})
	expect(packageReplacement?.packageChangeReason).toBe(
		"Author deprecation: Release yanked on crates.io. samovar 2.0.0 was published 2026-09-01.",
	)

	// the finding starts at the first call, and the fix has no cargo update command
	expect(inspectionFindings.find(({ findingType }) => findingType === "replacePackage")).toMatchObject({
		filePath: "crates/api/src/main.rs",
		focusLine: 5,
	})
	const fixGuidance = fixGuidanceByActionId[packageReplacement?.packageChangeActionId ?? ""]
	expect(fixGuidance).toContain("Run `cargo check` and `cargo test`.")
	expect(fixGuidance).not.toContain("cargo update")
	expect(new Set(toAskedCrateNames(cratesIoRequests))).toEqual(new Set(["kettle", "samovar", "reqwest", "cc"]))
})

test("a crate keeps its own row, evidence, call sites and Fix Prompt beside a package of the same name in three other ecosystems", async () => {
	// one folder declares a package named pages to npm, PyPI and Cargo, and a Go module whose path ends with the name
	const snapshotFiles = new Map([
		...npmFiles,
		["pyproject.toml", '[project]\nrequires-python=">=3.12"\ndependencies=["pages>=1"]\n'],
		["app.py", "import pages\n\ndef load():\n    return pages.page()\n"],
		["go.mod", "module example.com/app\n\ngo 1.24\n\nrequire example.com/pages v1.0.0\n"],
		["main.go", 'package main\n\nimport "example.com/pages"\n\nfunc main() {\n\tpages.Page()\n}\n'],
		["Cargo.toml", toCargoManifest("app", "[dependencies]", 'pages = "1"')],
		["src/main.rs", "fn main() {\n    pages::page();\n}\n"],
	])
	const cargoLock = toCargoLock([
		{ name: "app", version: "0.1.0", dependencies: ["pages"] },
		toCratesIoPackage("pages", "1.0.0"),
	])
	const packageMetadata: [string, string][] = [
		["Cargo.lock", cargoLock],
		["package-lock.json", JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } })],
		["uv.lock", '[[package]]\nname="pages"\nversion="1.0.0"\nsource={registry="https://pypi.org/simple"}\n'],
		["go.sum", toGoSum("example.com/pages v1.0.0")],
	]

	// each registry has a later release whose note names the function that the folder's code calls
	const toPagesEvidence = (
		pageUrl: string,
		[installedVersion, targetVersion]: [string, string],
		functionName: string,
	): PackageReleaseEvidence => ({
		latestStablePackageVersion: targetVersion,
		packageMetadataByVersion: { [installedVersion]: {}, [targetVersion]: {} },
		publishedAtByPackageVersion: {
			[installedVersion]: "2026-01-01T00:00:00Z",
			[targetVersion]: "2026-05-01T00:00:00Z",
		},
		changes: [{ version: targetVersion, text: `Add iteration to ${functionName}`, url: `${pageUrl}/notes` }],
		url: pageUrl,
		archived: false,
	})
	const { packageChanges, packageCoverageGaps, fixGuidanceByActionId, inspectionFindings } =
		await readRustPackageReport({
			snapshotFiles,
			packageMetadata,
			loadRustEvidence: async () => toPagesEvidence("https://crates.io/crates/pages", ["1.0.0", "1.2.0"], "page"),
			loadOtherEvidence: async (packageName) =>
				packageName === "example.com/pages"
					? toPagesEvidence("https://pkg.go.dev/example.com/pages", ["v1.0.0", "v1.2.0"], "Page")
					: { ...toPagesEvidence("https://pypi.org/project/pages/", ["1.0.0", "1.2.0"], "page"), ecosystem: "pypi" },
		})
	expect(packageCoverageGaps).toEqual([])

	// one row for each ecosystem, each with the call of its own language
	const callSitesByEcosystem = Object.fromEntries(
		packageChanges.map((packageChange) => [
			packageChange.ecosystem ?? "npm",
			packageChange.packageCallSites.map(({ filePath, line }) => `${filePath}:${line}`),
		]),
	)
	expect(callSitesByEcosystem).toEqual({
		npm: ["src/export.ts:2"],
		go: ["main.go:6"],
		pypi: ["app.py:4"],
		cargo: ["src/main.rs:2"],
	})
	expect(inspectionFindings.map(({ filePath }) => filePath).sort()).toEqual([
		"app.py",
		"main.go",
		"src/export.ts",
		"src/main.rs",
	])

	// the Rust row links its declaration in Cargo.toml and crates.io, and only its Fix Prompt names a Cargo command
	const rustChange = packageChanges.find(({ ecosystem }) => ecosystem === "cargo")
	expect(rustChange).toMatchObject({
		packageName: "pages",
		declarationPath: "Cargo.toml",
		packageEvidenceUrl: "https://crates.io/crates/pages/notes",
	})
	for (const packageChange of packageChanges) {
		const fixGuidance = fixGuidanceByActionId[packageChange.packageChangeActionId ?? ""] ?? ""
		expect(fixGuidance.includes("cargo update -p pages@1.0.0 --precise 1.2.0")).toBe(
			packageChange.ecosystem === "cargo",
		)
	}
})
