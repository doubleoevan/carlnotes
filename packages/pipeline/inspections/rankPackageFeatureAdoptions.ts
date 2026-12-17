import { type InspectionPackageChange, toPackageRankingInput } from "@carlnotes/contracts/inspectionPackageChanges"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { InspectionFinderOptions } from "./inspectionFinder"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"

const scores = z.object({
	scores: z.array(
		z.object({ id: z.number().int(), benefit: z.number().int().min(0).max(3), effort: z.number().int().min(0).max(2) }),
	),
})

// An inspection retry can recover the validated scores without persisting prompt text.
export type PackageFeatureAdoptionRanking = {
	packageRankingInputDigest: string
	scores: z.infer<typeof scores>["scores"]
}

const rankScores = new Map<string, z.infer<typeof scores>["scores"]>()

/**
 * Scores up to twenty adoptions and returns a cache update to apply after recording the spend.
 */
export async function rankPackageFeatureAdoptions(
	rankedPackageChanges: InspectionPackageChange[],
	options: InspectionFinderOptions,
): Promise<{
	packageRankingCostDollars: number
	ranking?: PackageFeatureAdoptionRanking
	cachePackageRankingScores?: () => void
}> {
	const { signal } = options
	const packageFeatureCandidates = rankedPackageChanges
		.filter((row) => row.packageChangeKinds.includes("New features"))
		.slice(0, 20)
	if (!packageFeatureCandidates.length) {
		return { packageRankingCostDollars: 0 }
	}
	// A missing optional prompt costs nothing. Preserve the verified order without hiding a failed charge.
	const packageRankingPrompt = await fetchPromptTemplate("rank-upgrade-features").catch((error) => {
		signal?.throwIfAborted()
		reportErrorName(error, "inspection", { read: "packageRankingPrompt" })
		return null
	})
	if (!packageRankingPrompt) {
		return { packageRankingCostDollars: 0 }
	}
	// A score applies only to the same shortlist, context, payer and prompt.
	const { template, registryPrompt } = packageRankingPrompt
	const scope = options.packageChangeRead?.rankScope
	const packageRankingInputDigest = new Bun.CryptoHasher("sha256")
		.update(
			JSON.stringify([
				1,
				scope,
				!!options.litellmApiKey,
				template,
				registryPrompt?.version,
				packageFeatureCandidates.map(toPackageRankingInput),
				options.fieldNotes,
			]),
		)
		.digest("hex")
	// recover scores saved with the pass
	const previous = options.pass.upgradeRanking
	const saved =
		options.pass.packageFeatureAdoptionRanking ??
		(previous && { packageRankingInputDigest: previous.digest, scores: previous.scores })
	// check whether the scope permits sharing
	const canShare = !!scope && !options.litellmApiKey
	const cached =
		saved?.packageRankingInputDigest === packageRankingInputDigest
			? saved.scores
			: canShare && rankScores.get(packageRankingInputDigest)
	// apply matching scores
	if (cached) {
		applyScores(packageFeatureCandidates, cached)
		return { packageRankingCostDollars: 0, ranking: { packageRankingInputDigest, scores: cached } }
	}
	// Only a complete answer for this exact ordered shortlist can be reused.
	const prompt = writePrompt(template, {
		candidates: JSON.stringify(
			packageFeatureCandidates.map(({ packageChangeSummary, packageCallSites, packageChangeReason }, id) => ({
				id,
				packageChangeSummary,
				packageChangeReason,
				packageCallSites: packageCallSites.slice(0, 5),
			})),
		),
		context: options.fieldNotes?.join("\n").slice(0, 4000) ?? "",
	})
	const call = await sendSchemaLockedInspectionCall({
		canSkipFailedInspectionRequest: true,
		inspectionKind: "upgrades",
		prompt,
		outputSchema: scores,
		signal,
		litellmApiKey: options.litellmApiKey,
	})
	// A rejected or partial answer still incurred the call cost.
	const featureScores = call.output?.scores ?? []
	if (
		featureScores.length === packageFeatureCandidates.length &&
		new Set(featureScores.map((s) => s.id)).size === packageFeatureCandidates.length &&
		featureScores.every((s) => packageFeatureCandidates[s.id])
	) {
		applyScores(packageFeatureCandidates, featureScores)
		return {
			packageRankingCostDollars: call.dollars,
			ranking: { packageRankingInputDigest, scores: featureScores },
			cachePackageRankingScores: canShare ? () => rememberScores(packageRankingInputDigest, featureScores) : undefined,
		}
	}
	return { packageRankingCostDollars: call.dollars }
}

function rememberScores(key: string, featureScores: z.infer<typeof scores>["scores"]): void {
	// Only publish cached scores once the checkpoint has recorded their cost.
	const oldest = rankScores.keys().next().value
	if (oldest && rankScores.size >= 256) {
		rankScores.delete(oldest)
	}
	rankScores.set(key, featureScores)
}

function applyScores(
	packageFeatureCandidates: InspectionPackageChange[],
	featureScores: z.infer<typeof scores>["scores"],
): void {
	for (const { id, benefit, effort } of featureScores) {
		const row = packageFeatureCandidates[id]
		if (row) {
			row.packageChangeImpactScore += 10 + benefit - effort
		}
	}
}
