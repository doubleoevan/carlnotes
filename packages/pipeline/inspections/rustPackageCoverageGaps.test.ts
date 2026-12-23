// check the gaps that a crates.io outage, a missing crate, an unexpected reply and a missing version leave in a report
import { afterEach, beforeEach, expect, test } from "bun:test"
import { files as npmFiles } from "./packageChangeTestFixtures"
import {
	endRustRegistryTest,
	readRustPackageReport,
	startRustRegistryTest,
	stubCratesIo,
	toAskedCrateNames,
	toCargoLock,
	toCargoManifest,
	toCrateMetadata,
	toCratesIoPackage,
	toRustEvidenceReader,
} from "./rustPackageTestFixtures"

beforeEach(startRustRegistryTest)
afterEach(endRustRegistryTest)

test("a crates.io outage costs one crate's retries, leaves one reason and still ends with a report", async () => {
	// an npm package beside a Cargo package of two crates, one of them with the npm package's name
	const snapshotFiles = new Map([
		...npmFiles,
		["rust/Cargo.toml", toCargoManifest("tea", "[dependencies]", 'pages = "1"', 'kettle = "1"')],
		["rust/src/main.rs", "fn main() {\n    pages::page();\n    kettle::boil();\n}\n"],
	])
	const cargoLock = toCargoLock([
		{ name: "tea", version: "0.1.0", dependencies: ["kettle", "pages"] },
		toCratesIoPackage("kettle", "1.2.3"),
		toCratesIoPackage("pages", "1.0.0"),
	])
	const packageMetadata: [string, string][] = [
		["rust/Cargo.lock", cargoLock],
		["package-lock.json", JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } })],
	]

	// crates.io stays down past its retries
	const cratesIoRequests = stubCratesIo(() => new Response("unavailable", { status: 503 }))
	const { packageChanges, packageCoverageGaps, fixGuidanceByActionId, unfinishedSubjects } =
		await readRustPackageReport({
			snapshotFiles,
			packageMetadata,
		})

	// the npm package of the same name keeps its change and its Fix Prompt, and the report is graded on it
	expect(packageChanges.map((packageChange) => [packageChange.ecosystem ?? "npm", packageChange.packageName])).toEqual([
		["npm", "pages"],
	])
	expect(fixGuidanceByActionId[packageChanges[0]?.packageChangeActionId ?? ""]).toContain("pages")
	expect(Object.keys(fixGuidanceByActionId)).toHaveLength(1)
	expect(unfinishedSubjects).toEqual([])

	// only the first crate was asked about, five times, and both crates have the one reason
	expect(new Set(toAskedCrateNames(cratesIoRequests)).size).toBe(1)
	expect(cratesIoRequests).toHaveLength(5)
	const packageCoverageReason = "Couldn’t read the package metadata from crates.io."
	expect(packageCoverageGaps).toEqual([
		{ packageName: "pages", packageCoverageReason },
		{ packageName: "kettle", packageCoverageReason },
	])
})

test("a repository of Rust alone leaves Stack health unfinished after an outage", async () => {
	stubCratesIo(() => new Response("unavailable", { status: 503 }))
	const { packageChanges, packageCoverageGaps, unfinishedSubjects } = await readRustPackageReport()
	expect(packageChanges).toEqual([])
	expect(new Set(packageCoverageGaps.map((gap) => gap.packageCoverageReason))).toEqual(
		new Set(["Couldn’t read the package metadata from crates.io."]),
	)
	expect(unfinishedSubjects).toEqual(["stackHealth"])
})

test("a crate that crates.io does not list or returns in another shape leaves a gap of its own, with no retry", async () => {
	const cratesIoRequests = stubCratesIo((crateName) => {
		// one crate is missing, one has an unexpected shape and one is listed
		if (crateName === "kettle") {
			return new Response("not found", { status: 404 })
		}
		if (crateName === "reqwest") {
			return Response.json({ crate: { id: "reqwest" }, versions: "none" })
		}
		return Response.json(toCrateMetadata(crateName, [{ version: "1.0.99", publishedAt: "2026-01-01T00:00:00Z" }]))
	})

	// each crate is asked about once, and the listed crate leaves the report graded
	const { packageCoverageGaps, unfinishedSubjects } = await readRustPackageReport()
	expect(toAskedCrateNames(cratesIoRequests)).toEqual(["kettle", "reqwest", "cc"])
	expect(packageCoverageGaps).toEqual([
		{ packageName: "kettle", packageCoverageReason: "crates.io did not list this crate." },
		{ packageName: "reqwest", packageCoverageReason: "Couldn’t parse the crates.io metadata." },
	])
	expect(unfinishedSubjects).toEqual([])
})

test("an installed version that crates.io does not list has a gap and no change", async () => {
	const loadRustEvidence = toRustEvidenceReader({
		kettle: {
			latestStablePackageVersion: "1.3.0",
			packageMetadataByVersion: { "1.3.0": {} },
			publishedAtByPackageVersion: { "1.3.0": "2026-05-01T00:00:00Z" },
		},
	})
	const { packageChanges, packageCoverageGaps } = await readRustPackageReport({ loadRustEvidence })
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toContainEqual({
		packageName: "kettle",
		packageCoverageReason: "The installed version 1.2.3 is missing from crates.io.",
	})
})
