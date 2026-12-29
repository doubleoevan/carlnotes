// the inspection aliases the proxy routes: each inspection kind's alias for each call role and model, the aliases a
// Security call may name, and the deployment behind an alias

import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { inspectionOpusVersion, isInspectionModelAllowed } from "@carlnotes/contracts/inspectionProviders"
import { currentInspectionModel } from "./inspectionCallContext"
import { configuredModelId, readLiteLLMModelPrices, readModelIdentity } from "./litellmProxy"

// Full and incremental reads, verification and titles can use different reasoning effort.
export type InspectionModelRole = "fullRead" | "incrementalRead" | "inspection" | "inspectionFindingTitles"

// Retain the effort of the rejected Opus call on the previous release.
export function inspectionOpusFallbackAlias(effort: InspectionModelAttempt["effort"]): string {
	return `inspection-opus-5-5-${effort}`
}

// share the Haiku route between Inspection Finding titles and Dashboard grading
export const HAIKU_MODEL_ALIAS = "health-inspection-finding-titles"

// Performance and Tech Stack share the original Fable routes.
const sharedInspectionAliases = {
	fullRead: "health-inspection-performance-full",
	incrementalRead: "health-inspection-performance-incremental",
	inspection: "health-inspection-performance",
	inspectionFindingTitles: HAIKU_MODEL_ALIAS,
}
const INSPECTION_KIND_ALIASES: Record<InspectionKind, Record<InspectionModelRole, string>> = {
	performance: sharedInspectionAliases,
	upgrades: sharedInspectionAliases,
	quality: {
		fullRead: "health-inspection-quality-full",
		incrementalRead: "health-inspection-quality-incremental",
		inspection: "health-inspection-quality",
		inspectionFindingTitles: HAIKU_MODEL_ALIAS,
	},
	// Security calls Claude Opus alone, titles included, on aliases of its own
	security: {
		fullRead: "health-inspection-security-full",
		incrementalRead: "health-inspection-security-incremental",
		inspection: "health-inspection-security",
		inspectionFindingTitles: "health-inspection-security-titles",
	},
}

// Keep existing Fable aliases stable so incremental reads can reuse their baselines.
export const INSPECTION_MODEL_BASE_ALIASES = {
	anthropicStandard: "health-inspection-standard",
	openaiPremium: "health-inspection-openai-premium",
	openaiStandard: "health-inspection-openai-standard",
	sonnet5_6: "health-inspection-sonnet-5-6",
	haiku5_5: "health-inspection-haiku-5-5",
	gemini4Carbon: "health-inspection-gemini-4-carbon",
	grok4_7: "health-inspection-grok-4-7",
	grok4_6: "health-inspection-grok-4-6",
	glm5_3: "health-inspection-glm-5-3",
} as const

// the alias that a Security Topic's chat reply calls, which the proxy runs on Claude Opus
export const SECURITY_CHAT_ALIAS = "health-inspection-security-chat"

// every alias a Security call may name, with the standard model's full-read alias that the podcast episode script calls
// and the Security chat alias
export const SECURITY_INSPECTION_ALIASES: readonly string[] = [
	...Object.values(INSPECTION_KIND_ALIASES.security),
	`${INSPECTION_MODEL_BASE_ALIASES.anthropicStandard}-full`,
	SECURITY_CHAT_ALIAS,
]

/**
 * Returns the alias of each call role for an inspection kind and model. Each alternative model shares one route for
 * incremental reads and verification.
 */
export function toInspectionModelAliases(
	inspectionKind: InspectionKind,
	inspectionModel: InspectionModel = currentInspectionModel(inspectionKind),
): Record<InspectionModelRole, string> {
	// Security maps every role to its own Claude Opus aliases, and refuses any other bound model
	if (inspectionKind === "security") {
		assertSecurityInspectionModel(inspectionModel)
		return INSPECTION_KIND_ALIASES.security
	}

	// the premium Anthropic model runs the inspection kind's own aliases
	if (inspectionModel === "anthropicPremium") {
		return INSPECTION_KIND_ALIASES[inspectionKind]
	}

	// every other model runs its own base alias for each role
	const aiModelAlias = INSPECTION_MODEL_BASE_ALIASES[inspectionModel]
	return {
		fullRead: `${aiModelAlias}-full`,
		incrementalRead: aiModelAlias,
		inspection: aiModelAlias,
		inspectionFindingTitles:
			inspectionModel === "anthropicStandard"
				? sharedInspectionAliases.inspectionFindingTitles
				: `${aiModelAlias}-titles`,
	}
}

/**
 * Throws before any call if a Security inspection is bound to a model other than Claude Opus.
 */
export function assertSecurityInspectionModel(inspectionModel: InspectionModel): void {
	if (!isInspectionModelAllowed("security", inspectionModel)) {
		throw new Error(`Security inspections run on Claude Opus alone, not ${inspectionModel}`)
	}
}

/** Check both live deployments before selecting shared discovery and judgment for a qualified alias. */
export async function hasSharedReadDeployments(kind: InspectionKind, model: InspectionModel): Promise<boolean> {
	if (model !== "anthropicStandard") {
		return false
	}
	const { fullRead, inspection } = toInspectionModelAliases(kind, model)
	// Let the ordinary read handle a missing deployment or a change of version.
	try {
		const routes = await Promise.all([fullRead, inspection].map(readLiteLLMModelPrices))
		return routes.every((prices) => inspectionOpusVersion(configuredModelId(prices)) === "5-6")
	} catch {
		return false
	}
}

/**
 * Returns the deployment behind an inspection kind's alias, which identifies the model that ranks.
 */
export function readInspectionRankIdentity(inspectionKind: InspectionKind): Promise<string> {
	return readModelIdentity(toInspectionModelAliases(inspectionKind).inspection)
}

/**
 * Returns the deployments behind an inspection kind's full and incremental read aliases, joined into one identity.
 */
export async function readInspectionAliasIdentity(
	inspectionKind: InspectionKind,
	inspectionModel?: InspectionModel,
): Promise<string> {
	const aiModelAliases = toInspectionModelAliases(inspectionKind, inspectionModel)
	return (
		await Promise.all([readModelIdentity(aiModelAliases.fullRead), readModelIdentity(aiModelAliases.incrementalRead)])
	).join(".")
}
