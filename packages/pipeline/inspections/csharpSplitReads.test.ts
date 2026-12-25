// C# files that are read in several batches. each batch also gets the C# files of the other batches, and the reader takes
// only the types that they declare
import { afterEach, expect, test } from "bun:test"
import { chmodSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { sourceReaderRequest } from "@carlnotes/contracts/sourceReader"
import { toInspectionReadNeighbors } from "./inspectionReadNeighbors"
import { toStoredInspectionMap } from "./inspectionRepositoryMap"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { readSourceBatch } from "./inspectionSourceReader"
import { readAvailableSource } from "./readAvailableSource"
import { readSnapshotStream } from "./snapshotStream"
import { ReaderLimitError } from "./sourceReader"
import { makeTemporaryFolder, readTestMap, restoreReaderTestSettings } from "./sourceReadTestFixtures"

// a controller, the service that it calls, the record that the service returns and an older service with the same name.
// the controller's own namespace wins over the one that its using names
const CLINIC_FILES = new Map([
	["Clinic.csproj", '<Project Sdk="Microsoft.NET.Sdk.Web" />'],
	[
		"VisitController.cs",
		"using Legacy;\n\nnamespace Acme;\n\npublic class VisitController(VisitService visits)\n{\n    public Slot Next() => visits.FindNext();\n}\n",
	],
	[
		"VisitService.cs",
		"namespace Acme;\n\npublic class VisitService\n{\n    public Slot FindNext() => new Slot(8);\n}\n",
	],
	["Slot.cs", "namespace Acme;\n\npublic record Slot(int Hour);\n"],
	["legacy/VisitService.cs", "namespace Legacy;\n\npublic class VisitService\n{\n}\n"],
	["wwwroot/visits.ts", "export const visits = 1\n"],
])

// restore the reader's path that a test changed
afterEach(restoreReaderTestSettings)

// read the clinic's files and refuse the batches that a test names
async function readClinic(
	isRefused: (batchPaths: string[]) => boolean,
	clinicFiles: ReadonlyMap<string, string> = CLINIC_FILES,
): Promise<InspectionSourceRead> {
	return readAvailableSource(
		{ files: new Map(clinicFiles), inspectionKind: "performance", metrics: {} },
		async (readerOptions) => {
			if (isRefused([...readerOptions.files.keys()])) {
				throw new ReaderLimitError("crash")
			}
			return readSourceBatch(readerOptions)
		},
	)
}

// the references of the controller in a read
function toControllerReferences({ map: repositoryMap }: InspectionSourceRead): string[] | undefined {
	return repositoryMap.files.find((mapFile) => mapFile.path === "VisitController.cs")?.references
}

// each call of a map with its file
function listCalls(repositoryMap: InspectionSourceRead["map"]): string[] {
	return repositoryMap.files.flatMap((mapFile) => mapFile.calls.map((mapCall) => `${mapFile.path} ${mapCall.name}`))
}

test("a changed service brings its controller into the read that follows a split read", async () => {
	const sourceRead = await readClinic(
		(batchPaths) => batchPaths.filter((batchPath) => batchPath.endsWith(".cs")).length > 1,
	)
	expect(sourceRead.unreadPaths).toEqual([])
	expect(toControllerReferences(sourceRead)).toEqual(["Slot.cs", "VisitService.cs"])

	// the split read names no call into another batch. a whole read does
	expect(listCalls(sourceRead.map)).toEqual([])
	expect(listCalls(readTestMap(CLINIC_FILES))).toEqual(["VisitController.cs FindNext", "VisitService.cs Slot"])

	// the references alone lead from the service to the controller
	const splitMap = toStoredInspectionMap(sourceRead.map)
	const neighborPaths = toInspectionReadNeighbors({
		previousMap: splitMap,
		currentMap: splitMap,
		seedPaths: ["VisitService.cs"],
	})
	expect([...neighborPaths].sort()).toEqual(["Slot.cs", "VisitController.cs"])
})

test("a C# file that ends the reader is unread, and its types lead to no other file", async () => {
	const sourceRead = await readClinic((batchPaths) => batchPaths.includes("VisitService.cs"))
	expect(sourceRead.unreadPaths).toEqual(["VisitService.cs"])
	expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual([
		"Clinic.csproj",
		"Slot.cs",
		"VisitController.cs",
		"legacy/VisitService.cs",
		"wwwroot/visits.ts",
	])

	// the map has no entry for the unread service, so it has no reference to it either
	expect(toControllerReferences(sourceRead)).toEqual(["Slot.cs"])
})

test("a C# file that ends the reader costs the other files none of their calls", async () => {
	const clinicFiles = new Map([...CLINIC_FILES, ["Clock.cs", "namespace Acme;\n\npublic class Clock\n{\n}\n"]])
	const sourceRead = await readClinic((batchPaths) => batchPaths.includes("Clock.cs"), clinicFiles)
	expect(sourceRead.unreadPaths).toEqual(["Clock.cs"])
	expect(listCalls(sourceRead.map)).toEqual(listCalls(readTestMap(CLINIC_FILES)))
})

test("a page references a C# file of another batch", async () => {
	const clinicFiles = new Map([...CLINIC_FILES, ["Visits.razor", "@inject VisitController Visits\n"]])
	const isMixedBatch = (batchPaths: string[]): boolean =>
		batchPaths.includes("Visits.razor") && batchPaths.some((batchPath) => batchPath.endsWith(".cs"))
	const { map: repositoryMap } = await readClinic(isMixedBatch, clinicFiles)
	const pageEntry = repositoryMap.files.find((mapFile) => mapFile.path === "Visits.razor")
	expect(pageEntry?.references).toEqual(["VisitController.cs"])
})

test("a batch with some of the C# files sends the others too", async () => {
	// stand in for the binary with a script that keeps its input
	const temporaryFolder = makeTemporaryFolder()
	const inputPath = join(temporaryFolder, "input")
	const scriptPath = join(temporaryFolder, "source-reader")
	writeFileSync(scriptPath, `#!/bin/sh\n/bin/cat > "${inputPath}"\nexit 1\n`)
	chmodSync(scriptPath, 0o700)
	Bun.env.SOURCE_READER_PATH = scriptPath

	// read a batch and return the request's list and the paths that the binary got
	const readInput = async (batchPaths: string[]): Promise<{ declarationPaths?: string[]; streamPaths: string[] }> => {
		const batchFiles = new Map([...CLINIC_FILES].filter(([filePath]) => batchPaths.includes(filePath)))
		await readSourceBatch({
			files: batchFiles,
			selectedFiles: CLINIC_FILES,
			inspectionKind: "performance",
			metrics: {},
		}).catch(() => {})
		const readerInput = readFileSync(inputPath)
		const requestEnd = readerInput.indexOf("\n") + 1
		const readerRequest = sourceReaderRequest.parse(JSON.parse(readerInput.subarray(0, requestEnd).toString()))
		const streamFiles = await Array.fromAsync(readSnapshotStream(new Blob([readerInput.subarray(requestEnd)]).stream()))
		return { declarationPaths: readerRequest.declarationPaths, streamPaths: streamFiles.map(([filePath]) => filePath) }
	}

	// a whole read and a batch with no C# file send no other C# file
	expect(await readInput([...CLINIC_FILES.keys()])).toEqual({
		declarationPaths: undefined,
		streamPaths: [...CLINIC_FILES.keys()],
	})
	expect(await readInput(["wwwroot/visits.ts"])).toEqual({
		declarationPaths: undefined,
		streamPaths: ["Clinic.csproj", "wwwroot/visits.ts"],
	})
	expect(await readInput(["Slot.cs", "wwwroot/visits.ts"])).toEqual({
		declarationPaths: ["VisitController.cs", "VisitService.cs", "legacy/VisitService.cs"],
		streamPaths: [
			"Clinic.csproj",
			"Slot.cs",
			"wwwroot/visits.ts",
			"VisitController.cs",
			"VisitService.cs",
			"legacy/VisitService.cs",
		],
	})
})
