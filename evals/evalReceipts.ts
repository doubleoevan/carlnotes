type ReceiptPrice = { input: number; output: number; cachedInput?: number }
type ReceiptUsage = { prompt_tokens: number; completion_tokens: number; cachedTokens: number }

/** Calculate the price from a provider receipt when LiteLLM has no total yet. */
export function usageDollars(body: string, price: ReceiptPrice): number | null {
	const usage = readUsage(body)
	if (!usage) {
		return null
	}
	// Cached input is a subset of prompt tokens. Reasoning is already part of completion tokens.
	const fresh = usage.prompt_tokens - usage.cachedTokens
	return (
		fresh * price.input +
		usage.cachedTokens * (price.cachedInput ?? price.input) +
		usage.completion_tokens * price.output
	)
}

/** Forward the first token immediately and settle the last usage event before closing the stream. */
export function measureStream(
	response: Response,
	price: ReceiptPrice,
	settle: (charge: number | null) => Promise<void>,
): Response {
	const reader = response.body?.getReader()
	if (!reader) {
		throw Error("Expected a streaming response")
	}
	// Retain only a bounded tail in memory for the final event.
	const decoder = new TextDecoder()
	let tail = ""
	let settlement: Promise<void> | undefined
	// Settle once even if cancellation races the last frame.
	function finish(): Promise<void> {
		settlement ??= settle(usageDollars(tail + decoder.decode(), price))
		return settlement
	}

	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				const chunk = await reader.read()
				// Read the final usage frame before closing the stream.
				if (chunk.done) {
					await finish()
					controller.close()
					return
				}
				// Avoid teeing the complete answer, including on a slow or disconnected client.
				tail = (tail + decoder.decode(chunk.value, { stream: true })).slice(-32768)
				controller.enqueue(chunk.value)
			} catch (error) {
				await finish()
				controller.error(error)
			}
		},
		async cancel(reason) {
			try {
				await reader.cancel(reason)
			} finally {
				await finish()
			}
		},
	})
	return new Response(stream, { headers: response.headers, status: response.status, statusText: response.statusText })
}
// streaming podcast chats end with an SSE usage frame, never a single JSON document
export function readUsage(body: string): ReceiptUsage | undefined {
	// split the event stream without decoding the user-visible output
	const parts =
		body.trimStart().startsWith("data:") || body.includes("\ndata:") || body.startsWith(":")
			? body
					.split("\n")
					.filter((line) => line.startsWith("data:"))
					.map((line) => line.slice(5).trim())
					.reverse()
			: [body]
	// look for the final provider receipt
	for (const part of parts) {
		if (!part || part === "[DONE]") {
			continue
		}
		try {
			// Prefer the most recent complete usage record.
			const receipt = parseUsage(part)
			if (receipt) {
				return receipt
			}
			// ignore non-JSON stream control frames
		} catch {}
	}
	return undefined
}

function parseUsage(part: string): ReceiptUsage | undefined {
	const { usage } = JSON.parse(part)
	if (!Number.isSafeInteger(usage?.prompt_tokens) || usage.prompt_tokens <= 0) {
		return
	}
	// Keep output accounting separate from cached input.
	const completion = usage.completion_tokens ?? 0
	if (!Number.isSafeInteger(completion) || completion < 0) {
		return
	}
	// Reject a discount larger than the prompt.
	const cachedTokens = usage.prompt_tokens_details?.cached_tokens ?? 0
	if (!Number.isSafeInteger(cachedTokens) || cachedTokens < 0 || cachedTokens > usage.prompt_tokens) {
		return
	}
	return { prompt_tokens: usage.prompt_tokens, completion_tokens: completion, cachedTokens }
}
