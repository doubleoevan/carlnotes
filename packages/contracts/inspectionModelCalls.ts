// an Inspection model call holds counts and fixed labels only, never prompts or tool content. the role is the step
// that made the call
export type InspectionCallRole =
	| "finder"
	| "fileRead"
	| "analysis"
	| "architecture"
	| "recheck"
	| "fieldNotes"
	| "findingTitles"
	| "findingRanks"
	// the podcast episode script's calls, then the fix guidance
	| "outline"
	| "chapter"
	| "guidance"
// a tool call's name and the size of its result
export type InspectionToolMeasurement = { name: string; resultBytes: number }

// an attempt's token counts: the input, the output, and the cache reads and writes, null if the provider reports none
export type InspectionTokenCounts = {
	input: number
	output: number
	cacheRead: number | null
	cacheWrite: number | null
	fiveMinuteWrites: number | null
	hourWrites: number | null
}

// one set of per-token prices in dollars: the uncached input, a cache read, a cache write, and the output
export type CallTokenPrices = {
	inputCostPerToken: number
	cacheReadInputTokenCost: number
	cacheCreationInputTokenCost: number
	outputCostPerToken: number
}

// an alias's prices as litellm-config.yaml sets them, and the prices the provider charges every token of a call whose
// prompt passes promptTokenThreshold, if the route sets them
export type ModelTokenPrices = CallTokenPrices & { longContext?: CallTokenPrices & { promptTokenThreshold: number } }

// Null usage and cost mean the provider has yet to supply a receipt.
export type InspectionModelAttempt = {
	id: string
	inspectionId: string
	role: InspectionCallRole
	subject: string | null
	step: number | null
	// the logical call it is an attempt of, its attempt number, who pays, and the alias it called
	logicalCallId: string
	parallelGroup?: string
	attempt: number
	payer: "platform" | "customer"
	alias: string
	// Preserve the served model separately from its routing alias. Older receipts may have only the alias.
	modelId?: string
	modelSource?: "provider" | "configured" | "proxyReceipt"
	// keep failed output and provider error text out of receipts
	stopReason?: "schema_enforcement_failed" | "cyber_refusal" | "refusal" | "data_retention"
	opusFallback?: "schema_enforcement_failed" | "cyber_refusal" | "data_retention"
	effort: "low" | "high" | "xhigh"
	startedAt: number
	durationMs: number | null
	// the attempt's status, the hash of its response id, its cache lifetimes, and its tokens
	status: "pending" | "failed" | "succeeded" | "duplicate"
	// whether the response was lost while its worker still ran. an attempt that is not sent again stays pending until its
	// bill is known
	isResponseLost?: boolean
	// the hold that a closed request leaves in the committed amount until its bill is known
	unbilledHoldCents?: number
	receipt: string | null
	requestedLifetime: "5m" | "1h" | null
	effectiveLifetime: "5m" | "1h" | "mixed" | null
	tokens: InspectionTokenCounts | null

	// the alias's prices, what the tokens cost at them, and the attempt's tool calls
	rates: ModelTokenPrices
	costDollars: number | null
	tools: InspectionToolMeasurement[]
}

/** Include all paid discovery and analysis turns in the finding pass hold. */
export function isFindingPassRole(role: string | undefined): boolean {
	return role === "finder" || role === "fileRead" || role === "analysis"
}

// the roles whose open or lost requests are sent again: the finding pass, the architecture read, the checks and titles
export const repeatableInspectionCallRoles: InspectionCallRole[] = [
	"architecture",
	"finder",
	"fileRead",
	"analysis",
	"recheck",
	"guidance",
	"findingTitles",
]

/**
 * Checks whether a request is sent again after its response was lost: the platform pays for it, and the provider did not
 * stop it.
 */
export function canSendLostRequestAgain({
	isResponseLost,
	payer,
	stopReason,
}: Pick<InspectionModelAttempt, "isResponseLost" | "payer" | "stopReason">): boolean {
	return !!isResponseLost && payer === "platform" && !stopReason
}
