import { z } from "zod"
import { inspectionKinds } from "./enums"
export const inspectionProviders = ["anthropic", "openai", "bedrock", "vertex"] as const
export type InspectionProvider = (typeof inspectionProviders)[number]
// These are the only provider failure details retained or sent to the owner.
export type InspectionProviderPause = "access" | "credit" | "rate" | "entitlement" | "unconfirmed" | "limit"
export function inspectionProviderPause(status?: number): InspectionProviderPause {
	switch (status) {
		case 401:
			return "access"
		case 402:
			return "credit"
		case 403:
		case 404:
			return "entitlement"
		case 429:
			return "rate"
		default:
			return "unconfirmed"
	}
}
const secret = z
	.string()
	.min(12)
	.max(4096)
	.regex(/^[\x21-\x7E]+$/)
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
export const inspectionRoles = ["fullRead", "incrementalRead", "inspection", "findingTitles", "script"] as const
export type InspectionRole = (typeof inspectionRoles)[number]
export const inventoryModel = z.object({
	id: z.string().min(1).max(500),
	efforts: z.array(z.enum(["high", "xhigh"])).nullable(),
})
export type InventoryModel = z.infer<typeof inventoryModel>
export type ExecutionEvidence = {
	provider: InspectionProvider
	modelId: string
	context: string
	version: string
	passed: boolean
	recommended: boolean
	roles: InspectionRole[]
	efforts: ("high" | "xhigh")[]
}
export const evaluationVersion = "inspection-findings/subject-sessions-v1"
export function supportsInspectionExecution(
	model: InventoryModel,
	evidence: ExecutionEvidence,
	provider: InspectionProvider,
	context: string,
): boolean {
	if (
		!evidence.passed ||
		evidence.version !== evaluationVersion ||
		evidence.modelId !== model.id ||
		provider !== evidence.provider ||
		evidence.context !== context
	) {
		return false
	}
	if (!evidence.efforts.includes("high") || !inspectionRoles.every((role) => evidence.roles.includes(role))) {
		return false
	}
	return model.efforts === null || evidence.efforts.every((effort) => model.efforts?.includes(effort))
}
export function inspectionEffort(role: InspectionRole, efforts: ExecutionEvidence["efforts"]): "high" | "xhigh" {
	if (!efforts.includes("high")) {
		throw new Error("High reasoning effort is unavailable")
	}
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
