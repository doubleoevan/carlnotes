import { z } from "zod"
import { type InspectionKind, type InspectionModel, inspectionKinds, inspectionModels } from "./enums"
export const inspectionProviders = ["anthropic", "openai", "bedrock", "vertex"] as const
export type InspectionProvider = (typeof inspectionProviders)[number]

// a Security inspection's only platform model, Claude Opus
export const SECURITY_INSPECTION_MODEL = "anthropicStandard" as const
// the providers whose keys may run a Security inspection
const securityInspectionProviders: readonly InspectionProvider[] = ["anthropic", "bedrock", "vertex"]
// what an owner without Claude Opus on an allowed provider is told when they pick Security
export const SECURITY_MODEL_UNAVAILABLE_LINE =
	"Security inspections need Claude Opus on your Anthropic, Bedrock or Vertex account."

/**
 * Returns whether a model id names Claude Opus, whatever its provider prefix, region prefix or version suffix.
 */
export function isSecurityInspectionModelId(modelId: string): boolean {
	return /(?:^|[./:])claude-opus-\d/i.test(modelId)
}

/** Extract only public Opus releases, omitting the customer's deployment and region. */
export function inspectionOpusVersion(modelId?: string): "5-5" | "5-6" | undefined {
	const version = modelId?.match(/(?:^|[./:])claude-opus-(5-[56])(?:$|[-:@.])/i)?.[1]
	return version === "5-5" || version === "5-6" ? version : undefined
}

/**
 * Recognizes public receipt IDs without exposing private deployment suffixes.
 */
export function isPublicInspectionModelId(inspectionModelId: string): boolean {
	if (inspectionModelId.length > 64) {
		return false
	}
	return (
		/^(?:gpt-\d+(?:\.\d+)?(?:o|-(?:astra|sol|mini|nano|pro|codex))?|o[1-9](?:-mini)?|claude-(?:opus|sonnet|haiku|fable)-\d+(?:-\d+)?)(?:-\d{8}|-\d{4}-\d\d-\d\d)?$/.test(
			inspectionModelId,
		) || /^(?:grok-4\.[67]|gemini-4-carbon|glm-5p3)$/.test(inspectionModelId)
	)
}

/**
 * Returns the platform model a kind runs if none was chosen, Claude Opus for Security and the given default otherwise.
 */
export function toDefaultInspectionModel(
	inspectionKind: InspectionKind | undefined,
	defaultInspectionModel: InspectionModel,
): InspectionModel {
	return inspectionKind === "security" ? SECURITY_INSPECTION_MODEL : defaultInspectionModel
}

/**
 * Returns whether an owner can select this released model for the kind.
 */
export function isInspectionModelAllowed(inspectionKind: InspectionKind, inspectionModel: InspectionModel): boolean {
	return inspectionKind === "security"
		? inspectionModel === SECURITY_INSPECTION_MODEL
		: inspectionModels.some((releasedInspectionModel) => releasedInspectionModel === inspectionModel)
}

/**
 * Returns whether a kind may call a customer's provider and model. Only Security limits it.
 */
export function isCustomerInspectionModelAllowed(
	inspectionKind: InspectionKind,
	inspectionProvider: InspectionProvider,
	modelId: string,
): boolean {
	return (
		inspectionKind !== "security" ||
		(securityInspectionProviders.includes(inspectionProvider) && isSecurityInspectionModelId(modelId))
	)
}
// These are the only provider failure details retained or sent to the owner.
export const inspectionProviderPauses = ["access", "credit", "rate", "entitlement", "unconfirmed", "limit"] as const
export type InspectionProviderPause = (typeof inspectionProviderPauses)[number]
export function inspectionProviderPause(status?: number): InspectionProviderPause {
	switch (status) {
		// a rejected key or an unpaid account
		case 401:
			return "access"
		case 402:
			return "credit"
		// a model the account may not reach
		case 403:
		case 404:
			return "entitlement"
		// a rate limit, or a failure that names no cause
		case 429:
			return "rate"
		default:
			return "unconfirmed"
	}
}
// the parts of each provider's credential
const secret = z
	.string()
	.min(12)
	.max(4096)
	.regex(/^[\x21-\x7E]+$/)
// a Bedrock region and its keys
const region = z.string().regex(/^[a-z]{2}(-[a-z]+){1,2}-[1-9]\d?$/)
const accessKeys = z.strictObject({
	accessKeyId: z.string().regex(/^[A-Z0-9]{16,32}$/),
	secretAccessKey: secret,
	sessionToken: secret.optional(),
})
const vertex = z.strictObject({
	provider: z.literal("vertex"),
	project: z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/),
	location: z.string().regex(/^[a-z]{2,16}-[a-z]+\d$/),
	clientEmail: z.string().email().endsWith(".iam.gserviceaccount.com"),
	privateKey: z.string().min(256).max(8192).startsWith("-----BEGIN PRIVATE KEY-----"),
})
export const providerCredential = z.discriminatedUnion("provider", [
	z.strictObject({ provider: z.literal("anthropic"), apiKey: secret }),
	z.strictObject({ provider: z.literal("openai"), apiKey: secret }),
	z.strictObject({
		provider: z.literal("bedrock"),
		region,
		access: z.union([
			accessKeys,
			z.strictObject({ roleArn: z.string().regex(/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/) }),
		]),
	}),
	vertex,
])
export type ProviderCredential = z.infer<typeof providerCredential>
// the roles a customer model runs, and a model in the account's inventory
export const inspectionRoles = ["fullRead", "incrementalRead", "inspection", "findingTitles", "script"] as const
export type InspectionRole = (typeof inspectionRoles)[number]
export const inventoryModel = z.object({
	id: z.string().min(1).max(500),
	efforts: z.array(z.enum(["high", "xhigh"])).nullable(),
})
export type InventoryModel = z.infer<typeof inventoryModel>
// an evaluation's result for one provider's model
export type ExecutionEvidence = {
	provider: InspectionProvider
	modelId: string
	context: string
	version: string
	// whether it passed, and whether admins recommend it
	passed: boolean
	recommended: boolean
	roles: InspectionRole[]
	efforts: ("high" | "xhigh")[]
}
// the evaluation whose evidence a customer model needs
export const evaluationVersion = "inspection-findings/subject-sessions-v1"
export function supportsInspectionExecution(
	model: InventoryModel,
	evidence: ExecutionEvidence,
	provider: InspectionProvider,
	context: string,
): boolean {
	// the evidence must be a pass of this model in this context
	if (
		!evidence.passed ||
		evidence.version !== evaluationVersion ||
		// for this model, provider and context
		evidence.modelId !== model.id ||
		provider !== evidence.provider ||
		evidence.context !== context
	) {
		return false
	}
	// every role must pass at high effort, at efforts the model offers
	if (!evidence.efforts.includes("high") || !inspectionRoles.every((role) => evidence.roles.includes(role))) {
		return false
	}
	return model.efforts === null || evidence.efforts.every((effort) => model.efforts?.includes(effort))
}
export function inspectionEffort(role: InspectionRole, efforts: ExecutionEvidence["efforts"]): "high" | "xhigh" {
	// every role needs high effort
	if (!efforts.includes("high")) {
		throw new Error("High reasoning effort is unavailable")
	}
	// incremental reads and checks think harder where the model offers it
	if (role === "incrementalRead" || role === "inspection") {
		return efforts.includes("xhigh") ? "xhigh" : "high"
	}
	return "high"
}
export const inspectionConnectionState = z.object({
	externalId: z.string(),
	version: z.number().int(),
	provider: z.enum(inspectionProviders).nullable(),
	monthlyLimitCents: z.number().int().nullable(),
	stale: z.boolean(),
	selectedModel: z.string().nullable(),
	models: z.array(z.object({ id: z.string(), tested: z.boolean(), recommended: z.boolean() })),
	events: z.array(
		z.object({
			action: z.string(),
			provider: z.enum(inspectionProviders),
			createdAt: z.string(),
			modelId: z.string().nullable(),
		}),
	),
})
export type InspectionConnectionState = z.infer<typeof inspectionConnectionState>
const customerLimit = z.number().int().positive().max(100000000)
const connectProvider = z.strictObject({
	version: z.number().int().nonnegative(),
	credential: providerCredential,
	monthlyLimitCents: customerLimit,
})
const providerSelection = z.strictObject({
	modelId: z.string().min(1).max(500),
	version: z.number().int().positive(),
	monthlyLimitCents: customerLimit,
})

const currentVersion = z.number().int().positive()
export const inspectionConnectionChange = z.discriminatedUnion("action", [
	connectProvider.extend({ action: z.literal("connect") }),
	providerSelection.extend({ action: z.literal("select") }),
	z.strictObject({ action: z.literal("remove"), version: currentVersion }),
	z.strictObject({ action: z.literal("refresh"), version: currentVersion }),
])
export type InspectionConnectionChange = z.infer<typeof inspectionConnectionChange>

// Owner inventory and platform inventory never share a credential, cache key or response schema.
const inventoryKind = z.enum(inspectionKinds).optional()
export const platformInspectionRequest = z.discriminatedUnion("action", [
	z.strictObject({ action: z.literal("list"), inspectionKind: inventoryKind }),
	z.strictObject({ action: z.literal("refresh"), inspectionKind: inventoryKind }),
	z.strictObject({ action: z.literal("recommend"), executionId: z.uuid(), inspectionKind: inventoryKind }),
])
export type PlatformInspectionRequest = z.infer<typeof platformInspectionRequest>
export const platformInspectionInventory = z.array(
	z.object({
		provider: z.enum(inspectionProviders),
		state: z.enum(["current", "stale", "unconfigured"]),
		models: z.array(
			z.object({
				id: z.string(),
				context: z.string(),
				executionId: z.string().nullable(),
				version: z.string().nullable(),
				recommended: z.boolean(),
				efforts: inventoryModel.shape.efforts,
				roles: z.array(z.enum(inspectionRoles)),
				status: z.enum(["passed", "unverified", "missing", "failed"]),
			}),
		),
	}),
)
export type PlatformInspectionInventory = z.infer<typeof platformInspectionInventory>
