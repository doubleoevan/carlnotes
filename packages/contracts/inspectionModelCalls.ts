// The inspection ledger deliberately accepts counts and fixed labels only, never prompts or tool content.
export type InspectionCallRole =
	| "finder"
	| "architecture"
	| "recheck"
	| "fieldNotes"
	| "findingTitles"
	| "findingRanks"
	| "outline"
	| "chapter"
	| "guidance"
export type InspectionToolMeasurement = { name: string; resultBytes: number }
export type InspectionTokenCounts = {
	input: number
	output: number
	cacheRead: number | null
	cacheWrite: number | null
	fiveMinuteWrites: number | null
	hourWrites: number | null
}

// Null usage and cost mean the provider has yet to supply a receipt.
export type InspectionModelAttempt = {
	id: string
	inspectionId: string
	role: InspectionCallRole
	subject: string | null
	step: number | null
	logicalCallId: string
	attempt: number
	payer: "platform" | "customer"
	alias: string
	// Preserve the served model separately from its routing alias. Older receipts may have only the alias.
	modelId?: string
	modelSource?: "provider" | "configured" | "proxyReceipt"
	effort: "low" | "high" | "xhigh"
	startedAt: number
	durationMs: number | null
	status: "pending" | "failed" | "succeeded" | "duplicate"
	receipt: string | null
	requestedLifetime: "5m" | "1h" | null
	effectiveLifetime: "5m" | "1h" | "mixed" | null
	tokens: InspectionTokenCounts | null
	rates: {
		inputCostPerToken: number
		cacheReadInputTokenCost: number
		cacheCreationInputTokenCost: number
		outputCostPerToken: number
	}
	costDollars: number | null
	tools: InspectionToolMeasurement[]
}
