// the tests' hand-written maps: a source file as the source reader lists it, a symbol of it, and the incremental read
// that a change between two maps plans
import { expect } from "bun:test"
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import { decideInspectionRead } from "./inspectionReadDecision"
import {
	type InspectionRepositoryMap,
	type StoredInspectionCall,
	toStoredInspectionMap,
} from "./inspectionRepositoryMap"
import { TEST_READ_FIELDS, TEST_READ_INPUT } from "./sourceReadTestFixtures"

type SourceSymbol = SourceReaderFile["symbols"][number]

// what a hand-written source file lists beside its path. a call that names no line is on the first line
type SourceFileEntries = Partial<Omit<SourceReaderFile, "path" | "calls">> & {
	calls?: (StoredInspectionCall & { line?: number })[]
}

/**
 * Returns a source file as the source reader lists it, with the given entries and no others. It is a Rust file of 100
 * bytes whose hash is its path, unless the entries say otherwise.
 */
export function toSourceReaderFile(filePath: string, sourceFileEntries: SourceFileEntries = {}): SourceReaderFile {
	const { calls = [], ...otherEntries } = sourceFileEntries
	return {
		path: filePath,
		hash: filePath,
		bytes: 100,
		lines: 1,
		language: "rust",
		symbols: [],
		references: [],
		unresolved: [],
		routes: [],
		jobs: [],
		queries: [],
		...otherEntries,
		calls: calls.map((sourceCall) => ({ line: 1, ...sourceCall })),
	}
}

/**
 * Returns a symbol on the first line, with the type that holds it if it is a method. Every kind but an impl block is
 * exported.
 */
export function toSourceSymbol(
	symbolName: string,
	symbolKind: SourceSymbol["kind"],
	containerName?: string,
): SourceSymbol {
	return {
		name: symbolName,
		kind: symbolKind,
		line: 1,
		endLine: 1,
		exported: symbolKind !== "impl",
		...(containerName ? { container: containerName } : {}),
	}
}

/**
 * Plans an incremental read of the map after a change against the stored map before it and returns the read's paths.
 */
export function selectIncrementalMapPaths(
	previousMap: InspectionRepositoryMap,
	currentMap: InspectionRepositoryMap,
): string[] {
	const readDecision = decideInspectionRead({
		...TEST_READ_INPUT,
		previous: { ...TEST_READ_FIELDS, map: toStoredInspectionMap(previousMap) },
		current: currentMap,
	})
	expect(readDecision.mode).toBe("incremental")
	return readDecision.paths
}
