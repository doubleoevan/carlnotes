// check what leaves the system for a private repository: the crates that crates.io is asked about, and the registry
// and git addresses in a Fix Prompt and a coverage reason
import { afterEach, beforeEach, expect, test } from "bun:test"
import {
	cargoWorkspaceLock,
	endRustRegistryTest,
	KETTLE_CALL,
	type RustPackageReport,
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

beforeEach(startRustRegistryTest)
afterEach(endRustRegistryTest)

// a package that depends on kettle alone
const teaFiles = new Map([
	["Cargo.toml", toCargoManifest("tea", "[dependencies]", 'kettle = "1"')],
	["src/main.rs", KETTLE_CALL],
])
const teaLock = toCargoLock([
	{ name: "tea", version: "0.1.0", dependencies: ["kettle"] },
	toCratesIoPackage("kettle", "1.2.3"),
])

test("a private repository asks crates.io only about a crate version that is on record as public", async () => {
	// every crate of the workspace is on crates.io at the version and checksum of the lock
	const publishedAt = "2026-01-01T00:00:00Z"
	const toResponse = toCratesIoResponse({
		kettle: [{ version: "1.2.3", publishedAt }],
		reqwest: [{ version: "0.12.4", publishedAt }],
		cc: [{ version: "1.0.99", publishedAt }],
	})
	const packageCoverageReason =
		"Carl skipped the crates.io lookup because he couldn’t confirm this crate version was public."

	// with nothing on record no request leaves, and each crate has the gap
	const firstRequests = stubCratesIo(toResponse)
	const firstReport = await readRustPackageReport({ isPrivate: true })
	expect(firstRequests).toEqual([])
	expect(firstReport.packageChanges).toEqual([])
	expect(firstReport.packageCoverageGaps).toEqual(
		["kettle", "reqwest", "cc"].map((packageName) => ({ packageName, packageCoverageReason })),
	)
	expect(firstReport.unfinishedSubjects).toEqual(["stackHealth"])

	// a private repository's own read puts nothing on record
	await readRustPackageReport({ isPrivate: true })
	expect(firstRequests).toEqual([])

	// a public repository's read of kettle alone puts that version on record
	await readRustPackageReport({ snapshotFiles: teaFiles, packageMetadata: [["Cargo.lock", teaLock]] })
	expect(toAskedCrateNames(firstRequests)).toEqual(["kettle"])

	// the private repository now asks about kettle and about no other crate
	const laterRequests = stubCratesIo(toResponse)
	const laterReport = await readRustPackageReport({ isPrivate: true })
	expect(toAskedCrateNames(laterRequests)).toEqual(["kettle"])
	expect(laterReport.packageCoverageGaps).toEqual(
		["reqwest", "cc"].map((packageName) => ({ packageName, packageCoverageReason })),
	)
	expect(laterReport.unfinishedSubjects).toEqual([])

	// an internal crate of the same name and version has another checksum, so its name stays inside
	const internalLock = cargoWorkspaceLock.replace(
		/(name = "kettle"\nversion = "1\.2\.3"\n.*\nchecksum = ")[0-9a-f]{8}/,
		"$1deadbeef",
	)
	expect(internalLock).not.toBe(cargoWorkspaceLock)
	const internalRequests = stubCratesIo(toResponse)
	const internalReport = await readRustPackageReport({
		isPrivate: true,
		packageMetadata: [["Cargo.lock", internalLock]],
	})
	expect(internalRequests).toEqual([])
	expect(internalReport.packageCoverageGaps).toContainEqual({ packageName: "kettle", packageCoverageReason })
})

test("a private repository asks about a replacement crate only if that crate is on record as public", async () => {
	const toResponse = toCratesIoResponse({
		kettle: [YANKED_KETTLE_RELEASE],
		samovar: [{ version: "2.0.0", publishedAt: "2026-09-01T00:00:00Z" }],
	})
	const readTeaReport = (isPrivate: boolean): Promise<RustPackageReport> =>
		readRustPackageReport({ snapshotFiles: teaFiles, packageMetadata: [["Cargo.lock", teaLock]], isPrivate })

	// put kettle on record with a public read of a crates.io that does not list samovar yet
	stubCratesIo(toCratesIoResponse({ kettle: [YANKED_KETTLE_RELEASE] }))
	await readTeaReport(false)

	// the private read asks about kettle, withholds the replacement and keeps the review of the yanked release
	const privateRequests = stubCratesIo(toResponse)
	const privateReport = await readTeaReport(true)
	expect(toAskedCrateNames(privateRequests)).toEqual(["kettle"])
	expect(privateReport.packageCoverageGaps).toContainEqual({
		packageName: "kettle",
		packageCoverageReason:
			"Carl skipped the crates.io lookup because he couldn’t confirm this replacement crate was public.",
	})
	expect(privateReport.packageChanges).toMatchObject([{ packageChangeSummary: "kettle 1.2.3 is yanked." }])

	// once a public read returned samovar, the private read asks about samovar too
	stubCratesIo(toResponse)
	await readTeaReport(false)
	const laterRequests = stubCratesIo(toResponse)
	const laterReport = await readTeaReport(true)
	expect(toAskedCrateNames(laterRequests)).toEqual(["kettle", "samovar"])
	expect(laterReport.packageChanges).toMatchObject([{ packageChangeSummary: "Replace kettle with samovar" }])
})

test("no Fix Prompt and no coverage reason holds an address of a private registry or a private git repository", async () => {
	const manifestText = toCargoManifest(
		"api",
		"[dependencies]",
		'kettle = "1.2"',
		'inner = { version = "1", registry = "corp" }',
		'fork = { git = "https://deploy:hunter2@git.corp.example/team/fork.git", branch = "main" }',
		'mirrored = "2"',
		"",
		"[registries.corp]",
		'index = "sparse+https://crates.corp.example/index/"',
	)
	const corpSource = "registry+https://crates.corp.example/index"
	const cargoLock = toCargoLock([
		{ name: "api", version: "0.1.0", dependencies: ["fork", "inner", "kettle", "mirrored"] },
		{ name: "fork", version: "0.3.0", source: "git+https://deploy:hunter2@git.corp.example/team/fork.git#abc123" },
		{ name: "inner", version: "1.4.0", source: corpSource },
		toCratesIoPackage("kettle", "1.2.3"),
		{ name: "mirrored", version: "2.0.1", source: corpSource },
	])
	const snapshotFiles = new Map([
		["Cargo.toml", manifestText],
		[".cargo/config.toml", '[registries.corp]\nindex = "sparse+https://crates.corp.example/index/"\n'],
		[
			"src/main.rs",
			"use kettle::Kettle;\n\nfn main() {\n    let kettle = Kettle::new();\n    kettle.boil();\n    inner::run();\n}\n",
		],
	])
	const { packageChanges, packageCoverageGaps, fixGuidanceByActionId, inspectionFindings } =
		await readRustPackageReport({
			snapshotFiles,
			packageMetadata: [["Cargo.lock", cargoLock]],
			isPrivate: true,
			loadRustEvidence: toRustEvidenceReader(),
		})

	// kettle is not on record as public, so a private repository has gaps alone. a public one has the adoption too
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps.map(({ packageName }) => packageName).sort()).toEqual([
		"fork",
		"inner",
		"kettle",
		"mirrored",
	])
	const publicReport = await readRustPackageReport({
		snapshotFiles,
		packageMetadata: [["Cargo.lock", cargoLock]],
		loadRustEvidence: toRustEvidenceReader(),
	})
	expect(publicReport.packageChanges).toMatchObject([{ packageName: "kettle", targetPackageVersion: "1.3.0" }])

	// nothing that a reader or a coding agent is given names the private hosts or the credential
	const deliveredText = JSON.stringify([
		packageCoverageGaps,
		fixGuidanceByActionId,
		inspectionFindings,
		publicReport.packageChanges,
		publicReport.packageCoverageGaps,
		publicReport.fixGuidanceByActionId,
		publicReport.inspectionFindings,
	])
	expect(deliveredText).not.toMatch(/corp\.example|hunter2|deploy:|sparse\+|registry\+|git\+/)
})
