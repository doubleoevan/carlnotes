// what an inspection fails with if the proxy has no INSPECTION_ANTHROPIC_API_KEY, or Anthropic rejects it
const MISSING_INSPECTION_KEY_LINE =
	"INSPECTION_ANTHROPIC_API_KEY is not set on the LiteLLM service, so inspections cannot call their models. Set it and restart the proxy."
const REJECTED_INSPECTION_KEY_LINE =
	"Anthropic rejected the INSPECTION_ANTHROPIC_API_KEY on the LiteLLM service, so inspections cannot call their models. Replace it and restart the proxy."

const providerKeyErrors = [
	[
		/Missing xAI API Key|(?:XAIException|api\.x\.ai).*(?:invalid_api_key|Incorrect API key|Invalid API key)/i,
		"INSPECTION_XAI_API_KEY",
	],
	[/Missing Gemini API Key|GeminiException.*(?:API_KEY_INVALID|API key not valid)/i, "GEMINI_API_KEY"],
	[
		/Missing Fireworks(?: AI)? API Key|Fireworks(?:AI)?Exception.*(?:invalid_api_key|Invalid API key)/i,
		"FIREWORKS_API_KEY",
	],
	[/Missing OpenAI API Key|OpenAIException.*(?:invalid_api_key|Incorrect API key)/s, "INSPECTION_OPENAI_API_KEY"],
] as const

/** Name the missing provider setting only when the upstream service identifies itself. */
export async function toInspectionKeyResponse(proxyResponse: Response): Promise<Response> {
	if (proxyResponse.status !== 401) {
		return proxyResponse
	}

	// The proxy can also reject a user’s virtual key with a 401.
	const errorBody = await proxyResponse.clone().text()
	const apiKeySetting = providerKeyErrors.find(([errorPattern]) => errorPattern.test(errorBody))?.[1]
	if (apiKeySetting) {
		return Response.json(
			{
				type: "error",
				error: { type: "authentication_error", message: `Check ${apiKeySetting} on the LiteLLM service.` },
			},
			{ status: 401 },
		)
	}
	const anthropicKeyMessage = errorBody.includes("Missing Anthropic API Key")
		? MISSING_INSPECTION_KEY_LINE
		: errorBody.includes("AnthropicException") && errorBody.includes("invalid x-api-key")
			? REJECTED_INSPECTION_KEY_LINE
			: null

	// any other 401 passes through, and a key's 401 returns its line
	if (!anthropicKeyMessage) {
		return proxyResponse
	}
	return Response.json(
		{ type: "error", error: { type: "authentication_error", message: anthropicKeyMessage } },
		{ status: 401 },
	)
}
