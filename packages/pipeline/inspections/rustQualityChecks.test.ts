import { expect, test } from "bun:test"
import { finderEvidence } from "./findInspectionFindings"
import { collectInspectionFindingCandidates } from "./inspectionCandidates"
import { toFindingPass } from "./inspectionFindingPrompts"
import { limitSourceRead } from "./inspectionSourceRead"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { readQualityFileFacts } from "./qualityFileFacts"
import { isTraceableRustPackage, readRustPackageFacts } from "./rustPackageFacts"
import { toCargoManifest } from "./rustPackageTestFixtures"
import { readTestSource, runTestQualityChecks } from "./sourceReadTestFixtures"

const UNREACHED_OBSERVATION = "No static path from a known entry. Verify dynamic consumers."

// each lead as its check, its place and what the check observed
async function readLeadLabels(files: Map<string, string>): Promise<string[]> {
	const toLeadLabel = ({ checkName, path, line, checkObservation }: InspectionFindingCandidate<"quality">): string =>
		`${checkName} ${path}:${line} ${checkObservation}`
	return (await runTestQualityChecks(files)).map(toLeadLabel)
}

// a program, a library that stays off every registry and a library that a registry can receive
function toParcelWorkspace(): Map<string, string> {
	const apiDependencies = [
		"[dependencies]",
		'store = { path = "../store" }',
		'tokio = "1"',
		'serde = "1"',
		'chrono = "0.4"',
		'hex = "0.4"',
		'libz-sys = "1"',
		'openssl = { version = "0.10", features = ["vendored"] }',
		'rand = { version = "0.8", optional = true }',
		'tracing = "0.1"',
	]
	const mainLines = [
		"mod jobs;",
		"mod routes;",
		"mod table_reader;",
		"",
		"#[tokio::main]",
		"async fn main() {",
		'    println!("{} {}", store::count(), hex::encode(b"a"));',
		'    tracing::info!("started");',
		"    routes::list();",
		"    jobs::run();",
		"}",
		"",
	]
	const routeLines = [
		"use serde::Serialize;",
		"",
		"#[derive(Serialize)]",
		"pub struct Row;",
		"",
		"pub fn list() {}",
		"",
		"pub fn unused_route() {}",
		"",
		"pub fn find_late() {}",
		"",
		"/// Starts the tracker for a C caller.",
		"#[no_mangle]",
		'pub extern "C" fn parcel_start() {}',
		"",
		'#[export_name = "parcel_init"]',
		"/// Prepares the tracker.",
		'pub extern "C" fn init() {}',
		"",
		"#[unsafe(no_mangle)]",
		'pub extern "C" fn parcel_stop() {}',
		"",
		"#[wasm_bindgen]",
		"pub fn greet() {}",
		"",
		"/// Counts the rows.",
		"#[inline]",
		"#[must_use]",
		"pub fn unused_count() -> usize {",
		"    0",
		"}",
		"",
	]
	return new Map([
		["Cargo.toml", '[workspace]\nmembers = ["api", "store", "codec"]\n'],
		["api/Cargo.toml", toCargoManifest("api", ...apiDependencies)],
		["api/src/main.rs", mainLines.join("\n")],
		["api/src/jobs.rs", "pub fn run() {\n    crate::routes::find_late();\n}\n"],
		["api/src/routes.rs", routeLines.join("\n")],
		["api/src/table_reader.rs", 'include!("table.rs");\n'],
		["api/src/table.rs", "pub const ROWS: usize = 3;\n"],
		["api/src/legacy.rs", "pub fn old() {}\n"],
		["api/tests/ui/missing_field.rs", "fn main() {}\n"],
		["store/Cargo.toml", toCargoManifest("store", "publish = false")],
		["store/src/lib.rs", "mod rows;\npub use rows::count;\n"],
		["store/src/rows.rs", "pub fn count() -> usize {\n    0\n}\n\npub fn unused_rows() {}\n"],
		["codec/Cargo.toml", toCargoManifest("codec")],
		["codec/src/lib.rs", "pub mod frames;\n"],
		["codec/src/frames.rs", "pub fn encode() {}\n"],
		["codec/src/orphan.rs", "pub fn lost() {}\n"],
	])
}

test("Cleanup traces a Cargo workspace from the root files of its packages", async () => {
	const workspaceFiles = toParcelWorkspace()

	// a file under src that no module declares is unreached in a program and in a library. a file outside src is not a
	// lead, because a tool can read it by its path. a file that an include! names is reached
	const leadLabels = await readLeadLabels(workspaceFiles)
	expect(leadLabels.filter((leadLabel) => leadLabel.startsWith("noStaticCallers"))).toEqual([
		`noStaticCallers api/src/legacy.rs:1 ${UNREACHED_OBSERVATION}`,
		`noStaticCallers codec/src/orphan.rs:1 ${UNREACHED_OBSERVATION}`,
	])

	// a program's unused public function is a lead, and so is one with attributes that change no use. a function that
	// only macro tokens or a path with no use declaration name is used. a linker or a macro can use an item with any
	// other attribute. an included file and a library that a registry can receive report no unused export
	expect(leadLabels.filter((leadLabel) => leadLabel.startsWith("unusedExport"))).toEqual([
		"unusedExport api/src/routes.rs:8 unused_route",
		"unusedExport api/src/routes.rs:29 unused_count",
		"unusedExport store/src/rows.rs:5 unused_rows",
	])

	// the one crate that no file names is a lead at its declaration's line. a crate that only macro tokens, an attribute
	// or a derive name is used. an optional crate, a -sys crate and a crate with features can go unnamed
	expect(leadLabels.filter((leadLabel) => leadLabel.startsWith("declaredDependency"))).toEqual([
		"declaredDependency api/Cargo.toml:10 chrono",
	])
	expect(leadLabels).toHaveLength(6)
})

test("a private library with no program beside it reports no unused export", async () => {
	// code outside the selection can use the library, because no program of the selection is its one user
	const workspaceFiles = toParcelWorkspace()
	for (const path of [...workspaceFiles.keys()].filter((filePath) => filePath.startsWith("api/"))) {
		workspaceFiles.delete(path)
	}
	expect(await readLeadLabels(workspaceFiles)).toEqual([
		`noStaticCallers codec/src/orphan.rs:1 ${UNREACHED_OBSERVATION}`,
	])
})

test("a package's facts say who can use it and whether the map holds all of it", () => {
	const workspaceFiles = toParcelWorkspace()
	const sourceRead = readTestSource(workspaceFiles, "quality")
	const { rustPackagesByFolder, packageFoldersByRustPath } = readRustPackageFacts(sourceRead, workspaceFiles.keys())

	// the virtual workspace root is no package. a program has no outside user
	expect([...rustPackagesByFolder.keys()]).toEqual(["api", "codec", "store"])
	expect(rustPackagesByFolder.get("api")).toEqual({
		rootPaths: ["api/src/main.rs"],
		isImportableOutsideSelection: false,
		isFullyRead: true,
		hasUnresolvedImport: false,
		hasUnknownPackageUse: false,
		usedCodeNames: new Set(["hex", "store", "tokio", "tracing", "serde"]),
	})

	// a library that a registry can receive has outside users. a library that stays off every registry has none
	// beside a program
	expect(rustPackagesByFolder.get("codec")).toMatchObject({
		rootPaths: ["codec/src/lib.rs"],
		isImportableOutsideSelection: true,
	})
	expect(rustPackagesByFolder.get("store")).toMatchObject({
		rootPaths: ["store/src/lib.rs"],
		isImportableOutsideSelection: false,
	})
	expect(packageFoldersByRustPath.get("api/tests/ui/missing_field.rs")).toBe("api")
	expect(packageFoldersByRustPath.has("Cargo.toml")).toBe(false)

	// a map that leaves out one file of a package shows that package in part and every other package whole
	const visibleFiles = new Map(workspaceFiles)
	visibleFiles.delete("store/src/rows.rs")
	const visibleFacts = readRustPackageFacts(limitSourceRead(sourceRead, visibleFiles), visibleFiles.keys())
	expect([...visibleFacts.rustPackagesByFolder].map(([folder, { isFullyRead }]) => [folder, isFullyRead])).toEqual([
		["api", true],
		["codec", true],
		["store", false],
	])

	// only a package that the map shows whole can show what it leaves unused
	expect(isTraceableRustPackage(rustPackagesByFolder.get("store"))).toBe(true)
	expect(isTraceableRustPackage(visibleFacts.rustPackagesByFolder.get("store"))).toBe(false)
	expect(isTraceableRustPackage(undefined)).toBe(false)

	// a file keeps its package if the visible paths leave out the package's manifest
	visibleFiles.delete("store/Cargo.toml")
	const unlistedFacts = readRustPackageFacts(limitSourceRead(sourceRead, visibleFiles), visibleFiles.keys())
	expect(unlistedFacts.packageFoldersByRustPath.get("store/src/lib.rs")).toBe("store")
})

test("only a file whose unused exports can be reported lists names to search for", async () => {
	const workspaceFiles = toParcelWorkspace()
	const sourceRead = readTestSource(workspaceFiles, "quality")
	const { unusedExportNames } = await readQualityFileFacts({
		files: workspaceFiles,
		paths: [...workspaceFiles.keys()],
		sourceRead,
	})

	// a registry can receive codec, so other code can use its items. store stays off every registry
	expect(unusedExportNames.get("codec/src/orphan.rs")).toEqual(new Set())
	expect(unusedExportNames.get("store/src/rows.rs")).toEqual(new Set(["unused_rows"]))
})

test("a package that the map shows in part gets no unreached file and no unused export", async () => {
	// the pass sees the program without jobs.rs, the only caller of find_late
	const workspaceFiles = toParcelWorkspace()
	const visibleFiles = new Map(workspaceFiles)
	visibleFiles.delete("api/src/jobs.rs")
	const candidatesBySubject = await collectInspectionFindingCandidates({
		snapshotFiles: visibleFiles,
		sourceRead: readTestSource(workspaceFiles, "quality"),
		findingPass: toFindingPass("quality"),
	})

	// the packages that the pass sees whole keep their leads
	const cleanupLeadLabels = (candidatesBySubject.get("cleanup") ?? []).map(
		({ checkName, path }) => `${checkName} ${path}`,
	)
	expect(cleanupLeadLabels).toEqual(["noStaticCallers codec/src/orphan.rs", "unusedExport store/src/rows.rs"])
})

test("only a changed Cargo.toml checks its declarations against the whole pinned selection", async () => {
	const snapshotFiles = toParcelWorkspace()
	const { files, dependencyFiles } = finderEvidence({
		inspectionKind: "quality",
		scopedReads: true,
		snapshotFiles,
		selectedPaths: ["api/Cargo.toml"],
	})
	expect([...files.keys()]).toEqual(["api/Cargo.toml"])
	expect(dependencyFiles).toBe(snapshotFiles)

	// the files outside the changed selection show which declared crates the package names
	const candidatesBySubject = await collectInspectionFindingCandidates({
		snapshotFiles: files,
		dependencyFiles,
		sourceRead: readTestSource(snapshotFiles, "quality"),
		findingPass: toFindingPass("quality"),
	})
	const cleanupLeads = candidatesBySubject.get("cleanup") ?? []
	expect(cleanupLeads.map(({ checkName, path, line }) => `${checkName} ${path}:${line}`)).toEqual([
		"declaredDependency api/Cargo.toml:10",
	])
	expect(JSON.parse(cleanupLeads[0]?.checkObservation ?? "{}")).toMatchObject({
		dependency: "chrono",
		selectedFilesScanned: snapshotFiles.size,
	})
})

test("a package with a use that the map cannot name reports no unused dependency", async () => {
	const emptyMain = "fn main() {}\n"
	const packageFilesByGap: Record<string, Map<string, string>> = {
		// the crate md-5 is used by the name md5, which no declaration gives
		otherName: new Map([
			["Cargo.toml", toCargoManifest("hashes", "[dependencies]", 'md-5 = "0.10"', 'hex = "0.4"')],
			["src/main.rs", 'fn main() {\n    let digest = md5::compute(b"a");\n}\n'],
		]),
		// a build script's output can use any declared crate
		buildOutput: new Map([
			["Cargo.toml", toCargoManifest("wire", "[dependencies]", 'prost = "0.13"')],
			["src/main.rs", `mod wire {\n    include!(concat!(env!("OUT_DIR"), "/wire.rs"));\n}\n\n${emptyMain}`],
		]),
		generatedClient: new Map([
			["Cargo.toml", toCargoManifest("rpc", "[dependencies]", 'prost = "0.13"', 'tonic = "0.12"')],
			["src/main.rs", `pub mod orders {\n    tonic::include_proto!("orders");\n}\n\n${emptyMain}`],
		]),
	}
	for (const files of Object.values(packageFilesByGap)) {
		expect(await readLeadLabels(files)).toEqual([])
	}

	// a crate that the features table names can exist only to turn a feature on. its neighbor is still a lead
	const featureLines = ["[dependencies]", 'rustls = "0.23"', 'ring = "0.17"', "", "[features]", 'fast = ["ring/std"]']
	const featureFiles = new Map([
		["Cargo.toml", toCargoManifest("tls", ...featureLines)],
		["src/main.rs", emptyMain],
	])
	expect(await readLeadLabels(featureFiles)).toEqual(["declaredDependency Cargo.toml:7 rustls"])
})

test("an unresolved import withholds every Cleanup lead of its package alone", async () => {
	const files = new Map([
		["Cargo.toml", '[workspace]\nmembers = ["broken", "whole"]\n'],
		["broken/Cargo.toml", toCargoManifest("broken", "[dependencies]", 'hex = "0.4"')],
		["broken/src/main.rs", "mod generated;\nmod rows;\n\nfn main() {\n    rows::count();\n}\n"],
		["broken/src/rows.rs", "pub fn count() {}\n\npub fn unused_rows() {}\n"],
		["broken/src/legacy.rs", "pub fn old() {}\n"],
		["whole/Cargo.toml", toCargoManifest("whole", "[dependencies]", 'hex = "0.4"')],
		["whole/src/main.rs", "fn main() {}\n"],
		["whole/src/legacy.rs", "pub fn old() {}\n"],
	])

	// the module with no selected file can declare any file, name any item and use any crate of its package
	expect(await readLeadLabels(files)).toEqual([
		`noStaticCallers whole/src/legacy.rs:1 ${UNREACHED_OBSERVATION}`,
		"declaredDependency whole/Cargo.toml:7 hex",
	])
})

test("a glob import or re-export takes every name of its file", async () => {
	const files = new Map([
		["Cargo.toml", toCargoManifest("globs")],
		["src/main.rs", "mod prelude;\nmod rows;\nmod units;\n\nuse prelude::*;\n\nfn main() {\n    count();\n}\n"],
		["src/prelude.rs", "pub use crate::rows::*;\npub use crate::units::{self, weights::*};\n"],
		["src/rows.rs", "pub fn count() {}\n\npub fn unused_rows() {}\n"],
		["src/units.rs", "pub mod weights;\n\npub fn unused_units() {}\n"],
		["src/units/weights.rs", "pub fn unused_weights() {}\n"],
	])
	expect(await readLeadLabels(files)).toEqual([])
})

test("a glob is found across lines, and a file of many use words with no semicolon is read once", async () => {
	const toGlobCrateFiles = (...mainLines: string[]): Map<string, string> =>
		new Map([
			["Cargo.toml", toCargoManifest("globs")],
			["src/main.rs", ["mod rows;", "", ...mainLines, "", "fn main() {}", ""].join("\n")],
			["src/rows.rs", "pub fn total() {}\n\npub mod counts {}\n"],
		])

	// a glob on a later line of the declaration hides the names that the file uses
	expect(await readLeadLabels(toGlobCrateFiles("use rows::{", "    counts::{", "        *", "    },", "};"))).toEqual(
		[],
	)
	expect(await readLeadLabels(toGlobCrateFiles("use rows::{", "    counts,", "};"))).toEqual([
		"unusedExport src/rows.rs:1 total",
	])

	// each use word of the comment starts a declaration that no semicolon ends. a search that starts again at each word
	// outlasts the test's time limit
	expect(await readLeadLabels(toGlobCrateFiles(`// ${"use ".repeat(60_000)}`))).toEqual([
		"unusedExport src/rows.rs:1 total",
	])
})

test("a public type, enum, trait or type alias that no file names is no lead, and an unused public function is", async () => {
	// the program imports the shapes module and names none of its five public items
	const shapeLines = [
		"pub struct Parcel;",
		"",
		"pub enum Size {",
		"    Small,",
		"}",
		"",
		"pub trait Weigh {}",
		"",
		"pub type Weight = u32;",
		"",
		"pub fn unused_weight() {}",
		"",
	]
	const files = new Map([
		["Cargo.toml", toCargoManifest("shapes")],
		["src/main.rs", "mod shapes;\n\nfn main() {}\n"],
		["src/shapes.rs", shapeLines.join("\n")],
	])

	// a public signature in the same file can need a type that no importer names, so only the function is reported
	expect(await readLeadLabels(files)).toEqual(["unusedExport src/shapes.rs:11 unused_weight"])
})

test("Rust structure leads use a file's length and a function's nesting, never its count of public items", async () => {
	const publicTypes =
		"pub struct Parcel;\n\npub enum ParcelError {\n    Lost,\n}\n\npub trait Track {}\n\npub trait Weigh {}\n"
	const nestedFunction = [
		"pub fn find_late(rows: &[u32]) {",
		"    for row in rows {",
		"        if *row > 1 {",
		"            while open() {",
		"                match row {",
		"                    1 => {",
		"                        if open() {}",
		"                    }",
		"                    _ => {}",
		"                }",
		"            }",
		"        }",
		"    }",
		"}",
		"",
		"fn open() -> bool {",
		"    false",
		"}",
		"",
	]
	const files = new Map([
		["Cargo.toml", toCargoManifest("shapes")],
		["src/main.rs", "mod late;\nmod limits;\nmod shapes;\nmod table;\n\nfn main() {\n    late::find_late(&[]);\n}\n"],
		["src/late.rs", nestedFunction.join("\n")],
		// a module and its crate root use each other, as the modules of one crate do
		["src/limits.rs", "use crate::limit;\n\npub fn count() -> usize {\n    limit()\n}\n"],
		["src/shapes.rs", publicTypes],
		["src/table.rs", `${"\n".repeat(400)}pub(crate) const ROWS: usize = 3;\n`],
	])
	files.set("src/main.rs", `${files.get("src/main.rs")}\npub fn limit() -> usize {\n    limits::count()\n}\n`)

	// the statement at the fourth level of nesting and the file over the line limit are the leads. no lead counts the
	// public types of a module, and no lead reports a cycle between the modules of one crate
	const structureLeads = (await runTestQualityChecks(files)).filter(({ subject }) => subject === "structure")
	expect(structureLeads.map(({ checkName, path, line }) => `${checkName} ${path}:${line}`)).toEqual([
		"functionStructure src/late.rs:5",
		"fileStructure src/table.rs:1",
	])
})
