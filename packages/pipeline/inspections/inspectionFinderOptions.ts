import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { collectInspectionFindingCandidates } from "./inspectionCandidates"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFileNote } from "./inspectionFileNotes"
import type { LeadDecisions, LocatedLead } from "./inspectionLeads"
import type { InspectionPriorRead } from "./inspectionReadHistory"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import type { InspectionSessionEvidence } from "./inspectionSubjectSessions"
import type { PackageChangeRead } from "./packageChangeFinder"
import type { PinnedInspectionRow } from "./pinnedInspection"
import type { InspectionArchitecture } from "./readInspectionArchitecture"
import type { InspectionContext } from "./readInspectionContext"

// Keep predecessor evidence in one offline pair. Production uses the pinned owner and repository instead.
export type FixtureEvidence = {
	samplePaths?: ReadonlySet<string>
	notes: Map<string, InspectionFileNote>
	decisions?: LeadDecisions
	due?: readonly LocatedLead[]
}

// Define the permitted snapshot, read history and durable checkpoint for one pass.
export type InspectionFinderOptions = {
	skillNotes?: Map<string, InspectionFileNote>
	fallbackScopes?: ReadonlyMap<InspectionSubject, string[]>
	fixturePair?: FixtureEvidence
	frozenRead?: ReadonlyMap<string, InspectionFileNote>
	selectedPaths?: string[]
	pinned?: PinnedInspectionRow
	prior?: InspectionPriorRead
	// the alias of the model that runs this read. the read leaves alone the files that an earlier model read last
	aiModelAlias?: string
	sharedArchitecture?: InspectionArchitecture
	scopedReads?: boolean
	pooledSubject?: {
		subjectIndex: number
		inspectionFindingCandidatesBySubject: Awaited<ReturnType<typeof collectInspectionFindingCandidates>> | undefined
		sharedPromptPrefix: InspectionSessionEvidence["prompts"]["system"]
	}
	// the snapshot's files as a model may read them, and the real name of each server placeholder in them
	modelFiles: Map<string, string>
	realNames?: ReadonlyMap<string, string>
	dependencyFiles?: Map<string, string>
	excerpts?: ReadonlyMap<string, string>
	stopRequested?: () => Promise<boolean>
	packageChangeRead?: PackageChangeRead
	readMode?: "full" | "incremental"
	inspectionKind: InspectionKind
	// the files that the pass may see and the source read of the whole snapshot that the files come from
	snapshotFiles: Map<string, string>
	sourceRead: InspectionSourceRead
	context: InspectionContext
	modulePaths: string[] | null
	litellmApiKey?: string
	// the Topic's active field notes, newest first, which the context ends with
	fieldNotes?: string[]
	// the pass so far, fresh or resumed, and the save after each step with the dollars that step cost
	pass: InspectionFindingPassCheckpoint
	savePass: (pass: InspectionFindingPassCheckpoint, stepDollars: number) => Promise<void>
	// the activity's cancellation, which stops the pass between steps and aborts a turn under way
	signal?: AbortSignal
	// the send of a file that is judged beside other files. it gives each request a step number of its own
	sendFileRequest?: SendFileRequest
	// the wait for the earlier files whose reports this file's next request can depend on, all or those of one type
	waitForLinkedFiles?: (findingType?: LocatedLead["findingType"]) => Promise<void>
}

export type SendFileRequest = (request: (step: number) => Promise<void>) => Promise<void>
