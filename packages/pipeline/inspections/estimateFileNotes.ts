import { fileReadEstimate } from "@carlnotes/contracts/inspectionEstimates"
import { inspectionOpusVersion } from "@carlnotes/contracts/inspectionProviders"
import { fileReadSamples, previewFileNotes } from "@carlnotes/db/inspectionFileNotes"

import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { configuredModelId, readLiteLLMModelPrices } from "@carlnotes/models/litellmProxy"
import { inspectionScriptModel } from "@carlnotes/server/inspectionSettings"
import { evidenceDigest, fileInputs, fileReadPrompt, type InspectionFileNote } from "./inspectionFileNotes"
import type { InspectionReadPlan } from "./inspectionReadHistory"
import type { PreviewRepository } from "./inspectionReadPreview"
import { previewInspectionLeads } from "./previewInspectionLeads"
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
	const { paths } = plan.decision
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
	// Keep missing bytes independent of whether a full analysis was requested.
	const missing = new Map(
		inputs.filter((input) => !cached.has(input.digest)).map((input) => [input.digest, input.file.bytes]),
	)
	const missingBytes = [...missing.values()].reduce((sum, value) => sum + value, 0)
	// Count map checks and notes together on known files. Missing files already include both in their forecast.
	const notes = new Map<string, InspectionFileNote>()
	for (const input of inputs) {
		const note = cached.get(input.digest) as InspectionFileNote | undefined
		if (note) {
			notes.set(input.path, note)
		}
	}
	// Preserve the separate package ranking path for Tech Stack.
	const known =
		inspectionKind === "upgrades"
			? [...notes].flatMap(([path, note]) =>
					note.leads.filter((lead) => lead.kind === inspectionKind).map(() => ({ path })),
				)
			: notes.size
				? await previewInspectionLeads({ inspectionKind, inputs, source: plan, snapshotFiles }, notes)
				: []
	// Reprice evidence affected by changed or unresolved dependencies.
	const changed = new Set(paths)
	const prior = Object.values(plan.prior?.leadDecisions ?? {})
	const invalid = new Set(
		prior
			.filter(
				(decision) =>
					decision.outcome === "unresolved" || Object.keys(decision.evidence.hashes).some((path) => changed.has(path)),
			)
			.flatMap((decision) => Object.keys(decision.evidence.hashes)),
	)
	function estimate(full: boolean) {
		const knownLeads = known.filter(
			({ path }) => notes.has(path) && (full || invalid.has(path) || changed.has(path)),
		).length
		return fileReadEstimate({
			defaultInspectionModel: inspectionScriptModel(inspectionKind),
			inspectionKind,
			inspectionModel,
			analyzer,
			missingBytes,
			missingFiles: inputs.length - notes.size,
			knownLeads,
			samples,
		}).estimateCents
	}

	return estimate
}
