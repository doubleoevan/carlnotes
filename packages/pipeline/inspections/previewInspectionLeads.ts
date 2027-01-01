import type { InspectionKind } from "@carlnotes/contracts/enums"
import { collectInspectionFindingCandidates } from "./inspectionCandidates"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import type { FileInput, InspectionFileNote } from "./inspectionFileNotes"
import { toFindingPass } from "./inspectionFindingPrompts"
import { collectLeads, type LocatedLead, scopeLeads } from "./inspectionLeads"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import type { LeadJudgmentInstructions } from "./leadJudgmentInstructions"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"

type ReadPreview = {
	inspectionKind: InspectionKind
	inputs: FileInput[]
	source: InspectionSourceRead
	snapshotFiles: Map<string, string>
	// what the finding pass adds to each lead's identity. without it a lead can be counted, but has no earlier verdict
	leadIdentity?: LeadJudgmentInstructions["leadIdentity"]
	// the Topic's stored findings, whose worker dispatches are no new leads
	stored?: RecheckableInspectionFinding[]
}

/** Count the same map checks, worker dispatches and file observations in quotes and offline scoring. */
export async function previewInspectionLeads(
	{ inspectionKind: kind, source, inputs, snapshotFiles, leadIdentity, stored = [] }: ReadPreview,
	notes: Map<string, InspectionFileNote>,
	pass = toFreshInspectionFindingPass(0),
): Promise<LocatedLead[]> {
	const files = new Map(source.map.files.map((file) => [file.path, file]))
	const candidates = await collectInspectionFindingCandidates({
		findingPass: toFindingPass(kind),
		allLeads: true,
		sourceRead: source,
		snapshotFiles,
	})
	const digests = new Map(inputs.map((item) => [item.path, item.digest]))
	// Use all permitted map evidence even when just one file has a reusable note.
	scopeLeads(kind, pass, snapshotFiles, source.map, candidates)
	return collectLeads({
		kind,
		files,
		notes,
		digests,
		candidates,
		pass,
		snapshotFiles,
		stored,
		policy: "preview",
		...leadIdentity,
	})
}
