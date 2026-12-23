// the Rust read neighbors tests: edits and removals behind a pub use, a type's facades and a glob prelude in
// hand-written maps, and a module that another file exports again in the source reader's own map
import { expect, test } from "bun:test"
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import { selectIncrementalMapPaths, toSourceReaderFile, toSourceSymbol } from "./inspectionMapTestFixtures"
import { toReexportCallersByPath } from "./inspectionReadNeighbors"
import { type InspectionRepositoryMap, toInspectionMap, toStoredInspectionMap } from "./inspectionRepositoryMap"
import { readTestMap } from "./sourceReadTestFixtures"

// the paths of a store crate behind its library root, and of the api crate's two files that import the library root
const HANDLERS_PATH = "crates/api/src/handlers.rs"
const HEALTH_PATH = "crates/api/src/health.rs"
const LIBRARY_ROOT_PATH = "crates/store/src/lib.rs"
const PARCELS_PATH = "crates/store/src/parcels.rs"

// a Rust function behind the library root's pub use, as the source reader lists each file. the handlers file imports
// fetch_parcel from the library root and calls it. the health file calls the library root's own function
const PARCELS_FILE = toSourceReaderFile(PARCELS_PATH, { symbols: [toSourceSymbol("fetch_parcel", "function")] })
const RUST_FACADE_FILES = [
	toSourceReaderFile(HANDLERS_PATH, {
		references: [LIBRARY_ROOT_PATH],
		calls: [{ name: "fetch_parcel", path: LIBRARY_ROOT_PATH }],
	}),
	toSourceReaderFile(HEALTH_PATH, {
		references: [LIBRARY_ROOT_PATH],
		calls: [{ name: "open_store", path: LIBRARY_ROOT_PATH }],
	}),
	toSourceReaderFile(LIBRARY_ROOT_PATH, {
		references: [PARCELS_PATH],
		symbols: [toSourceSymbol("open_store", "function")],
	}),
	PARCELS_FILE,
]

test("a Rust module behind a facade: an edit reaches the library root and the file that calls it through the pub use", () => {
	// the maps before and after an edit to the parcels file
	const previousMap = toRustMap(RUST_FACADE_FILES)
	const currentMap = toRustMap(withChangedFile(RUST_FACADE_FILES, { ...PARCELS_FILE, hash: "edited" }))

	// the handlers file alone calls the parcels file through the library root
	expect(toReexportCallersByPath(currentMap).get(PARCELS_PATH)).toEqual(new Set([HANDLERS_PATH]))

	// the health file is selected as an importer of the library root, by the second edge of an exported function
	expect(selectIncrementalMapPaths(previousMap, currentMap)).toEqual([
		PARCELS_PATH,
		HANDLERS_PATH,
		HEALTH_PATH,
		LIBRARY_ROOT_PATH,
	])
})

test("a Rust function removed behind a facade: the previous map's call links the file that called it", () => {
	// the parcels file no longer declares fetch_parcel
	const parcelsFileWithoutFunction = toSourceReaderFile(PARCELS_PATH, {
		hash: "removed",
		symbols: [toSourceSymbol("count_parcels", "function")],
	})
	const previousMap = toRustMap(RUST_FACADE_FILES)
	const currentMap = toRustMap(withChangedFile(RUST_FACADE_FILES, parcelsFileWithoutFunction))

	// the last read stored the call on the library root, and only its map links the handlers file to the parcels file
	const previousStoredMap = toStoredInspectionMap(previousMap)
	const storedHandlersFile = previousStoredMap.files.find((mapFile) => mapFile.path === HANDLERS_PATH)
	expect(storedHandlersFile?.calls).toEqual([{ name: "fetch_parcel", path: LIBRARY_ROOT_PATH }])
	expect(toReexportCallersByPath(previousStoredMap).get(PARCELS_PATH)).toEqual(new Set([HANDLERS_PATH]))
	expect(toReexportCallersByPath(currentMap).get(PARCELS_PATH)).toBeUndefined()
	expect(selectIncrementalMapPaths(previousMap, currentMap)).toEqual([
		PARCELS_PATH,
		HANDLERS_PATH,
		HEALTH_PATH,
		LIBRARY_ROOT_PATH,
	])

	// a deleted parcels file selects its former callers from the previous map
	const mapWithoutParcelsFile = toRustMap(RUST_FACADE_FILES.filter((sourceFile) => sourceFile !== PARCELS_FILE))
	expect(selectIncrementalMapPaths(previousMap, mapWithoutParcelsFile)).toEqual([
		HANDLERS_PATH,
		HEALTH_PATH,
		LIBRARY_ROOT_PATH,
	])
})

test("a Rust type behind a facade: the call names the type, so an edit to the type's file selects its caller", () => {
	// the Parcel type sits behind the pub use of a models file and of the library root. the library root and three other
	// files each declare a method named new
	const modelsPath = "crates/store/src/models.rs"
	const parcelTypeFile = toSourceReaderFile("crates/store/src/models/parcel.rs", {
		symbols: toRustTypeSymbols("Parcel"),
	})
	const otherTypeFiles = ["Depot", "Label", "Route"].map((typeName) =>
		toSourceReaderFile(`crates/store/src/${typeName.toLowerCase()}s.rs`, { symbols: toRustTypeSymbols(typeName) }),
	)
	const libraryRootFile = toSourceReaderFile(LIBRARY_ROOT_PATH, {
		references: [modelsPath, ...otherTypeFiles.map((otherTypeFile) => otherTypeFile.path)],
		symbols: toRustTypeSymbols("Store"),
	})

	// the handlers file imports Parcel from the library root and calls Parcel::new(). its call lists the given name.
	// the health file imports the library root and calls nothing
	const toTypeFiles = (calledName: string): SourceReaderFile[] => [
		toSourceReaderFile(HANDLERS_PATH, {
			references: [LIBRARY_ROOT_PATH],
			calls: [{ name: calledName, path: LIBRARY_ROOT_PATH }],
		}),
		toSourceReaderFile(HEALTH_PATH, { references: [LIBRARY_ROOT_PATH] }),
		libraryRootFile,
		toSourceReaderFile(modelsPath, { references: [parcelTypeFile.path] }),
		parcelTypeFile,
		...otherTypeFiles,
	]

	// plan the read after an edit to the type's file
	const selectPathsAfterTypeEdit = (calledName: string): string[] => {
		const typeFiles = toTypeFiles(calledName)
		const editedFiles = withChangedFile(typeFiles, { ...parcelTypeFile, hash: "edited" })
		return selectIncrementalMapPaths(toRustMap(typeFiles), toRustMap(editedFiles))
	}

	// the stored call names the type and the library root
	const storedHandlersFile = toStoredInspectionMap(toRustMap(toTypeFiles("Parcel"))).files.find(
		(mapFile) => mapFile.path === HANDLERS_PATH,
	)
	expect(storedHandlersFile?.calls).toEqual([{ name: "Parcel", path: LIBRARY_ROOT_PATH }])

	// both api files are three imports from the type's file, so only the call selects the handlers file
	expect(selectPathsAfterTypeEdit("Parcel")).toEqual([
		parcelTypeFile.path,
		HANDLERS_PATH,
		LIBRARY_ROOT_PATH,
		modelsPath,
	])

	// a call that named new would stay with the library root, which declares its own method named new
	expect(selectPathsAfterTypeEdit("new")).toEqual([parcelTypeFile.path, LIBRARY_ROOT_PATH, modelsPath])
})

test("a Rust prelude behind a glob import: a bare call reaches the function's file through both facades", () => {
	// the prelude re-exports the store module with a glob, and the store module re-exports fetch_parcel from its parcels
	// file. the handlers and the reports file import the prelude with a glob
	const preludePath = "src/prelude.rs"
	const storeModulePath = "src/store.rs"
	const storeParcelsFile = toSourceReaderFile("src/store/parcels.rs", {
		symbols: [toSourceSymbol("fetch_parcel", "function")],
	})
	const preludeFiles = [
		toSourceReaderFile("src/handlers.rs", {
			references: [preludePath],
			calls: [{ name: "fetch_parcel", path: preludePath }],
		}),
		toSourceReaderFile("src/reports.rs", {
			references: [preludePath],
			symbols: [toSourceSymbol("build_report", "function")],
		}),
		toSourceReaderFile(preludePath, { references: [storeModulePath] }),
		toSourceReaderFile(storeModulePath, { references: [storeParcelsFile.path] }),
		storeParcelsFile,
	]
	const previousMap = toRustMap(preludeFiles)

	// an edit selects the handlers file through both facades. the reports file calls only Ok and its own functions, so
	// it lists no call and the read leaves it out
	const mapAfterEdit = toRustMap(withChangedFile(preludeFiles, { ...storeParcelsFile, hash: "edited" }))
	const selectedPaths = [storeParcelsFile.path, "src/handlers.rs", preludePath, storeModulePath]
	expect(toReexportCallersByPath(mapAfterEdit).get(storeParcelsFile.path)).toEqual(new Set(["src/handlers.rs"]))
	expect(selectIncrementalMapPaths(previousMap, mapAfterEdit)).toEqual(selectedPaths)

	// a removed function selects the handlers file from the previous map's call alone
	const storeParcelsFileWithoutFunction = toSourceReaderFile(storeParcelsFile.path, { hash: "removed" })
	const mapAfterRemoval = toRustMap(withChangedFile(preludeFiles, storeParcelsFileWithoutFunction))
	expect(toReexportCallersByPath(mapAfterRemoval).get(storeParcelsFile.path)).toBeUndefined()
	expect(selectIncrementalMapPaths(previousMap, mapAfterRemoval)).toEqual(selectedPaths)
})

test("a Rust function that a facade renames in another reader batch: a caller behind one facade is selected and a caller behind two is not", () => {
	// the library root exports fetch_parcel as fetch. the handlers file calls fetch through the library root, and the
	// reports file calls it through a prelude. a split read keeps the name fetch, which no file declares
	const preludePath = "crates/api/src/prelude.rs"
	const splitReadFiles = [
		toSourceReaderFile(HANDLERS_PATH, {
			references: [LIBRARY_ROOT_PATH],
			calls: [{ name: "fetch", path: LIBRARY_ROOT_PATH }],
		}),
		toSourceReaderFile("crates/api/src/reports.rs", {
			references: [preludePath],
			calls: [{ name: "fetch", path: preludePath }],
		}),
		toSourceReaderFile(preludePath, { references: [LIBRARY_ROOT_PATH] }),
		toSourceReaderFile(LIBRARY_ROOT_PATH, { references: [PARCELS_PATH] }),
		PARCELS_FILE,
	]

	// an edit reaches the library root and each importer of the library root. the reports file is one import further
	const previousMap = toRustMap(splitReadFiles)
	const currentMap = toRustMap(withChangedFile(splitReadFiles, { ...PARCELS_FILE, hash: "edited" }))
	expect(selectIncrementalMapPaths(previousMap, currentMap)).toEqual([
		PARCELS_PATH,
		HANDLERS_PATH,
		preludePath,
		LIBRARY_ROOT_PATH,
	])
})

test("a Rust module that another file exports again: an edit selects the file that calls through its new name", () => {
	// the services file gives the orders module the name sales, and the main file calls run through that name
	const toModuleFiles = (ordersText: string): Map<string, string> =>
		new Map([
			["Cargo.toml", '[package]\nname = "app"\nversion = "0.1.0"\nedition = "2021"\n'],
			["src/main.rs", "mod services;\nmod padding;\nfn main() {\n\tservices::sales::run();\n}\n"],
			["src/padding.rs", `// ${"unchanged ".repeat(2_000)}\n`],
			["src/services.rs", "mod inner;\npub use inner::orders as sales;\n"],
			["src/services/inner.rs", "pub mod orders;\n"],
			["src/services/inner/orders.rs", ordersText],
		])
	const previousMap = readTestMap(toModuleFiles("pub fn run() {}\n"))
	const currentMap = readTestMap(toModuleFiles("pub fn run() {\n\tprintln!();\n}\n"))

	// the main file imports the orders file, so the edit selects it with the files that lead to the orders file
	expect(selectIncrementalMapPaths(previousMap, currentMap)).toEqual([
		"src/services/inner/orders.rs",
		"src/main.rs",
		"src/services.rs",
		"src/services/inner.rs",
	])
})

// the map of hand-written Rust source files and of a file that no other file uses. its bytes give each read an
// allowance for its neighbors
function toRustMap(sourceFiles: SourceReaderFile[]): InspectionRepositoryMap {
	return toInspectionMap([...sourceFiles, toSourceReaderFile("padding.rs", { bytes: 20_000 })])
}

// the source files with one file replaced by another revision of it
function withChangedFile(sourceFiles: SourceReaderFile[], changedFile: SourceReaderFile): SourceReaderFile[] {
	return sourceFiles.map((sourceFile) => (sourceFile.path === changedFile.path ? changedFile : sourceFile))
}

// the symbols of a Rust type with a constructor, which are the struct, its impl block and the method new
function toRustTypeSymbols(typeName: string): SourceReaderFile["symbols"] {
	return [
		toSourceSymbol(typeName, "struct"),
		toSourceSymbol(typeName, "impl"),
		toSourceSymbol("new", "method", typeName),
	]
}
