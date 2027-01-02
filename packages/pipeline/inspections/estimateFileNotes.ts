import { fileReadEstimate } from "@carlnotes/contracts/inspectionEstimates"
import { inspectionOpusVersion } from "@carlnotes/contracts/inspectionProviders"
import { fileReadSamples, previewFileNotes } from "@carlnotes/db/inspectionFileNotes"

import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { configuredModelId, readLiteLLMModelPrices } from "@carlnotes/models/litellmProxy"
import { inspectionScriptModel } from "@carlnotes/server/inspectionSettings"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { selectDueLeads } from "./dueInspectionLeads"
import { toEarlierModelByPath } from "./earlierModelReads"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import {
	evidenceDigest,
	type FileInput,
	fileInputs,
	fileReadPrompt,
	type InspectionFileNote,
} from "./inspectionFileNotes"
import type { InspectionReadPlan } from "./inspectionReadHistory"
import type { PreviewRepository } from "./inspectionReadPreview"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { type LeadJudgmentInstructions, loadLeadJudgmentInstructions } from "./leadJudgmentInstructions"
import { previewInspectionLeads } from "./previewInspectionLeads"
import { loadRecheckableInspectionFindings } from "./recheckInspectionFindings"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"

// Estimate only a qualified platform read after the ordinary plan has established access.
export async function estimateFileNotes(
	{
		topicId,
		ownerId,
		repository,
		inspectionKind,
		inspectionModel,
	}: Pick<PreviewRepository, "topicId" | "ownerId" | "repository" | "inspectionKind" | "inspectionModel">,
	plan: InspectionReadPlan,
	snapshotFiles: Map<string, string>,
) {
	const payer = plan.inspectionPayer
	const modelId = configuredModelId(
		await readLiteLLMModelPrices(toInspectionModelAliases(inspectionKind, inspectionModel).fullRead),
	)
	if (!modelId) {
		throw Error("Missing reader deployment")
	}
	// Include Security evidence only on an approved Opus route.
	const identity = ["platform", modelId].join("/")
	const opus = inspectionModel === "anthropicStandard" && !!inspectionOpusVersion(modelId)
	if (inspectionKind === "security" && !opus) {
		throw Error("Security requires Opus")
	}
	// Estimate identical masked inputs without claiming, writing or extending a note.
	const prompt = await fileReadPrompt(opus)
	const masked = redactInspectionModelFiles({
		inspectionKind: "security",
		snapshotFiles,
		selectionFiles: snapshotFiles,
		repository,
	})
	const inputs = fileInputs(plan, masked, prompt, identity)
	if (inputs.length !== snapshotFiles.size) {
		throw Error("Incomplete source evidence")
	}
	// Price distinct inputs against authorized, unexpired evidence.
	const keys = [...new Set(inputs.map((input) => input.digest))]
	const cached = await previewFileNotes(ownerId, repository.githubRepositoryId, keys)
	const analyzer = inspectionModel
	const route = evidenceDigest([identity, prompt.identity, inspectionModel, payer, inspectionKind])
	const samples = await fileReadSamples(topicId, route)
	// Map each unselected file to the earlier model that read the file last. An incremental read skips these files.
	const earlierModelByPath = toEarlierModelByPath({
		priorRead: plan.prior,
		aiModelAlias: plan.aiModelAlias,
		filePaths: snapshotFiles.keys(),
		selectedPaths: plan.decision.paths,
	})
	const inputsWithoutNotes = inputs.filter((input) => !cached.has(input.digest))
	// Count map checks and notes together on known files. Missing files already include both in their forecast.
	const notes = new Map<string, InspectionFileNote>()
	for (const input of inputs) {
		const note = cached.get(input.digest) as InspectionFileNote | undefined
		if (note) {
			notes.set(input.path, note)
		}
	}
	const knownLeadCounts = await countKnownLeads({
		topicId,
		inspectionKind,
		inspectionModel,
		plan,
		inputs,
		notes,
		snapshotFiles,
		modelFiles: masked,
		fileRoute: route,
		earlierModelByPath,
	})
	function estimate(full: boolean) {
		const knownLeads = knownLeadCounts[full ? "full" : "incremental"]
		const extraLeadSessions = full ? 0 : knownLeadCounts.extraLeadSessions
		// Choose the files that this read has to read, and count the bytes of identical inputs once.
		const inputsToRead = inputsWithoutNotes.filter((input) => full || !earlierModelByPath.has(input.path))
		const bytesToReadByDigest = new Map(inputsToRead.map((input) => [input.digest, input.file.bytes]))
		return fileReadEstimate({
			defaultInspectionModel: inspectionScriptModel(inspectionKind),
			inspectionKind,
			inspectionModel,
			analyzer,
			missingBytes: bytesToReadByDigest.values().reduce((byteCount, inputByteCount) => byteCount + inputByteCount, 0),
			missingFiles: inputsToRead.length,
			knownLeads,
			extraLeadSessions,
			samples,
		}).estimateCents
	}

	return estimate
}

type CountKnownLeadsOptions = Pick<PreviewRepository, "topicId" | "inspectionKind" | "inspectionModel"> & {
	plan: InspectionReadPlan
	inputs: FileInput[]
	notes: Map<string, InspectionFileNote>
	snapshotFiles: Map<string, string>
	// each file's text as a judge can see it
	modelFiles: Map<string, string>
	fileRoute: string
	// the files that an incremental read skips, each with the model that read the file last
	earlierModelByPath: ReadonlyMap<string, string>
}

type KnownLeadCounts = { full: number; incremental: number; extraLeadSessions: number }

// Count the leads on files that have a note: every lead for a full read, and the ones that a small read asks again with
// the tool sessions that they need beyond the usual share. The finding pass chooses them by the same rule.
async function countKnownLeads(countOptions: CountKnownLeadsOptions): Promise<KnownLeadCounts> {
	const { topicId, inspectionKind, plan, inputs, notes, snapshotFiles, modelFiles, earlierModelByPath } = countOptions
	const changedPaths = plan.decision.paths
	// Preserve the separate package ranking path for Tech Stack.
	if (inspectionKind === "upgrades") {
		const leadPaths = [...notes].flatMap(([path, note]) =>
			note.leads.filter((lead) => lead.kind === inspectionKind).map(() => path),
		)
		const dueLeadPaths = leadPaths.filter((path) => changedPaths.includes(path))
		return { full: leadPaths.length, incremental: dueLeadPaths.length, extraLeadSessions: 0 }
	}
	if (!notes.size) {
		return { full: 0, incremental: 0, extraLeadSessions: 0 }
	}

	// collect the leads with the identities that the finding pass gives them
	const files = new Map(plan.map.files.map((file) => [file.path, file]))
	const pass = toFreshInspectionFindingPass(0)
	const leadIdentity = await loadLeadIdentity(countOptions, files)
	const stored = await loadRecheckableInspectionFindings(topicId, inspectionKind)
	const leadSource = { inspectionKind, inputs, source: plan, snapshotFiles, leadIdentity, stored }
	const leads = (await previewInspectionLeads(leadSource, notes, pass)).filter((lead) => notes.has(lead.path))

	// choose the leads that a small read asks again. without the identities no lead has an earlier verdict
	const { dueLeads, extraLeadSessions } = await selectDueLeads({
		leads: leads.filter((lead) => !earlierModelByPath.has(lead.path)),
		readMode: "incremental",
		changedPaths,
		earlierDecisions: plan.prior?.leadDecisions ?? {},
		files,
		repositoryMap: plan.map,
		options: { inspectionKind, snapshotFiles, modelFiles, pass },
	})

	// count both kinds of read
	return { full: leads.length, incremental: dueLeads.length, extraLeadSessions }
}

// load what the instructions add to a lead's identity. a changed instruction makes every lead due
async function loadLeadIdentity(
	{ inspectionKind, inspectionModel, modelFiles, fileRoute }: CountKnownLeadsOptions,
	files: ReadonlyMap<string, InspectionRepositoryMapFile>,
): Promise<LeadJudgmentInstructions["leadIdentity"] | undefined> {
	try {
		// judge with the Topic's own model, as every read that shares its notes does
		const instructions = { inspectionKind, files, modelFiles, decisionModel: inspectionModel, fileRoute }
		return (await loadLeadJudgmentInstructions(instructions)).leadIdentity
	} catch (error) {
		// price every lead instead
		reportErrorName(error, "inspection", { step: "loadLeadIdentity" })
		return undefined
	}
}
