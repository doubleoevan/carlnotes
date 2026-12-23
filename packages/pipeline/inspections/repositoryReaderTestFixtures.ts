// the fixtures the inspection tests share: a public repository's metadata as a reader returns it, a workspace member's
// files that sum to a size, a checkpoint store that holds a pass, a verified finding, a config that marks its run, and a
// TOML table that takes too long to parse
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
	createMemoryCheckpointStore,
	type InspectionCheckpointStore,
	type InspectionFindingPassCheckpoint,
	type InspectionRechecks,
} from "./inspectionCheckpoint"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import type { RepositoryMetadata, RepositoryTreeEntry } from "./repositoryReader"
import { type VerifiedInspectionFinding, verifyInspectionFinding } from "./verifyInspectionFinding"

/**
 * Returns a verified finding, or throws an error with the refusal's reason.
 */
export function toVerifiedTestFinding(
	verifyInput: Parameters<typeof verifyInspectionFinding>[0],
): VerifiedInspectionFinding {
	const verifyInspectionFindingResult = verifyInspectionFinding(verifyInput)
	if (verifyInspectionFindingResult.status !== "verified") {
		throw new Error(verifyInspectionFindingResult.reason)
	}
	return verifyInspectionFindingResult.inspectionFinding
}

/**
 * Returns a config file's text that writes a marker file if anything runs it, and the marker's path.
 */
export function toRunMarkerConfig(markerDirectoryPrefix: string): { marker: string; config: string } {
	const markerPath = join(mkdtempSync(join(tmpdir(), markerDirectoryPrefix)), "executed")
	return { marker: markerPath, config: `require('node:fs').writeFileSync(${JSON.stringify(markerPath)},'loaded')` }
}

/**
 * Returns a memory checkpoint store that holds a pass, an empty architecture read with its shared limit, and rechecks.
 */
export async function toTestCheckpointStore({
	pass: inspectionFindingPass,
	sharedLimitDollars = 10,
	rechecks: checkpointRechecks = null,
}: {
	pass: InspectionFindingPassCheckpoint
	sharedLimitDollars?: number
	rechecks?: InspectionRechecks | null
}): Promise<InspectionCheckpointStore> {
	// a memory store written with the pass, an empty architecture read, and the rechecks
	const checkpointStore = createMemoryCheckpointStore()
	const checkpointArchitecture = { read: EMPTY_ARCHITECTURE, dollars: 0, sharedLimitDollars }
	await checkpointStore.write(
		{ pass: inspectionFindingPass, architecture: checkpointArchitecture, rechecks: checkpointRechecks },
		0,
	)
	return checkpointStore
}

// a TOML table with more keys than an Inspection parses, for the end of a file
export const SLOW_TOML_TABLE = `[slow]\n${Array.from({ length: 5000 }, (_, keyIndex) => `key${keyIndex} = 1\n`).join("")}`

// a public repository, as the reader returns it
export const SHOP_REPOSITORY: RepositoryMetadata = {
	githubOwner: "acme",
	githubName: "shop",
	githubRepositoryId: 42,
	defaultBranch: "main",
	visibility: "public",
	isArchived: false,
	homepage: null,
	description: "A shop",
}

/**
 * Returns a workspace member's empty package.json and its source files that sum to its bytes, each at most 200,000
 * bytes, the most an inspectable file holds.
 */
export function toFolderFiles(folderPath: string, folderBytes: number): RepositoryTreeEntry[] {
	const fileCount = Math.ceil(folderBytes / 200_000)
	const sourceFiles = Array.from({ length: fileCount }, (_, fileIndex) => ({
		path: `${folderPath}/file${fileIndex}.ts`,
		size: Math.min(200_000, folderBytes - fileIndex * 200_000),
	}))
	return [{ path: `${folderPath}/package.json`, size: 0 }, ...sourceFiles]
}
